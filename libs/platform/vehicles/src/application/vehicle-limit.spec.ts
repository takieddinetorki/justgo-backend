import { VehiclesService } from './vehicles.service';
import type { AccountId, VehicleId } from '@justgo/kernel';
import type { EntitlementsPort } from '@justgo/contracts';

/**
 * One car per account, for now.
 *
 * The limit is a column support can raise, read through a port so the
 * paywall replaces one adapter later rather than touching this module.
 * What these pin is the behaviour that a paywall must not change:
 *
 *  - the limit binds the NEXT car, never the ones already owned
 *  - unlimited is a real, distinct answer, not "no limit found"
 *  - the refusal carries a code and the numbers, because the app has to
 *    be able to say "you have 1 of 1" and offer the way out
 */

const OWNER = 'acc-1' as AccountId;

function service(limit: number | null, owned: number) {
  const repo = {
    list: jest.fn(async () => Array.from({ length: owned }, (_, i) => ({ id: `v${i}` }))),
    insert: jest.fn(async () => ({ id: 'new' as VehicleId })),
  };
  const catalogue = { resolveVehicle: jest.fn(async () => []) };
  const entitlements: EntitlementsPort = { vehicleLimitFor: jest.fn(async () => limit) };
  return {
    svc: new VehiclesService(repo as never, catalogue as never, entitlements),
    repo,
    entitlements,
  };
}

const CAR = { brand: 'Kia', model: 'Picanto', resolveTecDoc: false };

describe('how many cars an account may hold', () => {
  it('lets the first one through', async () => {
    const { svc, repo } = service(1, 0);
    await expect(svc.add(OWNER, CAR)).resolves.toBeDefined();
    expect(repo.insert).toHaveBeenCalled();
  });

  it('refuses the second, and says so in a code the app can branch on', async () => {
    const { svc, repo } = service(1, 1);
    await expect(svc.add(OWNER, CAR)).rejects.toMatchObject({
      code: 'VEHICLE_LIMIT_REACHED',
      httpStatus: 422,
      details: { limit: 1, owned: 1 },
    });
    expect(repo.insert).not.toHaveBeenCalled();
  });

  it('honours a raised limit without a deploy', async () => {
    const { svc } = service(3, 2);
    await expect(svc.add(OWNER, CAR)).resolves.toBeDefined();
  });

  /*
    `null` is unlimited and must not be read as 0 — staff and demo
    accounts hold it, and treating absence as "none allowed" would lock
    them out of the product entirely.
  */
  it('treats null as unlimited, not as zero', async () => {
    const { svc } = service(null, 42);
    await expect(svc.add(OWNER, CAR)).resolves.toBeDefined();
  });

  /*
    A limit lowered beneath what somebody already owns is a real state —
    support corrects a mistake, a plan changes. It stops the next car and
    leaves the existing ones alone; nothing here deletes a car.
  */
  it('stops the next car without disturbing the ones already owned', async () => {
    const { svc, repo } = service(1, 3);
    await expect(svc.add(OWNER, CAR)).rejects.toMatchObject({
      code: 'VEHICLE_LIMIT_REACHED',
      details: { limit: 1, owned: 3 },
    });
    expect(repo.insert).not.toHaveBeenCalled();
  });

  /*
    A limit of 0 is how an account is stopped from adding any car at all.
    It has to be distinguishable from null, or "blocked" and "unlimited"
    become the same state.
  */
  it('can be set to none at all', async () => {
    const { svc } = service(0, 0);
    await expect(svc.add(OWNER, CAR)).rejects.toMatchObject({
      code: 'VEHICLE_LIMIT_REACHED',
    });
  });

  it('asks about the account doing the adding', async () => {
    const { svc, entitlements } = service(1, 0);
    await svc.add(OWNER, CAR);
    expect(entitlements.vehicleLimitFor).toHaveBeenCalledWith('acc-1');
  });

  /*
    The cheaper check runs first: a car with no name, brand or VIN is
    refused for being undescribed before anything asks about limits.
  */
  it('rejects an undescribed car before consulting the limit', async () => {
    const { svc, entitlements } = service(1, 0);
    await expect(svc.add(OWNER, { resolveTecDoc: false })).rejects.toMatchObject({
      code: 'VEHICLE_UNDESCRIBED',
    });
    expect(entitlements.vehicleLimitFor).not.toHaveBeenCalled();
  });
});
