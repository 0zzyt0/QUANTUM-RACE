/** QR-043: when the OBS announcement appears (presentation only). */
import { useTranslation } from 'react-i18next';
import type { BannerDisplay } from '@quantum-race/shared';

export function DisplayControls({
  value,
  onChange,
}: {
  value: BannerDisplay;
  onChange: (d: BannerDisplay) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-3 rounded border border-cyan/15 p-3">
      <div className="text-[12px] uppercase tracking-[0.12em] text-ink-faint">
        {t('gw.display.title')}
      </div>
      <div className="flex flex-wrap gap-2">
        {(['permanent', 'temporary', 'periodic'] as const).map((m) => (
          <label
            key={m}
            className={`flex cursor-pointer flex-col rounded border px-3 py-2 text-[12.5px] ${value.mode === m ? 'border-cyan/60 bg-cyan/10 text-cyan' : 'border-cyan/15 text-ink-dim'}`}
          >
            <span className="flex items-center gap-2">
              <input
                type="radio"
                name="display-mode"
                checked={value.mode === m}
                onChange={() => onChange({ ...value, mode: m })}
              />
              {t(`gw.display.${m}`)}
            </span>
            <span className="text-[11px] text-ink-faint">{t(`gw.display.${m}Help`)}</span>
          </label>
        ))}
      </div>
      {value.mode !== 'permanent' && (
        <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-ink-dim">
          <label className="flex items-center gap-2">
            {t('gw.display.seconds')}
            <input
              type="number"
              className="qr-input w-24"
              min={5}
              max={600}
              value={value.seconds}
              onChange={(e) =>
                onChange({
                  ...value,
                  seconds: Math.min(600, Math.max(5, Number(e.target.value) || 5)),
                })
              }
            />
          </label>
          {value.mode === 'periodic' && (
            <label className="flex items-center gap-2">
              {t('gw.display.every')}
              <input
                type="number"
                className="qr-input w-24"
                min={1}
                max={240}
                value={value.everyMinutes}
                onChange={(e) =>
                  onChange({
                    ...value,
                    everyMinutes: Math.min(240, Math.max(1, Number(e.target.value) || 1)),
                  })
                }
              />
              {t('gw.display.minutes')}
            </label>
          )}
        </div>
      )}
      <p className="text-[11.5px] text-ink-faint">{t('gw.display.note')}</p>
    </div>
  );
}
