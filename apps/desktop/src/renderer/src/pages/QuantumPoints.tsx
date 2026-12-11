import { useTranslation } from 'react-i18next';
import { Panel, Empty } from '../components/Panel';
import { useApi } from '../lib/useApi';
import { dateTime, num } from '../lib/format';
import type { QpTxRow } from '../../../shared/ipc';
import type { EconomyConfig } from '@quantum-race/shared/config';

export function QuantumPoints() {
  const { t } = useTranslation();
  const { data: cfg } = useApi<EconomyConfig>('config.get');
  const unified = cfg?.tickets.unifiedQp === true;
  const { data: recent } = useApi<QpTxRow[]>('qp.recent', { limit: 60 });

  return (
    <div className="grid grid-cols-12 gap-5">
      <Panel
        className="col-span-5"
        title={unified ? 'Quantum Points (QP)' : t('qp.separationTitle')}
      >
        <p className="text-[13.5px] leading-relaxed text-ink-dim">
          {t(unified ? 'settings.unifiedQpHelp' : 'qp.separation')}
        </p>
        {cfg && (
          <>
            <h3 className="qr-title mt-5 mb-2 text-[11px] text-ink-dim">{t('qp.rates')}</h3>
            <table className="qr-table">
              <tbody>
                {(['follower', 'tier1', 'tier2', 'tier3'] as const).map((c) => (
                  <tr key={c}>
                    <td className="text-warn">
                      {unified ? 'QP' : t('qp.kind.loyalty')} · {t(`viewers.category.${c}`)}
                    </td>
                    <td className="qr-num text-right text-warn">
                      {cfg.presence.loyaltyQpPerMinute[c] +
                        (unified ? cfg.presence.giveawayQpPerMinute : 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[12px] text-ink-faint">
              {t('qp.interval', { n: cfg.presence.intervalMinutes })}
            </p>

            <h3 className="qr-title mt-6 mb-2 text-[11px] text-ink-dim">{t('qp.giftTable')}</h3>
            <table className="qr-table">
              <thead>
                <tr>
                  <th>{t('qp.giftCol.pack')}</th>
                  <th className="text-right">{t('qp.giftCol.base')}</th>
                  <th className="text-right">{t('qp.giftCol.mult')}</th>
                  <th className="text-right">{t('qp.giftCol.total')}</th>
                </tr>
              </thead>
              <tbody>
                {cfg.giftSubscriptions.packages.map((p) => (
                  <tr key={p.size}>
                    <td className="qr-num">x{p.size}</td>
                    <td className="qr-num text-right">
                      {num(p.size * cfg.giftSubscriptions.baseQpPerGift)}
                    </td>
                    <td className="qr-num text-right">x{(p.multiplierBp / 10000).toFixed(1)}</td>
                    <td className="qr-num text-right text-warn">
                      {num(
                        Math.floor(
                          (p.size * cfg.giftSubscriptions.baseQpPerGift * p.multiplierBp) / 10000,
                        ),
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </Panel>

      <Panel className="col-span-7" title={t('qp.recent')}>
        {!recent || recent.length === 0 ? (
          <Empty>{t('dashboard.empty')}</Empty>
        ) : (
          <div className="max-h-[680px] overflow-y-auto">
            <table className="qr-table">
              <tbody>
                {recent.map((r) => (
                  <tr key={r.id}>
                    <td className="w-28 text-ink-faint">{dateTime(r.createdAt)}</td>
                    <td className="truncate">{r.displayName}</td>
                    <td className="text-ink-dim">
                      {t(`qp.source.${r.source}`, { defaultValue: r.source })}
                    </td>
                    <td className={r.kind === 'giveaway' ? 'text-ok' : 'text-warn'}>
                      {unified ? 'QP' : t(`qp.kind.${r.kind}`)}
                    </td>
                    <td className={`qr-num text-right ${r.amount < 0 ? 'text-crit' : ''}`}>
                      {r.amount > 0 ? '+' : ''}
                      {num(r.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
