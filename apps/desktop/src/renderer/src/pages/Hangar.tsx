/**
 * QR-056 — «Hangar de Naves» (owner 2026-12-09): the catalog of original
 * ships, how many pilots fly each one, and which are available for `!nave`.
 * Cosmetic only.
 */
import { useTranslation } from 'react-i18next';
import { Shuffle } from 'lucide-react';
import { ShipDefs, ShipSvg } from '@quantum-race/ui';
import { Panel } from '../components/Panel';
import { useAction, useApi } from '../lib/useApi';
import { useUi } from '../lib/store';
import type { HangarDto } from '../../../shared/ipc';

const ALIAS: Record<HangarDto['ships'][number]['id'], { es: string; en: string }> = {
  falcon: { es: 'halcon', en: 'falcon' },
  lance: { es: 'lanza', en: 'lance' },
  manta: { es: 'manta', en: 'manta' },
  hammer: { es: 'martillo', en: 'hammer' },
  wasp: { es: 'avispa', en: 'wasp' },
  raven: { es: 'cuervo', en: 'raven' },
  trident: { es: 'tridente', en: 'trident' },
  mule: { es: 'mulo', en: 'mule' },
};

export function Hangar() {
  const { t, i18n } = useTranslation();
  const act = useAction();
  const mode = useUi((s) => s.mode);
  const { data, reload } = useApi<HangarDto>('hangar.overview', {}, { pollMs: 5_000 });
  if (!data) return null;
  const lang = i18n.language.startsWith('en') ? 'en' : 'es';
  return (
    <div className="grid grid-cols-12 gap-5">
      <div className="col-span-12 flex items-center justify-between gap-4">
        <p className="text-[12.5px] text-ink-dim">
          {t('hangar.note')} {t('hangar.chosen', { count: data.chosen })}
        </p>
        {mode === 'demo' && (
          <button
            type="button"
            className="qr-btn shrink-0"
            onClick={async () => {
              const n = await act<number>('hangar.demoRandom', {}, (x) =>
                t('hangar.demoDone', { count: x }),
              );
              if (n !== null) reload();
            }}
          >
            <Shuffle size={14} /> {t('hangar.demoRandom')}
          </button>
        )}
      </div>
      {data.ships.map((s, i) => (
        <Panel
          key={s.id}
          className="col-span-6 xl:col-span-3"
          title={t(`ships.${s.id}.name`)}
          subtitle={t(`ships.${s.id}.class`)}
        >
          <svg
            viewBox="-75 -42 140 84"
            className={`h-36 w-full rounded-lg bg-[#050b14]/70 ${s.enabled ? '' : 'opacity-35 grayscale'}`}
            role="img"
            aria-label={t(`ships.${s.id}.name`)}
          >
            <ShipDefs />
            <ShipSvg ship={s.id} hue={(i * 137.508) % 360} scale={1.2} />
          </svg>
          <p className="mt-3 min-h-[54px] text-[12.5px] leading-relaxed text-ink-dim">
            {t(`ships.${s.id}.desc`)}
          </p>
          <div className="mt-2 flex items-center justify-between text-[12px]">
            <span className="qr-num text-ink-faint">
              {t('hangar.chat', { alias: ALIAS[s.id][lang] })}
            </span>
            <span className="text-right text-cyan">
              {t('hangar.pilots', { count: s.pilots })}
              {s.flying !== s.pilots && (
                <span className="block text-[11px] text-ink-faint">
                  {t('hangar.flying', { count: s.flying })}
                </span>
              )}
            </span>
          </div>
          <label className="mt-3 flex items-center gap-2 text-[12.5px]">
            <input
              type="checkbox"
              checked={s.enabled}
              disabled={s.isDefault}
              onChange={async (e) => {
                const r = await act<HangarDto>('hangar.toggle', {
                  ship: s.id,
                  enabled: e.target.checked,
                });
                if (r) reload();
              }}
            />
            {s.isDefault
              ? t('hangar.default')
              : s.enabled
                ? t('hangar.enabled')
                : t('hangar.disabled')}
          </label>
        </Panel>
      ))}
    </div>
  );
}
