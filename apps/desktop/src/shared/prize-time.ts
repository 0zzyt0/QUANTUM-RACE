import { formatZonedLocal, parseZonedLocal } from '@quantum-race/shared';

export function prizeTime(ms: number, zone: string) {
  const local = formatZonedLocal(ms, zone).replace('T', ' ');
  const iso = new Date(ms).toISOString();
  return (
    local +
    iso.slice(16, 19) +
    ' ' +
    zone +
    (zone === 'UTC' ? '' : ' (' + iso.slice(11, 19) + ' UTC)')
  );
}

/** datetime-local has no offset. Never let the PC silently pick one in a DST fold. */
export function answerTime(value: string, zone: string): number | null {
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d)(?::([0-5]\d)(?:\.(\d{1,3}))?)?$/.exec(value);
  if (!match) return null;
  const minute = parseZonedLocal(match[1]!, zone);
  if (!minute.ok) return null;
  // Also reject transitions other than a one-hour shift (e.g. Lord Howe).
  for (const delta of [-86_400_000, 86_400_000]) {
    const nearby = Date.parse(formatZonedLocal(minute.utc + delta, zone) + 'Z');
    const alternative = minute.utc + delta + Date.parse(match[1] + 'Z') - nearby;
    if (!Number.isFinite(alternative)) return null;
    if (alternative !== minute.utc && formatZonedLocal(alternative, zone) === match[1]) return null;
  }
  return minute.utc + Number(match[2] ?? 0) * 1000 + Number((match[3] ?? '').padEnd(3, '0'));
}
