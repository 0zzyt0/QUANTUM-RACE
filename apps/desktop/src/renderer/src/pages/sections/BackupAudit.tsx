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
import { useAction } from '../../lib/useApi';
import { useUi } from '../../lib/store';

const KEYS = ['backup', 'audit'] as const;
type Key = (typeof KEYS)[number];

export function BackupAudit() {
  const { t } = useTranslation();
  const act = useAction();
  const mode = useUi((s) => s.mode);
  const [busy, setBusy] = useState(false);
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
