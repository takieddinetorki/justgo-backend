import { ReservationsService } from './reservations.service';
import type { AccountId, ReservationId, SupplierId } from '@justgo/kernel';

/**
 * What the service refuses before a devis ever reaches the database.
 *
 * The expensive mistakes here are all about the number: a price of zero
 * that a customer "agrees" to, an offer with no real deadline, and a
 * rush surcharge bigger than the job it is attached to.
 */

const SUPPLIER = 'sup-1' as SupplierId;
const CLIENT = 'acc-1' as AccountId;
const BOOKING = 'res-1' as ReservationId;

const GOOD = { amountMinor: 450_000, currency: 'DZD', validForHours: 48 };

function service(pricingModel: 'fixed' | 'quote' | 'hourly' = 'quote') {
  const repo = {
    quote: jest.fn(async () => ({ id: BOOKING, status: 'quoted' })),
    transition: jest.fn(async () => ({ id: BOOKING, status: 'accepted' })),
    answerQuote: jest.fn(async () => ({ id: BOOKING, status: 'accepted' })),
    byIdForSupplier: jest.fn(
      async (): Promise<{ id: string; serviceTypeKey: string; status: string } | null> => ({
        id: BOOKING,
        serviceTypeKey: 'brake_service',
        status: 'pending',
      }),
    ),
  };
  const catalog = {
    getServiceType: jest.fn(async () => ({
      key: 'brake_service',
      pricingModel,
      active: true,
      requiresVehicle: false,
      labelI18n: { fr: 'Freinage' },
    })),
  };
  const svc = new ReservationsService(
    repo as never,
    catalog as never,
    { partyFor: async () => null } as never,
    { vehicleFor: async () => null } as never,
    { now: () => new Date('2026-12-02T09:00:00.000Z') },
    { hoursFor: async () => null },
  );
  return { svc, repo, catalog };
}

describe('sending a devis', () => {
  it('passes a well-formed one through', async () => {
    const { svc, repo } = service();
    await svc.quote(SUPPLIER, BOOKING, GOOD);
    expect(repo.quote).toHaveBeenCalledWith(SUPPLIER, BOOKING, GOOD);
  });

  /*
    A devis for nothing is not a devis. Zero would also mean a customer
    "agreeing" to a price that tells them nothing about what happens at
    the counter.
  */
  it('refuses a price of nothing', async () => {
    const { svc } = service();
    await expect(svc.quote(SUPPLIER, BOOKING, { ...GOOD, amountMinor: 0 })).rejects.toThrow(
      /positive amount/,
    );
  });

  it('refuses a price that is not whole minor units', async () => {
    const { svc } = service();
    await expect(svc.quote(SUPPLIER, BOOKING, { ...GOOD, amountMinor: 4500.5 })).rejects.toThrow();
  });

  it('refuses a currency that is not a currency', async () => {
    const { svc } = service();
    await expect(svc.quote(SUPPLIER, BOOKING, { ...GOOD, currency: 'dzd' })).rejects.toThrow(
      /ISO 4217/,
    );
  });

  /*
    An offer with no real deadline is a price the workshop is held to
    for ever; an offer valid for zero hours is a trap.
  */
  it('refuses a validity that is not a real deadline', async () => {
    const { svc } = service();
    for (const validForHours of [0, -1, 721, 1.5]) {
      await expect(svc.quote(SUPPLIER, BOOKING, { ...GOOD, validForHours })).rejects.toThrow(
        /validForHours/,
      );
    }
  });

  /*
    The surcharge is PART of the total, stated separately so the
    customer can see what their hurry cost. One bigger than the total
    would mean the work itself cost less than nothing.
  */
  it('refuses a rush surcharge bigger than the job', async () => {
    const { svc } = service();
    await expect(
      svc.quote(SUPPLIER, BOOKING, { ...GOOD, rushSurchargeMinor: 500_000 }),
    ).rejects.toMatchObject({ code: 'RUSH_EXCEEDS_TOTAL' });
  });

  it('accepts a surcharge equal to the whole total', async () => {
    const { svc } = service();
    await expect(
      svc.quote(SUPPLIER, BOOKING, { ...GOOD, rushSurchargeMinor: 450_000 }),
    ).resolves.toBeDefined();
  });
});

describe('accepting without a devis', () => {
  /*
    THE RULE THE DEVIS STEP EXISTS FOR. A service priced on quotation
    cannot be accepted bare, or the customer has agreed to a number
    nobody has said out loud.
  */
  it('is refused for a service priced on quotation', async () => {
    const { svc, repo } = service('quote');
    await expect(svc.accept(SUPPLIER, BOOKING)).rejects.toMatchObject({
      code: 'QUOTE_REQUIRED',
    });
    expect(repo.transition).not.toHaveBeenCalled();
  });

  it('is allowed for a fixed-price service', async () => {
    const { svc, repo } = service('fixed');
    await svc.accept(SUPPLIER, BOOKING);
    expect(repo.transition).toHaveBeenCalledWith(BOOKING, 'accepted', { supplierId: SUPPLIER });
  });

  /*
    Once a devis HAS been sent, accepting is the normal confirmation
    path — that is what the customer agreeing looks like from the
    supplier side.
  */
  it('is allowed once the booking is already quoted', async () => {
    const { svc, repo } = service('quote');
    repo.byIdForSupplier = jest.fn(async () => ({
      id: BOOKING,
      serviceTypeKey: 'brake_service',
      status: 'quoted',
    }));
    await expect(svc.accept(SUPPLIER, BOOKING)).resolves.toBeDefined();
  });

  it('refuses a booking that is not this supplier’s', async () => {
    const { svc, repo } = service('quote');
    repo.byIdForSupplier = jest.fn(async () => null);
    await expect(svc.accept(SUPPLIER, BOOKING)).rejects.toThrow(/not found/i);
  });
});

describe('answering a devis', () => {
  it('passes the customer answer to the repository, scoped to them', async () => {
    const { svc, repo } = service();
    await svc.answerQuote(CLIENT, BOOKING, 'decline');
    expect(repo.answerQuote).toHaveBeenCalledWith(CLIENT, BOOKING, 'decline');
  });
});
