import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@justgo/events';
import { MARKETPLACE_REPOSITORY } from './marketplace.service';
import type { PgMarketplaceRepository } from '../infra/pg-marketplace.repository';

/** suppliers.* — consumed by NAME, never by importing the suppliers module. */
const SUPPLIER_UPDATED = 'suppliers.SupplierUpdated';

interface SupplierUpdatedPayload {
  supplierId: string;
  isVerified: boolean;
  rating: number | null;
  ratingCount: number;
}

/**
 * Keeps each business's verified flag and rating beside its car listings.
 *
 * The browse filters on both — "verified sellers only", "rated 4+" — and
 * the listing shows the badge. The values live on `suppliers.suppliers`,
 * which marketplace may not read (§17.4), and a port call per row would
 * be an N+1 on the busiest public endpoint in the product.
 *
 * So the event feeds a projection. `suppliers.SupplierUpdated` is already
 * emitted by the profile edit, the verification decision and the rating
 * recomputation alike, and already carries all three values — the
 * suppliers module needed no change for this.
 *
 * EVENTUALLY CONSISTENT, and the UI should expect it: a verification
 * granted a second ago reaches a listing a moment later. That is the
 * right trade for a read model — the alternative is a join across a
 * boundary that exists precisely so these two can be deployed apart.
 */
@Injectable()
export class SellerStandingReactor implements OnApplicationBootstrap {
  private readonly logger = new Logger(SellerStandingReactor.name);

  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    @Inject(MARKETPLACE_REPOSITORY) private readonly repo: PgMarketplaceRepository,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.bus.subscribe(SUPPLIER_UPDATED, (e) => this.handle(e));
  }

  async handle(event: DomainEvent): Promise<void> {
    if (event.type !== SUPPLIER_UPDATED) return;
    const p = event.payload as unknown as SupplierUpdatedPayload;
    if (!p.supplierId) return;

    /*
      `isVerified` and `ratingCount` are documented as ALWAYS present on
      this event — the emitting row knows them — but a redelivered event
      from before a field existed would arrive undefined, and writing
      undefined into a `not null` column fails the whole handler. Default
      to the safe reading: not verified, no reviews.
    */
    await this.repo.projectSupplierStanding({
      supplierId: String(p.supplierId),
      isVerified: p.isVerified === true,
      rating: typeof p.rating === 'number' ? p.rating : null,
      ratingCount: typeof p.ratingCount === 'number' ? p.ratingCount : 0,
    });

    this.logger.debug(`standing projected for supplier ${p.supplierId}`);
  }
}
