import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlaskConical, Play, Trash2, Users } from 'lucide-react';
import { Panel } from './Panel';
import { useAction } from '../lib/useApi';
import { useUi } from '../lib/store';
import { num } from '../lib/format';

const SIZES = [10, 50, 100, 500, 1000] as const;
const DISTS = ['realistic', 'equal', 'whale'] as const;

export function DemoPanel({ blocked }: { blocked: boolean }) {
  const { t } = useTranslation();
  const act = useAction();
  const mode = useUi((s) => s.mode);
  const setMode = useUi((s) => s.setMode);
  const [size, setSize] = useState<(typeof SIZES)[number]>(50);
  const [dist, setDist] = useState<(typeof DISTS)[number]>('realistic');
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const switchMode = (m: 'production' | 'demo') =>
    run(async () => {
      const r = await act<{ mode: 'production' | 'demo' }>('app.setMode', { mode: m });
      if (r) setMode(r.mode);
    });

  if (mode !== 'demo') {
    return (
      <Panel title={t('demo.title')} subtitle={t('demo.onlyInDemo')}>
        <button
          type="button"
          className="qr-btn qr-btn-violet"
          disabled={busy}
          onClick={() => switchMode('demo')}
        >
          <FlaskConical size={16} /> {t('demo.switchToDemo')}
        </button>
      </Panel>
    );
  }

  return (
    <Panel title={t('demo.title')} subtitle={t('demo.intro')}>
      {blocked && (
        <p role="status" className="mb-3 text-warn">
          {t('demo.protectedGiveaway')}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label className="text-[12px] text-ink-dim">
          {t('demo.fleetSize')}
          <select
            className="qr-input mt-1"
            value={size}
            onChange={(e) => setSize(Number(e.target.value) as (typeof SIZES)[number])}
          >
            {SIZES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[12px] text-ink-dim">
          {t('demo.distribution')}
          <select
            className="qr-input mt-1"
            value={dist}
            onChange={(e) => setDist(e.target.value as (typeof DISTS)[number])}
          >
            {DISTS.map((d) => (
              <option key={d} value={d}>
                {t(`demo.dist.${d}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          className="qr-btn"
          disabled={busy || blocked}
          onClick={() =>
            run(() =>
              act<{ viewers: number; tickets: number }>(
                'demo.seed',
                { size, distribution: dist },
                (r) => t('demo.seeded', { viewers: num(r.viewers), tickets: num(r.tickets) }),
              ),
            )
          }
        >
          <Users size={16} /> {t('demo.seed')}
        </button>
        <button
          type="button"
          className="qr-btn"
          disabled={busy || blocked}
          onClick={() =>
            run(() =>
              act<{ ticks: number; presenceAwards: number }>('demo.tick', { count: 5 }, (r) =>
                t('demo.ticked', { ticks: r.ticks, awards: num(r.presenceAwards) }),
              ),
            )
          }
        >
          <Play size={16} /> {t('demo.tick')}
        </button>
        <button
          type="button"
          className="qr-btn qr-btn-danger"
          disabled={busy}
          // Confirmed with a native dialog in the main process (QR-025).
          onClick={() => void run(() => act('demo.reset', {}))}
        >
          <Trash2 size={16} /> {t('demo.reset')}
        </button>
        <button
          type="button"
          className="qr-btn ml-auto"
          disabled={busy}
          onClick={() => switchMode('production')}
        >
          {t('demo.switchToProduction')}
        </button>
      </div>
    </Panel>
  );
}
