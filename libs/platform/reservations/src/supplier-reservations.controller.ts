import { Body, Controller, Get, Inject, Param, Patch, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentAuth, RequirePermissions, type AuthContext } from '@justgo/auth';
import { asId, ForbiddenError, ValidationError, type ReservationId } from '@justgo/kernel';
import { RESERVATIONS_PORT, type ReservationsPort } from './contract/reservations.port';
import type { ReservationDTO, SupplierReservationDTO } from './contract/dto';

const actionSchema = z
  .object({
    action: z.enum(['accept', 'quote', 'reject', 'reschedule', 'complete', 'charge']),
    reason: z.string().max(500).optional(),
    slotStart: z.string().datetime().optional(),
    slotEnd: z.string().datetime().optional(),
    /**
     * What the job cost, in integer minor units — 450000 is 4 500,00 DZD.
     * Optional on `complete`, required on `charge`.
     */
    amountMinor: z.number().int().nonnegative().optional(),
    currency: z.string().length(3).regex(/^[A-Z]{3}$/).optional(),
    /** What the workshop will do for the money. Printed on the devis. */
    quoteNote: z.string().max(2000).optional(),
    /** How long the offer stands. The supplier decides, not the platform. */
    validForHours: z.number().int().min(1).max(720).optional(),
    /** The part of the total that is the rush surcharge, if any. */
    rushSurchargeMinor: z.number().int().nonnegative().optional(),
  })
  .strict()
  .refine((v) => v.action !== 'reschedule' || (v.slotStart && v.slotEnd), {
    message: 'reschedule requires slotStart and slotEnd',
  })
  .refine((v) => v.action !== 'charge' || v.amountMinor !== undefined, {
    message: 'charge requires amountMinor',
  })
  .refine((v) => v.action !== 'quote' || v.amountMinor !== undefined, {
    message: 'quote requires amountMinor',
  })
  .refine((v) => v.action !== 'quote' || v.validForHours !== undefined, {
    message: 'quote requires validForHours',
  })
  /*
    An amount with no currency is the failure mode that reaches the
    customer: the facture renders a total with nothing beside it. Caught
    here, at the edge, as well as by a CHECK constraint on the table.
  */
  .refine((v) => v.amountMinor === undefined || v.currency !== undefined, {
    message: 'amountMinor requires currency',
  });

/** Supplier calendar endpoints (§15 supplier — calendar). */
@Controller('supplier/reservations')
export class SupplierReservationsController {
  constructor(@Inject(RESERVATIONS_PORT) private readonly reservations: ReservationsPort) {}

  private scope(auth: AuthContext) {
    if (!auth.supplierScope) throw new ForbiddenError('This endpoint requires a supplier-scoped token');
    return auth.supplierScope.supplierId;
  }

  @Get()
  @RequirePermissions('reservation.manage')
  async list(
    @CurrentAuth() auth: AuthContext,
    @Query('limit') limit?: string,
  ): Promise<{ items: SupplierReservationDTO[] }> {
    return { items: await this.reservations.listForSupplier(this.scope(auth), limit ? Number(limit) : 50) };
  }

  /**
   * One booking, by id. WHERE A SCANNED CONFIRMATION LANDS.
   *
   * The QR resolves to a document, the document names its subject, and
   * the app comes straight here with that id. Before this route existed
   * the scan could prove a confirmation was genuine and then had
   * nowhere to go, so the app fell back to listing the whole calendar
   * and asking the person to pick the booking out of it by hand.
   */
  @Get(':id')
  @RequirePermissions('reservation.manage')
  async get(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
  ): Promise<SupplierReservationDTO> {
    return this.reservations.getForSupplier(this.scope(auth), asId<ReservationId>(id));
  }

  @Patch(':id')
  @RequirePermissions('reservation.manage')
  async act(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ReservationDTO> {
    const parsed = actionSchema.safeParse(body);
    if (!parsed.success) throw new ValidationError('Invalid reservation action', { issues: parsed.error.issues });
    const supplierId = this.scope(auth);
    const rid = asId<ReservationId>(id);
    switch (parsed.data.action) {
      case 'accept':
        return this.reservations.accept(supplierId, rid);
      /*
        ANSWERING WITH A PRICE. Required for a service type priced on
        quotation — accepting one bare is refused with QUOTE_REQUIRED,
        because a customer agreeing to an unknown number is exactly what
        the devis step exists to prevent.
      */
      case 'quote':
        return this.reservations.quote(supplierId, rid, {
          amountMinor: parsed.data.amountMinor as number,
          currency: (parsed.data.currency ?? 'DZD') as string,
          note: parsed.data.quoteNote,
          validForHours: parsed.data.validForHours as number,
          rushSurchargeMinor: parsed.data.rushSurchargeMinor,
        });
      case 'reject':
        return this.reservations.reject(supplierId, rid, parsed.data.reason);
      case 'reschedule':
        return this.reservations.reschedule(supplierId, rid, {
          slotStart: parsed.data.slotStart as string,
          slotEnd: parsed.data.slotEnd as string,
        });
      case 'complete':
        return this.reservations.complete(
          supplierId,
          rid,
          parsed.data.amountMinor === undefined
            ? undefined
            : { amountMinor: parsed.data.amountMinor, currency: parsed.data.currency as string },
        );
      /*
        Pricing a job that was finished without a figure. The supplier
        app's existing Terminer button never asked for money, so the bill
        has to be statable afterwards — and a facture that only exists
        when the UI happened to collect an amount is not "a facture for
        every paid interaction".
      */
      case 'charge':
        return this.reservations.charge(supplierId, rid, {
          amountMinor: parsed.data.amountMinor as number,
          currency: parsed.data.currency as string,
        });
    }
  }
}
