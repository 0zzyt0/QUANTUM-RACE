import { useEffect, useState } from 'react';
import type { TFunction } from 'i18next';
import type { BannerPhase } from '@quantum-race/shared';
import { api, ApiError } from '../../lib/api';

export function useNow(stepMs = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), stepMs);
    return () => clearInterval(id);
  }, [stepMs]);
  return now;
}

/** Data URL of a managed image (prize image or logo), loaded once per id. */
const cache = new Map<string, string | null>();
export function useImage(id: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(id ? (cache.get(id) ?? null) : null);
  useEffect(() => {
    if (!id) return setUrl(null);
    if (cache.has(id)) return setUrl(cache.get(id) ?? null);
    let live = true;
    void api<{ dataUrl: string | null }>('giveaway.image', { id })
      .then((r) => {
        cache.set(id, r.dataUrl);
        if (live) setUrl(r.dataUrl);
      })
      .catch(() => live && setUrl(null));
    return () => {
      live = false;
    };
  }, [id]);
  return url;
}

export function rememberImage(id: string, dataUrl: string | null) {
  cache.set(id, dataUrl);
}

/** Friendly message for a refused action. */
export function errorText(t: TFunction, e: unknown): string {
  if (!(e instanceof ApiError)) return t('errors.INTERNAL');
  if (['INVALID_DATE', 'IMAGE_REJECTED'].includes(e.code)) {
    const key = e.message.replace(/[^a-z_: ]/g, '').replace(': ', '.');
    return t(`gw.err.${key}`, { defaultValue: t(`errors.${e.code}`) });
  }
  return t(`errors.${e.code}`, { defaultValue: e.code });
}

export const PHASE_STYLE: Record<BannerPhase, string> = {
  scheduled: 'border-violet/50 bg-violet/10 text-violet',
  open: 'border-ok/50 bg-ok/10 text-ok',
  closed: 'border-warn/50 bg-warn/10 text-warn',
  ready: 'border-cyan/50 bg-cyan/10 text-cyan',
  drawn: 'border-ink-dim/40 bg-ink-dim/10 text-ink-dim',
  cancelled: 'border-crit/50 bg-crit/10 text-crit',
};

export function PhaseBadge({ phase, label }: { phase: BannerPhase; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold uppercase tracking-[0.12em] ${PHASE_STYLE[phase]}`}
    >
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
      {label}
    </span>
  );
}
