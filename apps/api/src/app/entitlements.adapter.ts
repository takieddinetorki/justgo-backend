import { Inject, Injectable } from '@nestjs/common';
import type { EntitlementsPort } from '@justgo/contracts';
import { asId, type AccountId } from '@justgo/kernel';
import { IDENTITY_PORT, type IdentityPort } from '@justgo/identity';

/**
 * Binds the vehicle limit to the module that holds it (§21.1).
 *
 * The limit is a column on `identity.accounts`; the module that enforces
 * it owns `vehicles` and may not read that schema (§17.4). This is the
 * join, and it lives in the composition root like every other one.
 *
 * WHEN THE PAYWALL ARRIVES, this adapter is what changes — ask the
 * billing module for the plan's allowance instead of reading a column.
 * Neither `vehicles` nor `identity` has to learn that billing exists,
 * which is the whole reason the limit went behind a port rather than
 * being read inline.
 *
 * FAILS CLOSED, unlike the mileage adapter next door, and the difference
 * is deliberate. A mileage lock that errors should let people through:
 * the worst case is a stale odometer goes unchased. A vehicle limit that
 * errors must NOT hand out unlimited cars — that is the one outcome the
 * limit exists to prevent, and an outage would quietly become a way
 * around it. So an unreachable identity module means "1", the default
 * everyone starts with, not "no limit".
 */
@Injectable()
export class EntitlementsAdapter implements EntitlementsPort {
  constructor(@Inject(IDENTITY_PORT) private readonly identity: IdentityPort) {}

  async vehicleLimitFor(accountId: string): Promise<number | null> {
    try {
      return await this.identity.vehicleLimit(asId<AccountId>(accountId));
    } catch {
      return 1;
    }
  }
}
