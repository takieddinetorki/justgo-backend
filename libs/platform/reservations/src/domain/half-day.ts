import { ValidationError } from '@justgo/kernel';

/** What the customer picks: a date and a half of it. */
export type HalfDay = 'morning' | 'afternoon';

/** One opening interval, as the supplier profile stores it. */
export interface Interval {
  /** `HH:MM`, 24-hour, in the supplier's local wall-clock time. */
  from: string;
  to: string;
}

/**
 * Turning "Tuesday morning" into an actual slot.
 *
 * The app asks for a DATE and a HALF-DAY, because that is how somebody
 * books a garage — nobody wants a 10:20 appointment for a brake job. The
 * database still stores exact timestamps, for two reasons that both
 * matter: the no-double-booking index keys on `slot_start`, and a
 * workshop that later wants real appointment times should not need a
 * migration to get them.
 *
 * So this is the join between the two, and it is deliberately the ONLY
 * place the mapping lives.
 */

/**
 * When a supplier has published no hours for that day.
 *
 * Not a guess at their schedule — a default that is obviously a default,
 * matching the hours most Algerian garages actually keep, with the long
 * midday break that is the reason `hours` is a list of intervals rather
 * than one open/close pair.
 */
export const DEFAULT_MORNING: Interval = { from: '08:00', to: '12:00' };
export const DEFAULT_AFTERNOON: Interval = { from: '13:00', to: '17:00' };

/** Midday. Anything starting before this is the morning. */
const NOON_MINUTES = 12 * 60;

function minutesOf(hhmm: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) throw new ValidationError(`Opening hours must be HH:MM, got "${hhmm}"`);
  const hours = Number(m[1]);
  const mins = Number(m[2]);
  if (hours > 23 || mins > 59) {
    throw new ValidationError(`Opening hours out of range: "${hhmm}"`);
  }
  return hours * 60 + mins;
}

/**
 * The supplier's own hours for that half-day, or the default.
 *
 * A day with two intervals is a shop that shuts for lunch — the common
 * case here, and why hours are stored as a list. The morning is the
 * interval that STARTS before noon, the afternoon the one that starts at
 * or after it. A single all-day interval (08:00–17:00) is split at noon
 * rather than refused: a shop that does not break for lunch still has a
 * morning and an afternoon.
 */
export function intervalFor(half: HalfDay, dayIntervals: Interval[] | undefined): Interval {
  const open = (dayIntervals ?? []).filter((i) => i.from && i.to);
  if (open.length === 0) {
    return half === 'morning' ? DEFAULT_MORNING : DEFAULT_AFTERNOON;
  }

  const morning = open.filter((i) => minutesOf(i.from) < NOON_MINUTES);
  const afternoon = open.filter((i) => minutesOf(i.from) >= NOON_MINUTES);

  if (half === 'morning') {
    const first = morning[0];
    if (!first) return DEFAULT_MORNING;
    // An all-day interval: cut it at noon so the halves do not overlap.
    return minutesOf(first.to) > NOON_MINUTES ? { from: first.from, to: '12:00' } : first;
  }

  const last = afternoon[afternoon.length - 1];
  if (last) return last;

  // One all-day interval and no separate afternoon: take its second half.
  const spanning = morning.find((i) => minutesOf(i.to) > NOON_MINUTES);
  return spanning ? { from: '12:00', to: spanning.to } : DEFAULT_AFTERNOON;
}

/**
 * `2026-12-09` + `morning` + the supplier's hours → an exact UTC range.
 *
 * `offsetMinutes` is the supplier's offset from UTC — Algeria is +60 all
 * year, which is why this takes a number rather than a timezone database.
 * It is passed in rather than assumed so that a second market does not
 * silently book everybody at the wrong hour.
 *
 * The date is read as a CALENDAR date in the supplier's local time, not
 * as an instant: "Tuesday morning" means Tuesday where the garage is.
 */
export function halfDayToSlot(input: {
  date: string;
  half: HalfDay;
  hours?: Interval[];
  offsetMinutes?: number;
}): { slotStart: string; slotEnd: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
    throw new ValidationError(`date must be YYYY-MM-DD, got "${input.date}"`);
  }
  const offset = input.offsetMinutes ?? 60;
  const interval = intervalFor(input.half, input.hours);

  const at = (hhmm: string): string => {
    const local = Date.parse(`${input.date}T${hhmm}:00.000Z`);
    if (Number.isNaN(local)) throw new ValidationError(`Invalid time "${hhmm}"`);
    return new Date(local - offset * 60_000).toISOString();
  };

  const slotStart = at(interval.from);
  const slotEnd = at(interval.to);
  if (slotEnd <= slotStart) {
    throw new ValidationError('Opening hours end before they start', { interval });
  }
  return { slotStart, slotEnd };
}
