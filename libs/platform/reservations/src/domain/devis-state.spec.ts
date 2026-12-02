import { assertReservationTransition, holdsSlot, isTerminalReservation } from './reservation-state';

/**
 * The devis step, as a state machine.
 *
 * The flow the product asks for is: the customer books, the workshop
 * answers with a price, the customer agrees or refuses, and the offer
 * lapses if nobody answers. These pin the parts of that which are easy
 * to get wrong and expensive when wrong.
 */
describe('the devis step', () => {
  it('lets a workshop answer a booking with a price', () => {
    expect(assertReservationTransition('pending', 'quoted')).toBe('quoted');
  });

  it('and lets the customer accept or refuse it', () => {
    expect(assertReservationTransition('quoted', 'accepted')).toBe('accepted');
    expect(assertReservationTransition('quoted', 'declined')).toBe('declined');
  });

  it('and lets it lapse', () => {
    expect(assertReservationTransition('quoted', 'expired')).toBe('expired');
  });

  /*
    A QUOTED BOOKING STILL HOLDS ITS SLOT. Without this a second
    customer could take the slot while the first is deciding, and both
    would end up confirmed for the same time. The unique index in
    migration 0042 lists exactly these states.
  */
  it('holds its slot while the customer decides', () => {
    expect(holdsSlot('quoted')).toBe(true);
    expect(holdsSlot('pending')).toBe(true);
    expect(holdsSlot('accepted')).toBe(true);
    expect(holdsSlot('rescheduled')).toBe(true);
  });

  it('frees the slot once nobody is waiting on anybody', () => {
    for (const status of ['rejected', 'declined', 'expired', 'cancelled', 'completed'] as const) {
      expect(holdsSlot(status)).toBe(false);
    }
  });

  /*
    Four different ways a booking does not happen, kept apart on
    purpose. A business that cannot tell "my prices are wrong" from "I
    was too slow" from "they changed their mind" cannot fix the first
    two.
  */
  it('keeps the four ways of not happening distinct, and all terminal', () => {
    for (const status of ['rejected', 'declined', 'expired', 'cancelled'] as const) {
      expect(isTerminalReservation(status)).toBe(true);
    }
  });

  it('will not let a declined or expired booking come back', () => {
    expect(() => assertReservationTransition('declined', 'accepted')).toThrow(
      /Cannot move a reservation/,
    );
    expect(() => assertReservationTransition('expired', 'quoted')).toThrow();
  });

  /*
    ONE DEVIS PER BOOKING. `rescheduled → quoted` is deliberately absent:
    it is what makes the devis document idempotent for free against the
    one-per-subject unique index, so a redelivered event cannot burn a
    second number out of a gapless series.
  */
  it('does not allow a second devis after a reschedule', () => {
    expect(() => assertReservationTransition('rescheduled', 'quoted')).toThrow(
      /Cannot move a reservation/,
    );
  });

  it('cannot be quoted once it is already accepted', () => {
    expect(() => assertReservationTransition('accepted', 'quoted')).toThrow();
  });

  /*
    A fixed-price service skips the devis entirely — an oil change has a
    price list, and asking a garage to quote one would be friction with
    no information in it.
  */
  it('still allows a straight acceptance for fixed-price work', () => {
    expect(assertReservationTransition('pending', 'accepted')).toBe('accepted');
  });

  it('names what was allowed when it refuses', () => {
    try {
      assertReservationTransition('completed', 'quoted');
      throw new Error('should have thrown');
    } catch (error) {
      expect((error as { code: string }).code).toBe('ILLEGAL_RESERVATION_TRANSITION');
      expect((error as { details: { allowed: string[] } }).details.allowed).toEqual([]);
    }
  });
});
