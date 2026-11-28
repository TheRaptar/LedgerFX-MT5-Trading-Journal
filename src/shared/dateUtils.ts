// Pure calendar-date helpers (ISO "YYYY-MM-DD" strings, no timezone surprises).
// Used so views never hard-code a month: "today", "this week" and "this month" always follow the clock.

/** Today's calendar date in the given IANA time zone. */
export function todayIso(timeZone: string, now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const g = (t: string) => parts.find((p) => p.type === t)?.value;
    const y = g('year');
    const m = g('month');
    const d = g('day');
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fall through to UTC
  }
  return now.toISOString().slice(0, 10);
}

function toUtcDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

function fromUtcDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDaysIso(iso: string, days: number): string {
  const d = toUtcDate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return fromUtcDate(d);
}

/** Monday of the week containing the date (weeks run Monday–Sunday). */
export function mondayOf(iso: string): string {
  const d = toUtcDate(iso);
  const offset = (d.getUTCDay() + 6) % 7;
  return addDaysIso(iso, -offset);
}

export function weekBounds(iso: string): { from: string; to: string } {
  const from = mondayOf(iso);
  return { from, to: addDaysIso(from, 6) };
}

export function monthBounds(iso: string): { from: string; to: string } {
  const d = toUtcDate(iso);
  const from = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  return { from: fromUtcDate(from), to: fromUtcDate(to) };
}

export function yearBounds(iso: string): { from: string; to: string } {
  const y = toUtcDate(iso).getUTCFullYear();
  return { from: `${y}-01-01`, to: `${y}-12-31` };
}

/** ISO-8601 week number (1–53). */
export function isoWeekNumber(iso: string): number {
  const d = toUtcDate(iso);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - day + 3); // Thursday of this week
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const diff = (d.getTime() - firstThursday.getTime()) / 86400000;
  return 1 + Math.round((diff - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function weekLabel(fromIso: string, toIso: string): string {
  const a = toUtcDate(fromIso);
  const b = toUtcDate(toIso);
  const sameMonth = a.getUTCMonth() === b.getUTCMonth();
  const left = sameMonth ? `${a.getUTCDate()}` : `${a.getUTCDate()} ${MONTHS[a.getUTCMonth()]}`;
  return `Week ${isoWeekNumber(fromIso)} (${left}–${b.getUTCDate()} ${MONTHS[b.getUTCMonth()]} ${b.getUTCFullYear()})`;
}
