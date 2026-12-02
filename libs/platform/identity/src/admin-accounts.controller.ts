import { Body, Controller, Inject, Param, Patch } from '@nestjs/common';
import { z } from 'zod';
import { CurrentAuth, RequirePermissions, type AuthContext } from '@justgo/auth';
import { asId, ValidationError, type AccountId } from '@justgo/kernel';
import { IDENTITY_PORT, type IdentityPort } from './contract/identity.port';
import type { AccountDTO } from './contract/dto';

const limitSchema = z
  .object({
    /**
     * `null` is UNLIMITED, and has to be expressible: staff and demo
     * accounts hold it, and there is no number that means "no ceiling".
     */
    vehicleLimit: z.number().int().min(0).max(1000).nullable(),
    reason: z.string().min(3).max(500),
  })
  .strict();

/**
 * Support's desk for account entitlements.
 *
 * The vehicle limit is "one for now, paywall later", and a limit nobody
 * can raise is a support ticket with no answer — somebody buys a second
 * car, or a fleet signs up, and the only recourse would be a deploy. So
 * the migration that added the column promised this endpoint, and here
 * it is.
 *
 * Gated on `support.account.entitlements` rather than `platform.admin`,
 * for the same reason the mileage override has its own key: raising a
 * limit should not require the power to void documents and suspend
 * businesses.
 *
 * WHEN THE PAYWALL ARRIVES this stays, because support will still need
 * to grant an exception, comp an account, or fix a failed payment that
 * left somebody locked out of a car they paid for.
 */
@Controller('admin/accounts')
export class AdminAccountsController {
  constructor(@Inject(IDENTITY_PORT) private readonly identity: IdentityPort) {}

  @Patch(':id/vehicle-limit')
  @RequirePermissions('support.account.entitlements')
  async setVehicleLimit(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AccountDTO> {
    const parsed = limitSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError('Invalid vehicle limit', { issues: parsed.error.issues });
    }
    return this.identity.setVehicleLimit({
      accountId: asId<AccountId>(id),
      vehicleLimit: parsed.data.vehicleLimit,
      actorAccountId: auth.accountId,
      reason: parsed.data.reason,
    });
  }
}
