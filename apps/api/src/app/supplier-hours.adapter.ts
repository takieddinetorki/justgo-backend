import { Inject, Injectable } from '@nestjs/common';
import type { SupplierHoursDTO, SupplierHoursPort } from '@justgo/contracts';
import { asId, type SupplierId } from '@justgo/kernel';
import { SUPPLIERS_PORT, type SuppliersPort } from '@justgo/suppliers';

/**
 * Binds half-day booking to the opening hours it needs (§21.1).
 *
 * `reservations` turns "Tuesday morning" into exact timestamps and may
 * not read `suppliers.suppliers` to find out when that garage is open
 * (§17.4), so it asks and this answers.
 *
 * DEGRADES TO NULL rather than throwing. A supplier that cannot be read
 * means the booking falls back to the published default hours, which is
 * a worse guess but still a bookable appointment the workshop can accept
 * or decline. Refusing to take the booking at all would be a worse
 * outcome than taking it at 08:00.
 *
 * The UTC offset is fixed at +60 because Algeria does not observe summer
 * time and is the only market. It is returned rather than assumed by the
 * caller so that the day a second market opens, this is the one file
 * that has to learn about it.
 */
const ALGERIA_OFFSET_MINUTES = 60;

@Injectable()
export class SupplierHoursAdapter implements SupplierHoursPort {
  constructor(@Inject(SUPPLIERS_PORT) private readonly suppliers: SuppliersPort) {}

  async hoursFor(supplierId: string): Promise<SupplierHoursDTO | null> {
    try {
      const supplier = await this.suppliers.getById(asId<SupplierId>(supplierId));
      if (!supplier) return null;
      return {
        hours: (supplier.hours as SupplierHoursDTO['hours']) ?? null,
        offsetMinutes: ALGERIA_OFFSET_MINUTES,
      };
    } catch {
      return null;
    }
  }
}
