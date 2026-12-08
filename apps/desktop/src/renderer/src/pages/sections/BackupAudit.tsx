/**
 * QR-049: «Copias de seguridad y Auditoría». Owner decision 2026-12-08: one
 * section; the backup file keeps being the database copy, which already
 * contains the hash-chained audit log.
 */
import { useTranslation } from 'react-i18next';
import { DatabaseBackup, ScrollText } from 'lucide-react';
import { TabBar, useSectionTab, type TabDef } from '../../components/TabBar';
import { Panel } from '../../components/Panel';
import { Audit } from '../Audit';

const KEYS = ['backup', 'audit'] as const;
type Key = (typeof KEYS)[number];

export function BackupAudit() {
  const { t } = useTranslation();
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
            <li className="text-warn">{t('backupHub.manualSoon')}</li>
          </ul>
        </Panel>
      )}
      {tab === 'audit' && <Audit />}
    </div>
  );
}
