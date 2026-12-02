import type { PartyDTO, VehicleSummaryDTO } from '@justgo/contracts';
import type { AccountId, BranchId, ReservationId, SupplierId, VehicleId } from '@justgo/kernel';

export type ReservationStatus =
  | 'pending'
  /** The workshop answered with a price; the customer has not replied. */
  | 'quoted'
  | 'accepted'
  /** The workshop said no. */
  | 'rejected'
  /** The customer refused the price. Not the same as cancelling. */
  | 'declined'
  /** Nobody answered the devis before it lapsed. */
  | 'expired'
  | 'rescheduled'
  | 'completed'
  | 'cancelled';

/** Which half of the day a booking is for. */
export type HalfDayChoice = 'morning' | 'afternoon';

/**
 * The devis: what the workshop says the job will cost.
 *
 * `amountMinor` is TTC — the figure the customer agrees to pay — and the
 * same number becomes the facture's total if the job completes at the
 * quoted price. `rushSurchargeMinor` is the part of it the workshop is
 * charging for urgency, stated separately so the customer can see what
 * their hurry cost; it is INCLUDED in `amountMinor`, not added to it.
 */
export interface QuoteDTO {
  amountMinor: number;
  currency: string;
  /** What the workshop will do for that money. Printed on the devis. */
  note: string | null;
  quotedAt: string;
  /** When the offer lapses. After this the booking sweeps to `expired`. */
  expiresAt: string;
  rushSurchargeMinor: number | null;
}

export interface ReservationDTO {
  id: ReservationId;
  clientAccountId: AccountId;
  supplierId: SupplierId;
  branchId: BranchId | null;
  serviceTypeKey: string;
  vehicleId: VehicleId | null;
  slotStart: string;
  slotEnd: string;
  status: ReservationStatus;
  note: string | null;
  createdAt: string;
  /**
   * What the supplier charged, in integer minor units. `null` until the
   * job is finished and priced — and it stays null for a completion that
   * carried no charge, which is a real outcome and not missing data.
   */
  amountMinor: number | null;
  currency: string | null;
  /** When the amount was stated, which can be after the completion. */
  chargedAt: string | null;

  /**
   * The devis, once the workshop has sent one. Null before that, and null
   * for a fixed-price service that never needs one.
   */
  quote: QuoteDTO | null;
  /**
   * The customer asked for this urgently.
   *
   * A REQUEST, not a price: the workshop decides what urgency is worth
   * and puts it in the devis. The platform records both and computes
   * neither — setting suppliers' prices is not its place.
   */
  isRush: boolean;
  /**
   * Which half-day was asked for, when the booking was made that way.
   *
   * `slotStart`/`slotEnd` remain the authority on when the appointment
   * is. This is what the customer chose, so the app can show "Matin"
   * without reverse-engineering it from 08:00 — and so a supplier
   * changing its opening hours does not rewrite past bookings.
   */
  halfDay: HalfDayChoice | null;
}

/**
 * What the supplier sees: the same booking, plus who is bringing which
 * car.
 *
 * A SEPARATE TYPE, not two optional fields on `ReservationDTO`, because
 * the audience is what decides whether they may be filled. The client
 * reading their own booking has no business being handed their own
 * contact card back, and nothing outside the supplier endpoints should
 * be able to resolve a customer by accident.
 *
 * Both blocks are nullable and that is normal: a service that needs no
 * vehicle has none, and most accounts on this deployment have no name
 * because nothing ever asked for one. A null reaches the screen as
 * "unknown", which is honest. It used to reach the screen as "Client ·
 * 4ab5bb55" — the first segment of a primary key, dressed as a person.
 */
export interface SupplierReservationDTO extends ReservationDTO {
  customer: PartyDTO | null;
  vehicle: VehicleSummaryDTO | null;
}

export interface CreateReservationDTO {
  supplierId: SupplierId;
  branchId?: BranchId;
  serviceTypeKey: string;
  vehicleId?: VehicleId;
  /**
   * Either an exact range, OR `date` + `halfDay`.
   *
   * Both spellings exist because both are real: a garage takes "Tuesday
   * morning", a diagnostics bay with a lift takes 10:30. The half-day
   * form is resolved against the supplier's published opening hours at
   * the moment of booking, and what is stored is always an exact range.
   */
  slotStart?: string;
  slotEnd?: string;
  date?: string;
  halfDay?: HalfDayChoice;
  note?: string;
  /** Ask for it urgently. The workshop prices the hurry, not the platform. */
  isRush?: boolean;
}

/** What a workshop sends when it answers with a price. */
export interface SendQuoteDTO {
  amountMinor: number;
  currency: string;
  note?: string;
  /**
   * How long the offer stands, in hours. The supplier decides; a devis
   * that never expires is a price they are held to for ever.
   */
  validForHours: number;
  /** The part of the total that is the rush surcharge, if any. */
  rushSurchargeMinor?: number;
}

export interface RescheduleDTO {
  slotStart: string;
  slotEnd: string;
}

/** What a supplier charged for a finished job. */
export interface ChargeDTO {
  amountMinor: number;
  currency: string;
}
