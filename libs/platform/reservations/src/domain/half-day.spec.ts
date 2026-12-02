import { halfDayToSlot, intervalFor, DEFAULT_MORNING, DEFAULT_AFTERNOON } from './half-day';

/**
 * "Tuesday morning" has to become an exact slot, because the database
 * stores timestamps and the no-double-booking index keys on one.
 *
 * The cases that matter are the shapes real opening hours actually take:
 * a shop that breaks for lunch, a shop that does not, a day with nothing
 * published, and a half-day the shop does not open for.
 */

const LUNCH_BREAK = [
  { from: '08:00', to: '12:00' },
  { from: '13:00', to: '17:00' },
];

describe('which hours a half-day means', () => {
  it('takes the morning interval and the afternoon interval', () => {
    expect(intervalFor('morning', LUNCH_BREAK)).toEqual({ from: '08:00', to: '12:00' });
    expect(intervalFor('afternoon', LUNCH_BREAK)).toEqual({ from: '13:00', to: '17:00' });
  });

  /*
    A shop that does not shut for lunch still has a morning and an
    afternoon. Splitting at noon keeps the two halves from overlapping,
    which would let the same slot be booked twice.
  */
  it('splits a single all-day interval at noon', () => {
    const allDay = [{ from: '09:00', to: '18:00' }];
    expect(intervalFor('morning', allDay)).toEqual({ from: '09:00', to: '12:00' });
    expect(intervalFor('afternoon', allDay)).toEqual({ from: '12:00', to: '18:00' });
  });

  it('falls back to a visible default when nothing is published', () => {
    expect(intervalFor('morning', undefined)).toEqual(DEFAULT_MORNING);
    expect(intervalFor('afternoon', [])).toEqual(DEFAULT_AFTERNOON);
  });

  /*
    A shop open only in the afternoon has no morning interval. Answering
    the default rather than throwing keeps a booking possible; the
    supplier declining is a better outcome than the app being unable to
    ask.
  */
  it('uses the default for a half-day the shop does not open for', () => {
    expect(intervalFor('morning', [{ from: '14:00', to: '19:00' }])).toEqual(DEFAULT_MORNING);
    expect(intervalFor('afternoon', [{ from: '07:00', to: '11:00' }])).toEqual(DEFAULT_AFTERNOON);
  });

  it('takes the LAST afternoon interval when there are several', () => {
    expect(
      intervalFor('afternoon', [
        { from: '08:00', to: '12:00' },
        { from: '13:00', to: '15:00' },
        { from: '16:00', to: '20:00' },
      ]),
    ).toEqual({ from: '16:00', to: '20:00' });
  });
});

describe('turning a half-day into a slot', () => {
  /*
    Algeria is UTC+1 all year, so 08:00 local is 07:00Z. Getting this
    backwards books everybody an hour out, in the same direction, every
    time — the kind of bug that looks like "the garage is always late".
  */
  it('reads the date in the supplier local time, not in UTC', () => {
    expect(halfDayToSlot({ date: '2026-12-09', half: 'morning', hours: LUNCH_BREAK })).toEqual({
      slotStart: '2026-12-09T07:00:00.000Z',
      slotEnd: '2026-12-09T11:00:00.000Z',
    });
  });

  it('does the same for the afternoon', () => {
    expect(halfDayToSlot({ date: '2026-12-09', half: 'afternoon', hours: LUNCH_BREAK })).toEqual({
      slotStart: '2026-12-09T12:00:00.000Z',
      slotEnd: '2026-12-09T16:00:00.000Z',
    });
  });

  /*
    A morning slot crosses midnight UTC for an early opener west of
    Greenwich. The date is the LOCAL calendar date, so the instant may
    land on the day before — that is correct, not a bug to clamp.
  */
  it('handles an offset that pushes the slot onto another UTC date', () => {
    const slot = halfDayToSlot({
      date: '2026-12-09',
      half: 'morning',
      hours: [{ from: '08:00', to: '12:00' }],
      offsetMinutes: 600,
    });
    expect(slot.slotStart).toBe('2026-12-08T22:00:00.000Z');
  });

  it('defaults to Algeria when no offset is given', () => {
    const slot = halfDayToSlot({ date: '2026-12-09', half: 'morning' });
    expect(slot.slotStart).toBe('2026-12-09T07:00:00.000Z');
  });

  it('refuses a date that is not a date', () => {
    expect(() => halfDayToSlot({ date: '09/12/2026', half: 'morning' })).toThrow(/YYYY-MM-DD/);
    expect(() => halfDayToSlot({ date: '2026-12-09T08:00:00Z', half: 'morning' })).toThrow();
  });

  it('refuses opening hours that are not HH:MM', () => {
    expect(() =>
      halfDayToSlot({ date: '2026-12-09', half: 'morning', hours: [{ from: '8h', to: '12h' }] }),
    ).toThrow(/HH:MM/);
  });

  it('refuses an hour that does not exist', () => {
    expect(() =>
      halfDayToSlot({ date: '2026-12-09', half: 'morning', hours: [{ from: '08:00', to: '99:00' }] }),
    ).toThrow(/out of range/);
  });

  /*
    The slot must have width, or `slot_order` rejects the insert and the
    customer sees a database error instead of a reason.
  */
  it('refuses hours that end before they start', () => {
    expect(() =>
      halfDayToSlot({
        date: '2026-12-09',
        half: 'afternoon',
        hours: [{ from: '18:00', to: '14:00' }],
      }),
    ).toThrow(/end before they start/);
  });
});
