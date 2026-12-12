/**
 * Timezone helpers. All timestamps are STORED in UTC (ms since epoch) and only
 * DISPLAYED in the configured timezone (default Europe/Madrid).
 */

interface LocalParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function localParts(utcMs: number, timeZone: string): LocalParts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts: Record<string, number> = {};
  for (const p of fmt.formatToParts(new Date(utcMs))) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  return {
    year: parts.year!,
    month: parts.month!,
    day: parts.day!,
    hour: parts.hour!,
    minute: parts.minute!,
    second: parts.second!,
  };
}

/** Offset (ms) of `timeZone` from UTC at the given instant. */
function offsetAt(utcMs: number, timeZone: string): number {
  const p = localParts(utcMs, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** UTC instant of a wall-clock time in `timeZone` (DST-safe for non-ambiguous times). */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const first = guess - offsetAt(guess, timeZone);
  const second = guess - offsetAt(first, timeZone);
  return second;
}

/** Local calendar day key, e.g. "2026-12-01", used for daily caps. */
export function localDayKey(utcMs: number, timeZone: string): string {
  const p = localParts(utcMs, timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** [start, end) UTC bounds of the local day containing `utcMs`. */
export function localDayBounds(utcMs: number, timeZone: string): { start: number; end: number } {
  const p = localParts(utcMs, timeZone);
  const start = zonedTimeToUtc(p.year, p.month, p.day, 0, 0, timeZone);
  const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  const end = zonedTimeToUtc(
    next.getUTCFullYear(),
    next.getUTCMonth() + 1,
    next.getUTCDate(),
    0,
    0,
    timeZone,
  );
  return { start, end };
}

/** [start, end) UTC bounds of the local calendar month containing `utcMs`. */
export function localMonthBounds(
  utcMs: number,
  timeZone: string,
): { start: number; end: number; year: number; month: number } {
  const p = localParts(utcMs, timeZone);
  const start = zonedTimeToUtc(p.year, p.month, 1, 0, 0, timeZone);
  const ny = p.month === 12 ? p.year + 1 : p.year;
  const nm = p.month === 12 ? 1 : p.month + 1;
  const end = zonedTimeToUtc(ny, nm, 1, 0, 0, timeZone);
  return { start, end, year: p.year, month: p.month };
}

/**
 * QR-043: strict "YYYY-MM-DDTHH:mm" wall-clock time in `timeZone` → UTC ms.
 * Refuses malformed input, times that do not exist (spring-forward gap) and
 * times that happen twice (fall-back overlap), so a calendar choice always
 * names exactly one instant.
 */
export type ZonedParse =
  { ok: true; utc: number } | { ok: false; reason: 'format' | 'nonexistent' | 'ambiguous' };

export function parseZonedLocal(value: string, timeZone: string): ZonedParse {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return { ok: false, reason: 'format' };
  const [year, month, day, hour, minute] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
    return { ok: false, reason: 'format' };
  }
  const real = new Date(Date.UTC(year, month - 1, day));
  if (real.getUTCMonth() !== month - 1 || real.getUTCDate() !== day) {
    return { ok: false, reason: 'format' };
  }
  const utc = zonedTimeToUtc(year, month, day, hour, minute, timeZone);
  const back = localParts(utc, timeZone);
  if (
    back.year !== year ||
    back.month !== month ||
    back.day !== day ||
    back.hour !== hour ||
    back.minute !== minute
  ) {
    return { ok: false, reason: 'nonexistent' };
  }
  for (const shift of [-3_600_000, 3_600_000]) {
    const p = localParts(utc + shift, timeZone);
    if (
      p.year === year &&
      p.month === month &&
      p.day === day &&
      p.hour === hour &&
      p.minute === minute
    ) {
      return { ok: false, reason: 'ambiguous' };
    }
  }
  return { ok: true, utc };
}

/** "YYYY-MM-DDTHH:mm" of an instant in `timeZone` (for calendar inputs). */
export function formatZonedLocal(utcMs: number, timeZone: string): string {
  const p = localParts(utcMs, timeZone);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${two(p.month)}-${two(p.day)}T${two(p.hour)}:${two(p.minute)}`;
}

/**
 * The last `n` local calendar days ending with the day of `utcMs`, oldest first,
 * and the UTC start of the oldest one. Built by calendar arithmetic, never by
 * subtracting 24 h, so days are never skipped or repeated around DST changes
 * (review K4, QR-050).
 */
export function lastLocalDays(
  utcMs: number,
  timeZone: string,
  n: number,
): { days: string[]; since: number } {
  const p = localParts(utcMs, timeZone);
  const days: string[] = [];
  let first = { y: p.year, m: p.month, d: p.day };
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(p.year, p.month - 1, p.day - i));
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    if (i === n - 1) first = { y, m, d: day };
    days.push(`${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
  }
  return { days, since: zonedTimeToUtc(first.y, first.m, first.d, 0, 0, timeZone) };
}
