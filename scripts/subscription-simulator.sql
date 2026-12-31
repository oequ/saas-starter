-- Disposable database only. Simulated time, consent and effects never reach checkout.
create schema simulation;
revoke all on schema simulation from public, anon, authenticated, service_role;
create table simulation.contracts (
  org uuid primary key references public.organizations,
  buyer uuid not null,
  plan text not null,
  revision integer not null,
  foreign key (plan,revision) references private.plan_versions,
  trial_start timestamptz not null,
  trial_end timestamptz not null,
  paid_until timestamptz,
  consent uuid,
  consent_at timestamptz,
  stopped_at timestamptz,
  check (trial_start < trial_end)
);
create table simulation.coupons (
  id uuid primary key default gen_random_uuid(),
  plan text not null,
  revision integer not null,
  foreign key (plan,revision) references private.plan_versions,
  amount_off integer not null check(amount_off>0),
  remaining integer not null check(remaining>=0),
  expires_at timestamptz not null
);
create table simulation.codes (
  code text primary key check(code ~ '^[A-Z0-9_-]{1,32}$'),
  coupon uuid not null references simulation.coupons
);
create table simulation.intents (
  id uuid primary key default gen_random_uuid(),
  org uuid not null references simulation.contracts,
  due_at timestamptz not null,
  consent uuid not null,
  plan text not null,
  revision integer not null,
  foreign key (plan,revision) references private.plan_versions,
  list_minor integer not null,
  amount_minor integer not null check(amount_minor>0 and amount_minor<=list_minor),
  currency text not null,
  coupon uuid references simulation.coupons,
  requested_code text,
  check ((coupon is null) = (requested_code is null)),
  state text not null default 'prepared' check(state in
    ('prepared','sending','declined','paid','unknown','review','cancelled')),
  sent_at timestamptz,
  payment uuid unique
);
create unique index renewal_period on simulation.intents(org,due_at) where state<>'cancelled';
create unique index coupon_once on simulation.intents(org,coupon) where state<>'cancelled';

create function simulation.start_trial(p_org uuid,p_plan text,p_now timestamptz)
returns timestamptz language plpgsql set search_path='' as $$
declare v private.plan_versions%rowtype;
begin
  if private.is_org_admin(p_org) is not true then raise insufficient_privilege; end if;
  select * into strict v from private.plan_versions where plan_key=p_plan order by revision desc limit 1;
  if not v.enabled or v.currency<>'RUB' then raise invalid_parameter_value; end if;
  insert into simulation.contracts(org,buyer,plan,revision,trial_start,trial_end)
    values(p_org,auth.uid(),v.plan_key,v.revision,p_now,p_now+interval '168 hours');
  return p_now+interval '168 hours';
end $$;

create function simulation.access_at(p_org uuid,p_now timestamptz)
returns text language sql set search_path='' as $$
 select case when p_now<trial_start then 'free'
   when p_now<paid_until then 'paid' when p_now<trial_end then 'trial' else 'free' end
 from simulation.contracts where org=p_org
$$;

-- Only the original buyer can opt in. Any current admin can stop future attempts.
create function simulation.consent(p_org uuid,p_yes boolean,p_now timestamptz)
returns void language plpgsql set search_path='' as $$
declare c simulation.contracts%rowtype;
begin
  if private.is_org_admin(p_org) is not true then raise insufficient_privilege; end if;
  select * into strict c from simulation.contracts where org=p_org for update;
  if p_yes is null or p_now is null or p_now<greatest(c.trial_start,c.consent_at,c.stopped_at)
    then raise invalid_parameter_value; end if;
  if p_yes then
    if c.buyer<>auth.uid() then raise insufficient_privilege; end if;
    if c.consent is null then
      update simulation.contracts set consent=gen_random_uuid(),consent_at=p_now where org=p_org;
    end if;
  else
    update simulation.contracts set consent=null,stopped_at=p_now where org=p_org;
    with released as (
      update simulation.intents set state='cancelled' where org=p_org and state='prepared' returning coupon
    ) update simulation.coupons set remaining=remaining+1 where id in (select coupon from released);
  end if;
end $$;

create function simulation.prepare(p_org uuid,p_now timestamptz,p_code text default null)
returns uuid language plpgsql set search_path='' as $$
declare
  c simulation.contracts%rowtype;
  v private.plan_versions%rowtype;
  due timestamptz;
  discount uuid;
  saving integer:=0;
  intent uuid;
  requested text := upper(btrim(p_code));
  existing simulation.intents%rowtype;
begin
  select * into strict c from simulation.contracts where org=p_org for update;
  due:=coalesce(c.paid_until,c.trial_end);
  if c.consent is null or p_now is null or p_now<greatest(c.consent_at,due) then return null; end if;
  select * into existing from simulation.intents where org=p_org and due_at=due and state<>'cancelled';
  if found then
    if existing.requested_code is distinct from requested then return null; end if;
    return existing.id;
  end if;
  select * into strict v from private.plan_versions where plan_key=c.plan order by revision desc limit 1;
  if not v.enabled or v.revision<>c.revision then return null; end if;
  if p_code is not null then
    update simulation.coupons q set remaining=remaining-1 from simulation.codes k
      where k.code=requested and k.coupon=q.id and q.remaining>0 and q.expires_at>p_now
        and q.plan=c.plan and q.revision=c.revision and q.amount_off<v.amount_minor
        and not exists(select from simulation.intents i where i.org=p_org and i.coupon=q.id and i.state<>'cancelled')
      returning q.id,q.amount_off into discount,saving;
    if not found then return null; end if;
  end if;
  insert into simulation.intents(org,due_at,consent,plan,revision,list_minor,amount_minor,currency,coupon,requested_code)
    values(p_org,due,c.consent,c.plan,c.revision,v.amount_minor,v.amount_minor-saving,v.currency,discount,requested)
    returning id into intent;
  return intent;
end $$;

-- Only a 'send' response authorizes one simulated effect. An unknown result never authorizes another.
create function simulation.begin_attempt(p_id uuid,p_now timestamptz)
returns text language plpgsql set search_path='' as $$
declare
  i simulation.intents%rowtype;
  c simulation.contracts%rowtype;
  v private.plan_versions%rowtype;
begin
  select * into strict c from simulation.contracts where org=(select org from simulation.intents where id=p_id) for update;
  select * into strict i from simulation.intents where id=p_id for update;
  if p_now is null then raise invalid_parameter_value; end if;
  if i.state in ('sending','unknown') and p_now>=i.sent_at+interval '24 hours' then
    update simulation.intents set state='review' where id=p_id;
    return 'review';
  end if;
  if i.state<>'prepared' then return i.state; end if;
  select * into strict v from private.plan_versions where plan_key=i.plan order by revision desc limit 1;
  if c.consent is distinct from i.consent or p_now<greatest(c.consent_at,i.due_at)
    or coalesce(c.paid_until,c.trial_end)<>i.due_at or not v.enabled or v.revision<>i.revision
    or not exists(select from public.organization_members where user_id=c.buyer and organization_id=i.org
       and role in ('owner','admin')) then
    update simulation.intents set state='review' where id=p_id;
    return 'review';
  end if;
  update simulation.intents set state='sending',sent_at=p_now where id=p_id;
  return 'send';
end $$;

create function simulation.observe(p_id uuid,p_now timestamptz,p_outcome text,p_payment uuid default null,
                                   p_minor integer default null,p_currency text default null)
returns text language plpgsql set search_path='' as $$
declare
  i simulation.intents%rowtype;
  c simulation.contracts%rowtype;
  hours integer;
begin
  select * into strict c from simulation.contracts where org=(select org from simulation.intents where id=p_id) for update;
  select * into strict i from simulation.intents where id=p_id for update;
  if p_now is null or p_now<i.sent_at or p_outcome is null or p_outcome not in ('paid','declined','unknown')
    then raise invalid_parameter_value; end if;
  if p_outcome='paid' and (p_payment is null or p_minor is distinct from i.amount_minor
    or p_currency is distinct from i.currency) then raise invalid_parameter_value; end if;
  if i.state='paid' and p_outcome='paid' and i.payment=p_payment then return 'duplicate'; end if;
  if i.state not in ('sending','unknown') then return 'review'; end if;
  if p_now>=i.sent_at+interval '24 hours' then
    update simulation.intents set state='review' where id=p_id;
    return 'review';
  end if;
  if p_outcome='paid' then
    select period_hours into strict hours from private.plan_versions where plan_key=i.plan and revision=i.revision;
    update simulation.contracts set paid_until=greatest(i.due_at,p_now)+make_interval(hours=>hours) where org=i.org;
    update simulation.intents set state='paid',payment=p_payment where id=p_id;
  else
    update simulation.intents set state=p_outcome where id=p_id;
  end if;
  return p_outcome;
end $$;
