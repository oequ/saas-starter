-- Shared by the baseline and clean-install paths in test-core-db.mjs.
-- Alex owns Alpha, Blair administers it, Casey belongs to both teams.
-- Drew owns Beta, Ellis has no membership.
insert into auth.users(id, email, email_confirmed_at)
select id, name || '@example.invalid', now()
from (values
  ('10000000-0000-4000-8000-000000000001'::uuid, 'alex'),
  ('10000000-0000-4000-8000-000000000002', 'blair'),
  ('10000000-0000-4000-8000-000000000003', 'casey'),
  ('10000000-0000-4000-8000-000000000004', 'drew'),
  ('10000000-0000-4000-8000-000000000005', 'ellis')
) as users(id, name);

insert into public.organizations(id, slug, name, plan_id, seats_limit) values
  ('20000000-0000-4000-8000-000000000001', 'alpha', 'Alpha', 'pro', 10),
  ('20000000-0000-4000-8000-000000000002', 'beta', 'Beta', 'free', 3);

insert into public.organization_members(organization_id, user_id, role)
select o.id, u.id, m.role
from (values
  ('alpha', 'alex', 'owner'),
  ('alpha', 'blair', 'admin'),
  ('alpha', 'casey', 'member'),
  ('beta', 'casey', 'admin'),
  ('beta', 'drew', 'owner')
) as m(slug, name, role)
join public.organizations o on o.slug = m.slug
join auth.users u on u.email = m.name || '@example.invalid';

insert into public.organization_billing(
  organization_id, provider, external_customer_id, subscription_status, current_period_end
)
select id, 'test', slug, 'active', now() + interval '1 day'
from public.organizations where slug = 'alpha';

insert into public.organization_invoices(
  organization_id, provider, external_invoice_id, invoice_number, status, invoice_created_at
)
select id, 'test', slug, 'receipt-' || slug, 'paid', now()
from public.organizations where slug in ('alpha', 'beta');

insert into public.organization_api_keys(organization_id, name, token_prefix, key_hash, permission)
select id, slug, 'example', 'fixture', 'full_access'
from public.organizations where slug in ('alpha', 'beta');
