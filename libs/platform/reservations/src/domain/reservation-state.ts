import { ConflictError } from '@justgo/kernel';
import type { ReservationStatus } from '../contract/dto';

/**
 * Reservation lifecycle (§8.3).
 *
 *   pending     → quoted | accepted | rejected | rescheduled | cancelled
 *   quoted      → accepted | declined | expired | cancelled
 *   rescheduled → accepted | rejected | cancelled
 *   accepted    → completed | cancelled
 *
 * ONE DEVIS PER BOOKING, deliberately. `rescheduled → quoted` is NOT a
 * transition: a booking is quoted at most once, so the devis document is
 * idempotent for free against the existing one-per-subject unique index
 * on (type, subject_type, subject_id), and a redelivered event cannot
 * mint a second numbered devis out of a gapless series.
 *
 * The cost is that a revised price means rejecting and re-booking. That
 * is the honest trade for now; a revised devis is a real thing garages
 * issue, and when it is wanted it needs its own design — a supersedes
 * chain and a relaxed index — not a quietly relaxed constraint here.
 *
 * THE DEVIS STEP. A workshop answers a request for a priced service by
 * QUOTING, not by accepting: it says what the job will cost and the
 * customer agrees before anybody touches the car. Whether a quote is
 * required is decided by the service type's `pricing_model` — an oil
 * change is 'fixed' and goes straight to `accepted`, a brake service is
 * 'quote' and goes through `quoted` first.
 *
 * FOUR WAYS A BOOKING CAN NOT HAPPEN, and they are deliberately distinct:
 *
 *   rejected  the workshop said no
 *   declined  the customer refused the price
 *   expired   nobody answered the devis in time
 *   cancelled the customer walked away, before any price existed
 *
 * A business that cannot tell "my prices are wrong" from "I was too slow"
 * from "they changed their mind" cannot fix either of the first two.
 *
 * SLOTS are held while pending/quoted/accepted/rescheduled (the partial
 * unique index in migration 0042 mirrors this list exactly). A quoted
 * booking must hold its slot or a second customer could take it while the
 * first is still deciding, and both would end up confirmed.
 */
const ALLOWED: Record<ReservationStatus, ReservationStatus[]> = {
  pending: ['quoted', 'accepted', 'rejected', 'rescheduled', 'cancelled'],
  quoted: ['accepted', 'declined', 'expired', 'cancelled'],
  rescheduled: ['accepted', 'rejected', 'cancelled'],
  accepted: ['completed', 'cancelled'],
  rejected: [],
  declined: [],
  expired: [],
  completed: [],
  cancelled: [],
};

/** The states that hold a slot. Mirrors the unique index in 0042. */
export const SLOT_HOLDING: readonly ReservationStatus[] = [
  'pending',
  'quoted',
  'accepted',
  'rescheduled',
];

export function assertReservationTransition(
  current: ReservationStatus,
  next: ReservationStatus,
): ReservationStatus {
  if (!ALLOWED[current].includes(next)) {
    throw new ConflictError(
      'ILLEGAL_RESERVATION_TRANSITION',
      `Cannot move a reservation from "${current}" to "${next}"`,
      { current, next, allowed: ALLOWED[current] },
    );
  }
  return next;
}

export function isTerminalReservation(status: ReservationStatus): boolean {
  return ALLOWED[status].length === 0;
}

export function holdsSlot(status: ReservationStatus): boolean {
  return SLOT_HOLDING.includes(status);
}
