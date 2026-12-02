-- Two things the product has been doing without: a record of who agreed to
-- the terms, and a limit on how many cars an account may hold.

/*
  CONSENT IS AN EVENT, NOT A FLAG.

  A boolean on the account answers "did they agree?" and nothing else. The
  questions that actually get asked are "to WHICH version, and WHEN?" — by
  a user disputing a charge, by a lawyer after the terms change, by anyone
  auditing the platform. A flag cannot answer either, and once the terms
  are revised it silently becomes a lie: everyone still reads `true`
  against a document they never saw.

  So: a row per acceptance, append-only, keyed by version. Re-accepting the
  same version is idempotent; accepting a new one adds a row and leaves the
  old one standing, because the old consent is still a true fact about the
  past.

  `version` is the terms document's own version string, not a date: the
  apps display it, support quotes it, and it has to mean the same thing in
  both places.
*/
create table identity.terms_acceptances (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references identity.accounts(id) on delete cascade,
  version text not null,
  accepted_at timestamptz not null default now(),
  -- Evidence, kept deliberately thin: enough to place the acceptance,
  -- not a tracking record. No fingerprinting, no analytics id.
  user_agent text,
  unique (account_id, version)
);

create index terms_acceptances_account_idx
  on identity.terms_acceptances (account_id, accepted_at desc);

alter table identity.terms_acceptances enable row level security;
create policy terms_acceptances_own on identity.terms_acceptances
  using (account_id = app.account_id())
  with check (account_id = app.account_id());

/*
  HOW MANY CARS AN ACCOUNT MAY HOLD.

  One, for now. The column exists so that lifting the limit for somebody is
  an UPDATE rather than a deploy, and so the paywall — when it arrives —
  has something to write to instead of needing a new concept. It is NOT a
  billing table: there is no plan, no price and no provider here, and §21
  still lists the payment flow as undecided.

  Null means unlimited, which is what staff and seeded demo accounts get.
*/
alter table identity.accounts
  add column vehicle_limit int default 1 check (vehicle_limit is null or vehicle_limit >= 0);

comment on column identity.accounts.vehicle_limit is
  'Max vehicles this account may own. NULL = unlimited. Raised by support, or later by the paywall.';

/*
  Support's key for raising it.

  A limit nobody can lift is a support ticket with no answer: somebody
  buys a second car, a small fleet signs up, and the only recourse would
  be a deploy. Its own permission rather than `platform.admin`, for the
  same reason the mileage override has one — changing a car allowance
  should not require the power to void documents and suspend businesses.
*/
insert into identity.permissions (key) values ('support.account.entitlements')
on conflict (key) do nothing;

insert into identity.role_permissions (role_id, permission_id)
select r.id, p.id
from identity.roles r
join identity.permissions p on p.key = 'support.account.entitlements'
where r.key = 'ops_admin'
on conflict do nothing;

/*
  Everyone who already has more than one car KEEPS them.

  Applying a new limit retroactively would mean an account with three cars
  silently losing two, or being unable to edit any of them. The limit binds
  the NEXT car, never the ones already there, so existing owners are lifted
  to what they hold.
*/
update identity.accounts a
set vehicle_limit = greatest(1, (
  select count(*) from vehicles.vehicles v where v.owner_account_id = a.id
))
where exists (
  select 1 from vehicles.vehicles v
  where v.owner_account_id = a.id
  group by v.owner_account_id
  having count(*) > 1
);
