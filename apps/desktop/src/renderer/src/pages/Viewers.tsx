import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, Pencil, Ban } from 'lucide-react';
import { BalanceReset } from '../components/BalanceReset';
import { ViewerAdjustment } from '../components/ViewerAdjustment';
import { useUi } from '../lib/store';
import { Panel, Empty } from '../components/Panel';
import { useApi, useAction } from '../lib/useApi';
import { num } from '../lib/format';
import type { EconomyConfig } from '@quantum-race/shared/config';
import type { ViewerRow } from '../../../shared/ipc';

const PAGE = 50;

export function Viewers() {
  const { t } = useTranslation();
  const mode = useUi((s) => s.mode);
  const act = useAction();
  const { data: cfg } = useApi<EconomyConfig>('config.get');
  const unified = cfg?.tickets.unifiedQp === true;
  const [selection, setSelection] = useState<{
    viewer: ViewerRow;
    mode: typeof mode;
    seasonId: number | null;
  } | null>(null);
  const [reset, setReset] = useState<{ viewer?: ViewerRow; mode: typeof mode } | null>(null);
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const { data } = useApi<{
    rows: ViewerRow[];
    total: number;
    mode: typeof mode;
    seasonId: number | null;
  }>('viewers.list', {
    search,
    limit: PAGE,
    offset,
  });

  const showWallet = data?.rows.some((row) => row.wallet !== undefined);
  return (
    <Panel
      title={t('viewers.title')}
      subtitle={data ? t('viewers.total', { count: data.total }) : undefined}
      action={
        <label className="relative block w-80">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" />
          <input
            className="qr-input pl-9"
            placeholder={t('viewers.search')}
            value={search}
            maxLength={64}
            onChange={(e) => {
              setSearch(e.target.value);
              setOffset(0);
            }}
          />
        </label>
      }
    >
      <div className="mb-3">
        <button type="button" className="qr-btn qr-btn-danger" onClick={() => setReset({ mode })}>
          {t('balanceReset.allButton')}
        </button>
      </div>
      {reset?.mode === mode && (
        <BalanceReset
          key={reset.viewer?.id ?? 'all'}
          viewer={reset.viewer}
          onClose={() => setReset(null)}
        />
      )}
      {!data || data.mode !== mode || data.rows.length === 0 ? (
        <Empty>{t('dashboard.empty')}</Empty>
      ) : (
        <>
          <table className="qr-table">
            <thead>
              <tr>
                <th>{t('viewers.col.pilot')}</th>
                <th>{t('viewers.col.login')}</th>
                <th>{t('viewers.col.twitchId')}</th>
                <th>{t('viewers.col.category')}</th>
                <th className="text-right">{unified ? 'QP' : t('viewers.col.giveawayQp')}</th>
                {!unified && <th className="text-right">{t('viewers.col.loyaltyQp')}</th>}
                <th className="text-right">{t('viewers.col.tickets')}</th>
                <th className="text-right">{t('viewers.col.recoverableTickets')}</th>
                {showWallet && <th className="text-right">{t('viewers.col.walletAvailable')}</th>}
                <th>{t('viewers.adjust.title')}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((v) => (
                <tr key={v.id}>
                  <td className="font-medium">{v.displayName}</td>
                  <td className="qr-num text-ink-dim">{v.login}</td>
                  <td className="qr-num text-ink-faint">{v.twitchUserId}</td>
                  <td>
                    <span
                      className={v.category.startsWith('tier') ? 'text-violet' : 'text-ink-dim'}
                    >
                      {t(`viewers.category.${v.category}`)}
                    </span>
                  </td>
                  <td className="qr-num text-right text-ok">
                    {num(v.giveawayQp + (unified ? v.loyaltyQp : 0))}
                  </td>
                  {!unified && <td className="qr-num text-right text-warn">{num(v.loyaltyQp)}</td>}
                  <td className="qr-num text-right text-cyan">{num(v.tickets)}</td>
                  <td className="qr-num text-right text-ok">{num(v.recoverableTickets ?? 0)}</td>
                  {showWallet && (
                    <td className="qr-num text-right text-ok">
                      {v.wallet ? num(v.wallet.available) : '—'}
                    </td>
                  )}
                  <td>
                    <button
                      type="button"
                      className="qr-btn"
                      aria-label={t('viewers.adjust.open', { name: v.displayName })}
                      onClick={() =>
                        setSelection({ viewer: v, mode: data.mode, seasonId: data.seasonId })
                      }
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      className="qr-btn qr-btn-danger"
                      onClick={() => setReset({ viewer: v, mode })}
                    >
                      {t('balanceReset.title')}
                    </button>
                    <button
                      type="button"
                      className="qr-btn qr-btn-danger"
                      title={t('blacklist.block')}
                      onClick={() =>
                        void act('blacklist.set', {
                          login: v.login,
                          twitchUserId: v.twitchUserId,
                          mode,
                          blocked: true,
                        })
                      }
                    >
                      <Ban size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              className="qr-btn"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - PAGE))}
            >
              {t('viewers.prev')}
            </button>
            <button
              type="button"
              className="qr-btn"
              disabled={offset + PAGE >= data.total}
              onClick={() => setOffset(offset + PAGE)}
            >
              {t('viewers.next')}
            </button>
          </div>
        </>
      )}
      {selection?.mode === mode && (
        <ViewerAdjustment
          key={`${selection.viewer.id}:${unified}`}
          viewer={selection.viewer}
          unified={unified}
          seasonId={selection.seasonId}
          onClose={() => setSelection(null)}
        />
      )}
    </Panel>
  );
}
