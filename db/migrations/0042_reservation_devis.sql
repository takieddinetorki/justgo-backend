-- The devis step: a workshop accepts by QUOTING, and the customer agrees.
--
-- Today a supplier accepts a booking and that is the whole negotiation —
-- the first time money is mentioned is at completion. The real flow has a
-- step in between: the workshop looks at the job, says what it will cost,
-- and the customer says yes or no before anybody touches the car.
--
-- WHAT DECIDES WHETHER A DEVIS IS NEEDED is already in the data:
-- `catalogue.service_types.pricing_model` is 'fixed' | 'quote' | 'hourly'.
-- An oil change is 'fixed' and needs no quote; a brake service is 'quote'
-- and does. The backend does not need a new flag to tell them apart, and
-- adding a service that needs quoting stays a seed row.

alter table reservations.reservations
  -- The devis. TTC, like every other amount in this system (see
  -- documents/application/tax.ts for why the quoted figure is the one the
  -- client agreed to pay, with HT and TVA derived backwards from it).
  add column quoted_amount_minor bigint
    check (quoted_amount_minor is null or quoted_amount_minor >= 0),
  add column quoted_currency char(3),
  -- What the workshop says it will do for that money. Printed on the devis.
  add column quote_note text,
  add column quoted_at timestamptz,
  /*
    WHEN THE OFFER LAPSES.

    A devis that never expires is a price the workshop is held to for ever,
    which is why every garage writes a validity on one. The deadline is set
    by the supplier when quoting; a sweep moves lapsed quotes to `expired`
    so the slot is freed rather than held by an offer nobody answered.
  */
  add column quote_expires_at timestamptz,

  /*
    RUSH IS A REQUEST, NOT A PRICE.

    The customer marks the job urgent; the workshop decides what that is
    worth and puts it in the devis. The platform records both and computes
    neither — it is not our place to set suppliers' prices, and a surcharge
    rule baked into the backend would apply to businesses that never agreed
    to it.
  */
  add column is_rush boolean not null default false,
  add column rush_surcharge_minor bigint
    check (rush_surcharge_minor is null or rush_surcharge_minor >= 0),

  /*
    WHICH HALF-DAY THE CUSTOMER ASKED FOR.

    `slot_start`/`slot_end` stay exact timestamps — the no-double-booking
    index depends on them, and a workshop that later wants real appointment
    times should not need a migration. This records what was actually
    requested, so the app can show "Matin" rather than reverse-engineering
    it from 08:00, and so a supplier changing its opening hours does not
    rewrite history.
  */
  add column half_day text check (half_day is null or half_day in ('morning', 'afternoon'));

-- A quoted amount with no currency renders as a bare number on a devis.
alter table reservations.reservations
  add constraint quote_amount_needs_currency check (
    (quoted_amount_minor is null and quoted_currency is null)
    or (quoted_amount_minor is not null and quoted_currency is not null)
  );

/*
  THE NEW STATES.

  `quoted`   — the workshop answered with a price; the customer has not.
  `declined` — the customer refused the devis. Distinct from `cancelled`,
               which is the customer walking away before any price existed,
               and from `rejected`, which is the workshop saying no. Three
               different facts about why a booking did not happen, and a
               business that cannot tell them apart cannot tell whether its
               prices are the problem.
  `expired`  — nobody answered in time.
*/
alter table reservations.reservations drop constraint reservations_status_check;
alter table reservations.reservations
  add constraint reservations_status_check check (status in (
    'pending', 'quoted', 'accepted', 'rejected', 'declined',
    'expired', 'rescheduled', 'completed', 'cancelled'
  ));

/*
  A QUOTED BOOKING STILL HOLDS ITS SLOT.

  Without this the index would let a second customer book the same slot
  while the first is deciding — and then both would be confirmed. The
  states that free a slot are exactly the ones where nobody is waiting on
  anybody: rejected, declined, expired, cancelled, completed.
*/
drop index reservations.reservations_no_double_book;
create unique index reservations_no_double_book
  on reservations.reservations (
    supplier_id,
    coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid),
    slot_start
  )
  where status in ('pending', 'quoted', 'accepted', 'rescheduled');

-- The expiry sweep reads exactly this, every minute.
create index reservations_quote_expiry_idx
  on reservations.reservations (quote_expires_at)
  where status = 'quoted';
