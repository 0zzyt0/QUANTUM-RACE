import i18n from '../i18n';

export const TIMEZONE = 'Europe/Madrid';

function locale() {
  return i18n.language === 'en' ? 'en-GB' : 'es-ES';
}

export function num(n: number): string {
  return new Intl.NumberFormat(locale()).format(n);
}

export function compact(n: number): string {
  return new Intl.NumberFormat(locale(), { notation: 'compact', maximumFractionDigits: 1 }).format(
    n,
  );
}

export function dateTime(ms: number): string {
  return new Intl.DateTimeFormat(locale(), {
    timeZone: TIMEZONE,
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(ms);
}

export function shortDay(dayKey: string): string {
  const [y, m, d] = dayKey.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(locale(), {
    timeZone: 'UTC',
    day: '2-digit',
    month: 'short',
  }).format(Date.UTC(y, m - 1, d));
}

/** Localised probability: the integer-derived string "12.34" → "12,34" in Spanish. */
export function pct(p: string): string {
  return i18n.language === 'en' ? p : p.replace('.', ',');
}

export function countdown(ms: number): { d: number; h: number; m: number } {
  const s = Math.max(0, Math.floor(ms / 1000));
  return {
    d: Math.floor(s / 86400),
    h: Math.floor((s % 86400) / 3600),
    m: Math.floor((s % 3600) / 60),
  };
}
