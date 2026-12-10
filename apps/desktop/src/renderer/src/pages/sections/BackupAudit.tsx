/**
 * QR-049: «Copias de seguridad y Auditoría». Owner decision 2026-12-08: one
 * section; the backup file keeps being the database copy, which already
 * contains the hash-chained audit log.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DatabaseBackup, ScrollText } from 'lucide-react';
import { TabBar, useSectionTab, type TabDef } from '../../components/TabBar';
import { Panel } from '../../components/Panel';
import { Audit } from '../Audit';
import { useAction, useApi } from '../../lib/useApi';
import { useUi } from '../../lib/store';

const KEYS = ['backup', 'audit'] as const;
type Key = (typeof KEYS)[number];

export function BackupAudit() {
  const { t } = useTranslation();
  const act = useAction();
  const mode = useUi((s) => s.mode);
  const [busy, setBusy] = useState(false);
  const [viewerId, setViewerId] = useState('');
  const [maskedAlias, setMaskedAlias] = useState('');
  const [kind, setKind] = useState<'viewers' | 'balances' | 'tickets'>('viewers');
  const [format, setFormat] = useState<'csv' | 'json'>('csv');
  const { data: history, reload } = useApi<{
    enabled: boolean;
    keep: number | null;
    rows: Array<{ name: string; createdAt: number; bytes: number }>;
    error: string | null;
  }>('backup.history', {}, { pollMs: 30_000 });
  const [info, setInfo] = useState<{
    environment: string;
    bytes: number;
    sha256: string;
    migrations: number;
  } | null>(null);
  const run = async (method: 'backup.create' | 'backup.inspect' | 'backup.restoreDemo') => {
    setBusy(true);
    try {
      const result = await act<{
        cancelled: boolean;
        environment: string;
        bytes: number;
        sha256: string;
        migrations: number;
      }>(method, {});
      if (result && !result.cancelled) setInfo(result);
    } finally {
      setBusy(false);
    }
  };
  const tab = useSectionTab<Key>('backup', KEYS);
  const tabs: Array<TabDef<Key>> = [
    { key: 'backup', label: t('tabs.backup'), icon: DatabaseBackup },
    { key: 'audit', label: t('tabs.audit'), icon: ScrollText },
  ];
  return (
    <div className="grid gap-5">
      <TabBar route="backup" tabs={tabs} active={tab} />
      {tab === 'backup' && (
        <Panel title={t('backupHub.title')} subtitle={t('backupHub.subtitle')}>
          <ul className="grid gap-2 text-[13px] text-ink-dim">
            <li>{t('backupHub.automatic')}</li>
            <li>{t('backupHub.includesAudit')}</li>
            <li className="text-warn">{t('backup.scope')}</li>
          </ul>
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              className="qr-btn"
              disabled={busy}
              onClick={() => void run('backup.create')}
            >
              {t('backup.create')}
            </button>
            <button
              type="button"
              className="qr-btn"
              disabled={busy}
              onClick={() => void run('backup.inspect')}
            >
              {t('backup.inspect')}
            </button>
            <button
              type="button"
              className="qr-btn"
              disabled={busy || mode !== 'demo'}
              onClick={() => void run('backup.restoreDemo')}
            >
              {t('backup.restore')}
            </button>
          </div>
          <div className="mt-5 grid gap-3">
            <label className="flex items-center gap-3 text-[13px]">
              <input
                type="checkbox"
                checked={history?.enabled ?? false}
                disabled={busy || !history}
                onChange={async (event) => {
                  setBusy(true);
                  try {
                    await act('backup.schedule', { enabled: event.target.checked });
                    reload();
                  } finally {
                    setBusy(false);
                  }
                }}
              />
              {t('backup.daily')}
            </label>
            <p className="text-[12px] text-ink-dim">{t('backup.dailyHelp')}</p>
            <label className="text-[12px] text-ink-dim">
              {t('backup.retention')}
              <select
                className="qr-input mt-1"
                value={history?.keep ?? ''}
                disabled={busy || !history}
                onChange={async (event) => {
                  const keep = event.target.value === '' ? null : Number(event.target.value);
                  setBusy(true);
                  try {
                    await act('backup.retention', { keep });
                    reload();
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <option value="">{t('backup.keepAll')}</option>
                {[7, 14, 30, 60, 90, 180, 365].map((count) => (
                  <option key={count} value={count}>
                    {count}
                  </option>
                ))}
              </select>
            </label>
            {history?.error && <p className="text-warn">{t('backup.scheduleError')}</p>}
            <h3 className="qr-title text-[13px]">{t('backup.history')}</h3>
            {history?.rows.length === 0 && (
              <p className="text-[12px] text-ink-dim">{t('backup.empty')}</p>
            )}
            {history?.rows.map((entry) => (
              <div
                key={entry.name}
                className="grid gap-1 border-b border-white/10 pb-2 text-[12px]"
              >
                <p>{new Date(entry.createdAt).toLocaleString()}</p>
                <p className="break-all text-ink-dim">
                  {entry.name} · {entry.bytes.toLocaleString()} B
                </p>
              </div>
            ))}
          </div>
          <div className="mt-5 grid gap-3">
            <h3 className="qr-title text-[13px]">{t('backup.export')}</h3>
            <div className="flex flex-wrap gap-3">
              <select
                aria-label={t('backup.reportKind')}
                className="qr-input"
                value={kind}
                onChange={(event) => setKind(event.target.value as typeof kind)}
                disabled={busy}
              >
                {(['viewers', 'balances', 'tickets'] as const).map((value) => (
                  <option key={value} value={value}>
                    {t(`backup.report.${value}`)}
                  </option>
                ))}
              </select>
              <select
                aria-label={t('backup.reportFormat')}
                className="qr-input"
                value={format}
                onChange={(event) => setFormat(event.target.value as typeof format)}
                disabled={busy}
              >
                <option value="csv">CSV</option>
                <option value="json">JSON</option>
              </select>
              <button
                type="button"
                className="qr-btn"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await act('backup.export', { kind, format });
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t('backup.export')}
              </button>
            </div>
          </div>
          <div className="mt-5 grid gap-3">
            <h3 className="qr-title text-[13px]">{t('backup.exportViewer')}</h3>
            <p className="text-[12px] text-ink-dim">{t('backup.viewerExportHelp')}</p>
            <div className="flex flex-wrap gap-3">
              <input
                className="qr-input"
                aria-label={t('backup.viewerId')}
                placeholder={t('backup.viewerId')}
                inputMode="numeric"
                maxLength={20}
                value={viewerId}
                disabled={busy}
                onChange={(event) => setViewerId(event.target.value)}
              />
              <button
                type="button"
                className="qr-btn"
                disabled={busy || !/^[0-9]{1,20}$/.test(viewerId)}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await act('backup.exportViewer', { twitchUserId: viewerId });
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t('backup.exportViewer')}
              </button>
              <button
                type="button"
                className="qr-btn"
                disabled={busy || mode !== 'demo' || !/^[0-9]{1,20}$/.test(viewerId)}
                onClick={async () => {
                  setBusy(true);
                  setMaskedAlias('');
                  try {
                    const result = await act<{ alias: string }>('backup.maskViewer', {
                      twitchUserId: viewerId,
                    });
                    if (result) setMaskedAlias(result.alias);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t('backup.maskViewer')}
              </button>
            </div>
          </div>
          <p className="text-[12px] text-ink-dim">{t('backup.maskHelp')}</p>
          {mode === 'demo' && maskedAlias && (
            <p className="text-[12px] text-ink-dim">
              {t('backup.maskedAlias')}: {maskedAlias}
            </p>
          )}
          {busy && <p className="mt-3 text-ink-dim">{t('backup.busy')}</p>}
          {info && (
            <div className="mt-4 grid gap-2 text-[13px] text-ink-dim">
              <p>
                {t('backup.verified')} · {info.environment.toUpperCase()} ·{' '}
                {info.bytes.toLocaleString()} B
              </p>
              <p className="break-all font-mono">SHA-256: {info.sha256}</p>
            </div>
          )}
        </Panel>
      )}
      {tab === 'audit' && <Audit />}
    </div>
  );
}
