/**
 * QR-053 — "Recompensas de Sub": subs, resubs and gifted subs together (owner
 * 2026-12-08). Summary of the month, the loyalty reward rules (saved through
 * the native before → after confirmation), the history of events and, in DEMO,
 * a simulator. Subscriptions only ever give LOYALTY QP — never giveaway QP,
 * automatic tickets or reservations.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Gift, Plus, Save, Star, Trash2, Zap } from 'lucide-react';
import type { EconomyConfig } from '@quantum-race/shared/config';
import { Empty, Panel, Stat } from '../../components/Panel';
import { useAction, useApi } from '../../lib/useApi';
import { useUi } from '../../lib/store';
import { dateTime, num } from '../../lib/format';
import type { SubOverviewDto, IpcRequest } from '../../../../shared/ipc';

const TIERS = ['tier1', 'tier2', 'tier3'] as const;
const CATEGORIES = ['regular', 'follower', 'tier1', 'tier2', 'tier3'] as const;
const intVal = (v: string, min = 0) => Math.max(min, Math.floor(Number(v) || 0));

export function SubRewards() {
  const { t } = useTranslation();
  const mode = useUi((s) => s.mode);
  const { data: ov, reload } = useApi<SubOverviewDto>(
    'subs.overview',
    { limit: 60 },
    { pollMs: 5_000 },
  );
  const total = ov ? ov.active.tier1 + ov.active.tier2 + ov.active.tier3 : 0;

  return (
    <div className="grid grid-cols-12 gap-5">
      <div className="col-span-12 grid grid-cols-4 gap-5">
        <Stat
          label={t('subs.active')}
          value={ov ? num(total) : '—'}
          hint={
            ov
              ? t('subs.activeHint', {
                  t1: ov.active.tier1,
                  t2: ov.active.tier2,
                  t3: ov.active.tier3,
                  gifted: ov.active.gifted,
                })
              : null
          }
        />
        <Stat
          label={t('subs.monthSubs')}
          value={ov ? num(ov.month.subs + ov.month.resubs) : '—'}
          hint={
            ov ? t('subs.monthSubsHint', { subs: ov.month.subs, resubs: ov.month.resubs }) : null
          }
          accent="violet"
        />
        <Stat
          label={t('subs.monthGifts')}
          value={ov ? num(ov.month.giftedSubs) : '—'}
          hint={
            ov
              ? t('subs.monthGiftsHint', {
                  bundles: ov.month.giftBundles,
                  anon: ov.month.anonymousBundles,
                })
              : null
          }
          accent="ok"
        />
        <Stat
          label={t('subs.monthQp')}
          value={ov ? num(ov.month.loyaltyQp) : '—'}
          hint={ov ? (ov.qpEarningOn ? t('subs.qpOn') : t('subs.qpOff')) : null}
          accent="warn"
        />
      </div>

      <p className="col-span-12 -mt-2 text-[12px] text-ink-faint">{t('subs.limits')}</p>

      <RulesPanel />

      <div className="col-span-7 flex flex-col gap-5">
        {mode === 'demo' && <Simulator onDone={reload} />}
        <Panel title={t('subs.history')} subtitle={t('subs.historyHint')}>
          {!ov || ov.recent.length === 0 ? (
            <Empty>{t('subs.empty')}</Empty>
          ) : (
            <div className="max-h-[560px] overflow-y-auto">
              <table className="qr-table">
                <tbody>
                  {ov.recent.map((r) => (
                    <tr key={r.id}>
                      <td className="w-28 text-ink-faint">{dateTime(r.at)}</td>
                      <td className="truncate">
                        {r.anonymous ? t('subs.anonymous') : (r.name ?? '—')}
                      </td>
                      <td className="text-ink-dim">
                        {t(`subs.kind.${r.kind}`, {
                          count: r.quantity ?? 0,
                          months: r.months ?? 0,
                        })}
                      </td>
                      <td className="text-ink-dim">
                        {r.tier ? t(`viewers.category.${r.tier}`) : ''}
                      </td>
                      <td
                        className={`qr-num text-right ${r.loyaltyQp > 0 ? 'text-warn' : 'text-ink-faint'}`}
                      >
                        {r.loyaltyQp > 0 ? `+${num(r.loyaltyQp)}` : '0'}
                      </td>
                      <td className="text-[11px] text-ink-faint">
                        {r.outcome === 'paused'
                          ? t('subs.outcome.paused')
                          : r.outcome === 'demo'
                            ? 'DEMO'
                            : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}

/** The loyalty reward rules for subs and gifts (saved with the native confirmation). */
function RulesPanel() {
  const { t } = useTranslation();
  const act = useAction();
  const { data: cfg } = useApi<EconomyConfig>('config.get');
  const [draft, setDraft] = useState<EconomyConfig | null>(null);
  useEffect(() => {
    if (cfg) setDraft(structuredClone(cfg));
  }, [cfg]);
  const patch = (fn: (c: EconomyConfig) => void) =>
    setDraft((d) => {
      if (!d) return d;
      const c = structuredClone(d);
      fn(c);
      return c;
    });
  if (!draft)
    return (
      <Panel className="col-span-5" title={t('subs.rules')}>
        <Empty>…</Empty>
      </Panel>
    );
  const gifts = draft.giftSubscriptions;
  const packQp = (size: number, bp: number) =>
    Math.floor((size * gifts.baseQpPerGift * bp) / 10_000);

  return (
    <Panel className="col-span-5" title={t('subs.rules')} subtitle={`v${draft.version}`}>
      <p className="text-[12.5px] leading-relaxed text-ink-dim">
        {t(draft.tickets.unifiedQp ? 'subs.unifiedRulesNote' : 'subs.rulesNote')}
      </p>

      <h3 className="qr-title mt-5 mb-2 text-[11px] text-ink-dim">
        <Star size={13} className="mr-1 inline" />
        {t('subs.bonusTitle')}
      </h3>
      <div className="grid grid-cols-3 gap-3">
        {TIERS.map((tier) => (
          <label key={tier} className="text-[12px] text-ink-dim">
            {t(`viewers.category.${tier}`)}
            <input
              type="number"
              min={0}
              className="qr-input qr-num mt-1"
              value={draft.subscriptions.eventBonusQp[tier]}
              onChange={(e) =>
                patch((c) => void (c.subscriptions.eventBonusQp[tier] = intVal(e.target.value)))
              }
            />
          </label>
        ))}
      </div>

      <h3 className="qr-title mt-5 mb-2 text-[11px] text-ink-dim">
        <Zap size={13} className="mr-1 inline" />
        {t('subs.perMinuteTitle')}
      </h3>
      <div className="grid grid-cols-5 gap-2">
        {CATEGORIES.map((c) => (
          <label key={c} className="text-[11.5px] text-ink-dim">
            {t(`viewers.category.${c}`)}
            <input
              type="number"
              min={0}
              className="qr-input qr-num mt-1"
              value={draft.presence.loyaltyQpPerMinute[c]}
              onChange={(e) =>
                patch((x) => void (x.presence.loyaltyQpPerMinute[c] = intVal(e.target.value)))
              }
            />
          </label>
        ))}
      </div>

      <h3 className="qr-title mt-5 mb-2 text-[11px] text-ink-dim">
        <Gift size={13} className="mr-1 inline" />
        {t('subs.giftTitle')}
      </h3>
      <label className="block text-[12px] text-ink-dim">
        {t('subs.giftBase')}
        <input
          type="number"
          min={0}
          className="qr-input qr-num mt-1"
          value={gifts.baseQpPerGift}
          onChange={(e) =>
            patch((c) => void (c.giftSubscriptions.baseQpPerGift = intVal(e.target.value)))
          }
        />
      </label>
      <table className="qr-table mt-3">
        <thead>
          <tr>
            <th>{t('qp.giftCol.pack')}</th>
            <th className="text-right">{t('qp.giftCol.mult')}</th>
            <th className="text-right">{t('qp.giftCol.total')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {gifts.packages.map((p, i) => (
            <tr key={i}>
              <td>
                <input
                  type="number"
                  min={1}
                  className="qr-input qr-num w-20"
                  value={p.size}
                  onChange={(e) =>
                    patch(
                      (c) =>
                        void (c.giftSubscriptions.packages[i]!.size = intVal(e.target.value, 1)),
                    )
                  }
                />
              </td>
              <td className="text-right">
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  className="qr-input qr-num w-20 text-right"
                  value={p.multiplierBp / 10_000}
                  onChange={(e) =>
                    patch(
                      (c) =>
                        void (c.giftSubscriptions.packages[i]!.multiplierBp = Math.max(
                          0,
                          Math.round(Number(e.target.value || 0) * 10_000),
                        )),
                    )
                  }
                />
              </td>
              <td className="qr-num text-right text-warn">{num(packQp(p.size, p.multiplierBp))}</td>
              <td className="text-right">
                <button
                  type="button"
                  className="qr-btn"
                  disabled={gifts.packages.length <= 1}
                  title={t('subs.removePack')}
                  onClick={() => patch((c) => void c.giftSubscriptions.packages.splice(i, 1))}
                >
                  <Trash2 size={14} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button
        type="button"
        className="qr-btn mt-2"
        onClick={() =>
          patch((c) => {
            const last = c.giftSubscriptions.packages.at(-1);
            c.giftSubscriptions.packages.push({
              size: (last?.size ?? 1) * 2,
              multiplierBp: last?.multiplierBp ?? 10_000,
            });
          })
        }
      >
        <Plus size={14} /> {t('subs.addPack')}
      </button>
      <p className="mt-2 text-[11.5px] text-ink-faint">{t('subs.packNote')}</p>

      <div className="mt-5 flex justify-end">
        <button
          type="button"
          className="qr-btn"
          onClick={async () => {
            const sorted = structuredClone(draft);
            sorted.giftSubscriptions.packages.sort((a, b) => a.size - b.size);
            await act<EconomyConfig>('config.save', { config: sorted }, (c) =>
              t('settings.saved', { version: c.version }),
            );
          }}
        >
          <Save size={16} /> {t('settings.save')}
        </button>
      </div>
    </Panel>
  );
}

/** DEMO only: try the rewards without Twitch. */
function Simulator({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const act = useAction();
  const [tier, setTier] = useState<(typeof TIERS)[number]>('tier1');
  const { data: viewers } = useApi<Array<{ userId: number; twitchUserId: string; login: string }>>(
    'commands.demoViewers',
    {},
    { pollMs: 5000 },
  );
  const [selected, setSelected] = useState('');
  const [redeliver, setRedeliver] = useState(false);
  const [busy, setBusy] = useState(false);
  const viewer = viewers?.find((v) => v.twitchUserId === selected);
  const run = async (
    payload: Pick<IpcRequest<'subs.simulate'>, 'kind' | 'quantity' | 'anonymous'>,
  ) => {
    if (busy || (selected && !viewer)) return;
    setBusy(true);
    try {
      const r = await act<{ loyaltyQp: number; duplicateIgnored: boolean }>(
        'subs.simulate',
        {
          tier,
          ...payload,
          redeliver,
          viewer:
            viewer && !payload.anonymous
              ? { userId: viewer.userId, twitchUserId: viewer.twitchUserId }
              : undefined,
        },
        (x) => t(x.duplicateIgnored ? 'subs.replayed' : 'subs.simulated', { qp: num(x.loyaltyQp) }),
      );
      if (r) onDone();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={t('subs.simTitle')} subtitle={t('subs.simHint')}>
      <label className="mb-3 grid gap-1">
        {t('subs.simViewer')}
        <select
          className="qr-input"
          disabled={busy}
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
        >
          <option value="">{t('subs.newViewer')}</option>
          {selected && !viewer && (
            <option value={selected} disabled>
              {t('subs.viewerChanged')}
            </option>
          )}
          {viewers?.map((v) => (
            <option key={v.userId} value={v.twitchUserId}>
              {v.login}
            </option>
          ))}
        </select>
      </label>
      <label className="mb-3 flex items-center gap-2 text-ink-dim">
        <input
          type="checkbox"
          disabled={busy}
          checked={redeliver}
          onChange={(e) => setRedeliver(e.target.checked)}
        />
        {t('subs.redeliver')}
      </label>
      <fieldset
        disabled={busy || (!!selected && !viewer)}
        className="flex flex-wrap items-center gap-2"
      >
        <select
          className="qr-input w-32"
          value={tier}
          onChange={(e) => setTier(e.target.value as (typeof TIERS)[number])}
        >
          {TIERS.map((x) => (
            <option key={x} value={x}>
              {t(`viewers.category.${x}`)}
            </option>
          ))}
        </select>
        <button type="button" className="qr-btn" onClick={() => run({ kind: 'sub' })}>
          <Star size={14} /> {t('subs.simSub')}
        </button>
        <button type="button" className="qr-btn" onClick={() => run({ kind: 'resub' })}>
          <Star size={14} /> {t('subs.simResub')}
        </button>
        {[1, 5, 10, 20].map((q) => (
          <button
            key={q}
            type="button"
            className="qr-btn"
            onClick={() => run({ kind: 'gift', quantity: q })}
          >
            <Gift size={14} /> x{q}
          </button>
        ))}
        <button
          type="button"
          className="qr-btn"
          onClick={() => run({ kind: 'gift', quantity: 5, anonymous: true })}
        >
          <Gift size={14} /> {t('subs.simAnon')}
        </button>
      </fieldset>
    </Panel>
  );
}
