/** One opening interval, `HH:MM` in the supplier's local wall-clock time. */
export interface OpeningIntervalDTO {
  from: string;
  to: string;
}

/**
 * When a business is open, and how far its clock is from UTC.
 *
 * Needed to turn "Tuesday morning" into the exact timestamps the
 * reservations table stores — the no-double-booking index keys on
 * `slot_start`, so a half-day has to become a real range somewhere, and
 * it should become the range that business actually keeps.
 *
 * A PORT because opening hours live on `suppliers.suppliers` and the
 * module that books against them owns `reservations` (§17.4).
 */
export interface SupplierHoursDTO {
  /** Keyed by weekday (`mon`..`sun`). A missing day means closed. */
  hours: Record<string, OpeningIntervalDTO[]> | null;
  /**
   * Minutes ahead of UTC. Algeria is +60 all year, which is why this is a
   * number rather than a timezone database — but it is carried rather
   * than assumed, so a second market does not silently book everybody at
   * the wrong hour.
   */
  offsetMinutes: number;
}

export interface SupplierHoursPort {
  /** `null` when the supplier is unknown; the caller then uses defaults. */
  hoursFor(supplierId: string): Promise<SupplierHoursDTO | null>;
}

export const SUPPLIER_HOURS_PORT = Symbol('SUPPLIER_HOURS_PORT');
