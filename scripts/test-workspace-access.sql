-- The test-core-db.mjs runner opens a transaction on a disposable database.
set local plpgsql.check_asserts = on;
set local role anon;
do $$
begin
  assert public.get_current_legal_document_versions() = (
    select jsonb_object_agg(document_type, version) from public.legal_document_versions
  ), 'guest: public document versions';
  assert not has_table_privilege('public.organizations', 'select'), 'guest: organizations';
  assert not has_table_privilege('public.legal_acceptances', 'select'), 'guest: acceptances';
  assert not has_table_privilege('public.organization_invoices', 'select'), 'guest: invoices';
  assert not has_function_privilege('public.list_organization_invoices(uuid,integer,text)', 'execute'),
    'guest: invoice RPC';
end $$;

set local role authenticated;
do $$
declare
  alex constant uuid := '10000000-0000-4000-8000-000000000001';
  blair constant uuid := '10000000-0000-4000-8000-000000000002';
  casey constant uuid := '10000000-0000-4000-8000-000000000003';
  drew constant uuid := '10000000-0000-4000-8000-000000000004';
  ellis constant uuid := '10000000-0000-4000-8000-000000000005';
  alpha constant uuid := '20000000-0000-4000-8000-000000000001';
  beta constant uuid := '20000000-0000-4000-8000-000000000002';
  versions jsonb := public.get_current_legal_document_versions();
  scenario record;
  label text;
  result jsonb;
begin
  assert not has_column_privilege('public.organizations', 'plan_id', 'update'), 'plan write';
  assert not has_column_privilege('public.organizations', 'seats_limit', 'update'), 'seat limit write';
  assert not has_column_privilege('public.organization_api_keys', 'key_hash', 'select'), 'key storage';

  for scenario in select * from (values
    (alex,  'owner',         array['alpha'],         3, array['receipt-alpha']),
    (blair, 'admin',         array['alpha'],         3, array['receipt-alpha']),
    (casey, 'member/admin',  array['alpha', 'beta'], 5, array['receipt-beta']),
    (drew,  'other owner',   array['beta'],          2, array['receipt-beta']),
    (ellis, 'no membership', array[]::text[],        0, array[]::text[])
  ) as cases(actor, description, slugs, members, receipts)
  loop
    perform set_config('request.jwt.claim.sub', scenario.actor::text, true);
    label := scenario.description || ': ';
    assert array(select slug from public.organizations order by slug) = scenario.slugs,
      label || 'workspace list';
    assert (select count(*) from public.organization_members) = scenario.members
      and not exists(select from public.organization_members m
        where not exists(select from public.organizations o where o.id = m.organization_id)),
      label || 'membership list';
    assert array(select invoice_number from public.organization_invoices order by invoice_number)
      = scenario.receipts, label || 'invoice list';
    assert (select count(*) from public.organization_billing)
      = case when 'alpha' = any(scenario.slugs) then 1 else 0 end, label || 'billing rows';

    assert public.get_my_legal_acceptance() is null, label || 'no implicit acceptance';
    perform public.accept_current_legal_documents(versions->>'terms', versions->>'privacy');
    assert array(select subject_id from public.legal_acceptances) = array[scenario.actor],
      label || 'acceptance rows';
    assert public.get_my_legal_acceptance()->>'subject_id' = scenario.actor::text,
      label || 'acceptance RPC';

    if 'alpha' = any(scenario.slugs) then
      result := public.get_organization_billing_snapshot(alpha);
      assert result @> '{"plan_id":"pro","seats_limit":10,"seats_used":3,"subscription_status":"active"}'
        and (result->>'current_period_end')::timestamptz > now(), label || 'billing snapshot';
      assert result - array['plan_id','seats_limit','seats_used','subscription_status',
        'current_period_end','cancel_at_period_end','billing_provider','has_billing_customer',
        'emails_used_month','emails_used_today','emails_monthly_limit','emails_daily_limit']
        = '{}'::jsonb, label || 'billing fields';
      result := public.list_organization_api_keys(alpha);
      assert jsonb_array_length(result) = 1 and result#>>'{0,name}' = 'alpha'
        and result#>>'{0,organization_id}' = alpha::text, label || 'key list';
      assert (result->0) - array['id','organization_id','name','token_prefix','permission',
        'domain_scope','created_at','last_used_at'] = '{}'::jsonb, label || 'key metadata fields';
    else
      begin
        perform public.get_organization_billing_snapshot(alpha);
        raise exception '%unexpected billing snapshot', label;
      exception when insufficient_privilege then
        assert sqlerrm = 'forbidden', label || 'billing denial';
      end;
    end if;

    if scenario.actor in (alex, blair) then
      result := public.list_organization_invoices(alpha);
      assert jsonb_array_length(result->'items') = 1
        and result#>>'{items,0,number}' = 'receipt-alpha', label || 'invoice RPC';
      assert (result#>'{items,0}') - array['id','number','amountDue','amountPaid','currency',
        'status','created','hostedInvoiceUrl','invoicePdf'] = '{}'::jsonb, label || 'invoice fields';
    else
      begin
        perform public.list_organization_invoices(alpha);
        raise exception '%unexpected invoice response', label;
      exception when insufficient_privilege then
        assert sqlerrm = 'forbidden', label || 'invoice denial';
      end;
    end if;
  end loop;

  -- Same user, different roles. Updating a name must not affect the other workspace.
  perform set_config('request.jwt.claim.sub', casey::text, true);
  update public.organizations set name = 'New Alpha' where id = alpha;
  assert not found, 'member: cannot rename Alpha';
  update public.organizations set name = 'New Beta' where id = beta;
  assert found, 'admin: can rename Beta';
  assert public.list_organization_invoices(beta)#>>'{items,0,number}' = 'receipt-beta',
    'admin: Beta invoice';

  perform set_config('request.jwt.claim.sub', alex::text, true);
  update public.organization_members set role = 'member'
    where organization_id = alpha and user_id = blair and role = 'admin';
  assert found, 'owner: demote admin';
  perform set_config('request.jwt.claim.sub', blair::text, true);
  assert exists(select from public.organizations where id = alpha and name = 'Alpha'),
    'demoted admin: membership retained';
  assert not exists(select from public.organization_invoices), 'demoted admin: invoice list';
  begin
    perform public.list_organization_invoices(alpha);
    raise exception 'demoted admin: unexpected invoice';
  exception when insufficient_privilege then
    assert sqlerrm = 'forbidden', 'demoted admin: invoice denial';
  end;

  perform set_config('request.jwt.claim.sub', alex::text, true);
  delete from public.organization_members where organization_id = alpha and user_id = casey;
  assert found, 'owner: remove member';
  perform set_config('request.jwt.claim.sub', casey::text, true);
  assert array(select id from public.organizations) = array[beta], 'removed member: Beta only';
  assert public.get_organization_billing_snapshot(beta)->>'plan_id' = 'free',
    'removed member: Beta billing retained';
  begin
    perform public.get_organization_billing_snapshot(alpha);
    raise exception 'removed member: unexpected Alpha snapshot';
  exception when insufficient_privilege then
    assert sqlerrm = 'forbidden', 'removed member: billing denial';
  end;
end $$;

-- The snapshot reports the period separately from the stored plan.
reset role;
update public.organization_billing set current_period_end = now() - interval '1 minute';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
do $$
declare
  snapshot jsonb := public.get_organization_billing_snapshot('20000000-0000-4000-8000-000000000001');
begin
  assert snapshot->>'plan_id' = 'pro' and (snapshot->>'current_period_end')::timestamptz < now(),
    'owner: expired period and stored plan';
  assert snapshot->>'seats_used' = '2', 'owner: seat released on removal';
end $$;
