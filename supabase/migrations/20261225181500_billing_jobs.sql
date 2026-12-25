-- Fixed local effects only. A job and its effect are committed together.
create table private.billing_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  kind text not null check (kind in ('invoice','expire')),
  payment_id text unique,
  amount_minor integer,
  invoiced_at timestamptz,
  period_end timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  due_at timestamptz not null,
  state text not null default 'ready' check (state in ('ready','done','dead')),
  attempts integer not null default 0 check (attempts between 0 and 4),
  unique (organization_id,period_end),
  check ((kind='invoice' and payment_id is not null and amount_minor is not null
          and amount_minor>0 and invoiced_at is not null and period_end is null)
      or (kind='expire' and period_end is not null and due_at>=period_end
          and payment_id is null and amount_minor is null and invoiced_at is null))
);
create index billing_jobs_due on private.billing_jobs(due_at,id) where state='ready';

create table private.billing_job_events (
  id bigint generated always as identity primary key,
  job_id uuid not null references private.billing_jobs on delete cascade,
  happened_at timestamptz not null default clock_timestamp(),
  attempt integer not null,
  result text not null check (result in ('done','stale','retry','dead','requeued')),
  error_code text
);
create index billing_job_history on private.billing_job_events(job_id,id);
alter table private.billing_jobs enable row level security;
alter table private.billing_job_events enable row level security;
revoke all on private.billing_jobs,private.billing_job_events from public,anon,authenticated,service_role;

create function private.schedule_billing_expiry() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into private.billing_jobs(organization_id,kind,period_end,due_at)
    values(new.organization_id,'expire',new.current_period_end,new.current_period_end)
    on conflict (organization_id,period_end) do nothing;
  return new;
end $$;

create trigger schedule_billing_expiry after insert or update of current_period_end,provider,subscription_status
on public.organization_billing for each row
when (new.provider='yookassa' and new.subscription_status='active' and new.current_period_end is not null)
execute function private.schedule_billing_expiry();

insert into private.billing_jobs(organization_id,kind,period_end,due_at)
  select organization_id,'expire',current_period_end,current_period_end from public.organization_billing
    where provider='yookassa' and subscription_status='active' and current_period_end is not null
  on conflict (organization_id,period_end) do nothing;

-- Commit the verified receipt and the invoice intent in the same transaction.
create function public.commit_billing_payment(
  p_org uuid,p_payment text,p_plan text,p_amount integer,p_currency text,
  p_created_at timestamptz,p_order uuid,p_buyer uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare receipt jsonb;
begin
  if p_currency is distinct from 'RUB' or p_amount is null or p_amount<=0
    or (p_order is null)<>(p_buyer is null) or length(p_payment)>200 then
    raise exception 'Invalid receipt' using errcode='22023';
  end if;
  if p_order is null then
    receipt:=public.apply_yookassa_payment_once(p_org,p_plan,p_payment);
  else
    receipt:=public.settle_plan_order(p_order,p_payment,p_org,p_buyer,p_plan,p_amount,p_currency);
  end if;
  if receipt->>'result'='needs_review' then return receipt; end if;
  if coalesce(receipt->>'result','') not in ('applied','duplicate') then
    raise exception 'Unexpected receipt';
  end if;
  insert into private.billing_jobs(organization_id,kind,payment_id,amount_minor,invoiced_at,due_at)
    values(p_org,'invoice',p_payment,p_amount,coalesce(p_created_at,clock_timestamp()),clock_timestamp())
    on conflict (payment_id) do nothing;
  if not found and not exists(select from private.billing_jobs where payment_id=p_payment
        and organization_id=p_org and amount_minor=p_amount) then
    raise exception 'Inconsistent receipt' using errcode='22023';
  end if;
  return receipt;
end $$;

create function private.process_billing_job(p_id uuid)
returns text language plpgsql set search_path='' as $$
declare
  j private.billing_jobs%rowtype;
  outcome text:='done';
  code text;
  delay interval;
begin
  select * into j from private.billing_jobs where id=p_id for update skip locked;
  if not found then return 'busy'; end if;
  if j.state<>'ready' then return j.state; end if;
  if j.due_at>clock_timestamp() then return 'waiting'; end if;
  j.attempts:=j.attempts+1;
  begin
    -- Payment processing takes the organization lock first. Never wait here.
    perform 1 from public.organizations where id=j.organization_id for update nowait;
    if j.kind='expire' then
      perform 1 from public.organization_billing where organization_id=j.organization_id
        and current_period_end=j.period_end and provider='yookassa'
        and subscription_status='active' for update nowait;
      if not found then outcome:='stale';
      elsif not public.expire_paid_subscription(j.organization_id) then outcome:='stale';
      end if;
    else
      -- A previous mirror may already exist. Never replace a different invoice.
      insert into public.organization_invoices(organization_id,provider,external_invoice_id,
        invoice_number,amount_due,amount_paid,currency,status,invoice_created_at)
        values(j.organization_id,'yookassa',j.payment_id,j.payment_id,j.amount_minor,j.amount_minor,
               'rub','paid',j.invoiced_at) on conflict (provider,external_invoice_id) do nothing;
      if not found and not exists(select from public.organization_invoices
        where provider='yookassa' and external_invoice_id=j.payment_id and organization_id=j.organization_id
        and status='paid' and currency='rub' and amount_due=j.amount_minor and amount_paid=j.amount_minor)
      then raise exception 'Invoice conflict' using errcode='P4101'; end if;
    end if;
  exception when others then
    -- Roll back the entire effect. Do not retain raw provider or database errors.
    code:=sqlstate;
    outcome:=case when j.attempts=4 or code='P4101' then 'dead' else 'retry' end;
    delay:=case j.attempts when 1 then interval '5 seconds'
      when 2 then interval '30 seconds' else interval '5 minutes' end;
  end;
  update private.billing_jobs set attempts=j.attempts,
    state=case outcome when 'retry' then 'ready' when 'dead' then 'dead' else 'done' end,
    due_at=case when outcome='retry' then clock_timestamp()+delay else due_at end
    where id=p_id;
  insert into private.billing_job_events(job_id,attempt,result,error_code)
    values(p_id,j.attempts,outcome,code);
  return outcome;
end $$;

-- Optional fast path. Contention, retries and dead jobs never bypass the queue.
create function public.finish_billing_invoice(p_org uuid,p_payment text)
returns boolean language plpgsql security definer set search_path='' as $$
declare job uuid;
begin
  select id into job from private.billing_jobs where payment_id=p_payment and organization_id=p_org;
  if not found then return false; end if;
  return private.process_billing_job(job)='done';
end $$;

-- Operator only. Invoke each batch in a short standalone transaction.
create function private.run_billing_jobs(p_limit integer default 20)
returns integer language plpgsql set search_path='' as $$
declare n integer:=0; job uuid;
begin
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Invalid batch size' using errcode='22023';
  end if;
  for job in select id from private.billing_jobs where state='ready' and due_at<=statement_timestamp()
      order by due_at,id limit p_limit for update skip locked loop
    perform private.process_billing_job(job);
    n:=n+1;
  end loop;
  return n;
end $$;

create function private.retry_billing_job(p_id uuid)
returns boolean language plpgsql set search_path='' as $$
begin
  update private.billing_jobs set state='ready',attempts=0,due_at=greatest(period_end,clock_timestamp())
    where id=p_id and state='dead';
  if not found then return false; end if;
  insert into private.billing_job_events(job_id,attempt,result) values(p_id,0,'requeued');
  return true;
end $$;

revoke all on function private.schedule_billing_expiry(),private.process_billing_job(uuid),
  private.run_billing_jobs(integer),private.retry_billing_job(uuid),
  public.commit_billing_payment(uuid,text,text,integer,text,timestamptz,uuid,uuid),
  public.finish_billing_invoice(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.commit_billing_payment(uuid,text,text,integer,text,timestamptz,uuid,uuid),
  public.finish_billing_invoice(uuid,text) to service_role;
