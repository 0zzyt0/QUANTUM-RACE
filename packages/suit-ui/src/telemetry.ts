/**
 * Pure formatting and deterministic telemetry helpers for SUIT UI.
 * Never uses Math.random() (AGENTS.md §3).
 */

export type SuitLocale = 'es' | 'en';
export type SuitTone = 'cyan' | 'amber' | 'emerald' | 'crimson' | 'violet';
export type SuitStatusKind =
  'online' | 'offline' | 'standby' | 'demo' | 'production' | 'warning' | 'error' | 'info';

export type BootDatabaseState = 'opening' | 'ready' | 'error' | null;

const NUMBER_FORMATTERS: Record<SuitLocale, Intl.NumberFormat> = {
  es: new Intl.NumberFormat('es-ES'),
  en: new Intl.NumberFormat('en-US'),
};

const MADRID_TIME_FORMATTERS: Record<SuitLocale, Intl.DateTimeFormat> = {
  es: new Intl.DateTimeFormat('es-ES', {
    timeZone: 'Europe/Madrid',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }),
  en: new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Madrid',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }),
};

/** Format integer telemetry values consistently per UI language, or '—' if unavailable. */
export function formatTelemetryNumber(
  value: number | null | undefined,
  locale: SuitLocale,
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return NUMBER_FORMATTERS[locale].format(value);
}

/** Display local Europe/Madrid time (AGENTS.md §2: store UTC, display local). */
export function formatMadridClock(date: Date, locale: SuitLocale): string {
  return MADRID_TIME_FORMATTERS[locale].format(date);
}

/**
 * Deterministic boot telemetry percentage in [0, 100] derived solely from
 * revealed checklist steps and authoritative backend database state.
 */
export function computeBootProgress(
  visibleSteps: number,
  totalSteps: number,
  dbState: BootDatabaseState,
): number {
  if (totalSteps <= 0) return 0;
  if (dbState === 'ready') return 100;
  if (dbState === 'error') {
    const failStep = Math.min(2, totalSteps);
    return Math.round((failStep / totalSteps) * 100);
  }
  const clamped = Math.max(0, Math.min(visibleSteps, totalSteps));
  // Cap at 92% while the database is still opening so the bar never claims completion early.
  return Math.min(92, Math.round((clamped / totalSteps) * 90));
}
