import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import { Panel, Empty } from '../components/Panel';
import { useApi } from '../lib/useApi';
import { api } from '../lib/api';
import { useUi } from '../lib/store';
import { dateTime } from '../lib/format';
import type { AuditRow } from '../../../shared/ipc';

export function Audit() {
  const { t } = useTranslation();
  const toast = useUi((s) => s.toast);
  const { data } = useApi<AuditRow[]>('audit.list', { limit: 200 });

  const verify = async () => {
    const r = await api<{ ok: boolean; entries: number; firstBrokenId: number | null }>(
      'audit.verify',
      {},
    );
    toast(
      r.ok ? 'ok' : 'error',
      r.ok
        ? t('audit.verified', { count: r.entries })
        : t('audit.brokenAt', { id: r.firstBrokenId }),
    );
  };

  return (
    <Panel
      title={t('audit.title')}
      subtitle={t('audit.note')}
      action={
        <button type="button" className="qr-btn" onClick={verify}>
          <ShieldCheck size={16} /> {t('audit.verify')}
        </button>
      }
    >
      {!data || data.length === 0 ? (
        <Empty>{t('dashboard.empty')}</Empty>
      ) : (
        <div className="max-h-[700px] overflow-y-auto">
          <table className="qr-table">
            <thead>
              <tr>
                <th>{t('audit.col.id')}</th>
                <th>{t('audit.col.at')}</th>
                <th>{t('audit.col.action')}</th>
                <th>{t('audit.col.actor')}</th>
                <th>{t('audit.col.target')}</th>
                <th>{t('audit.col.hash')}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.id} title={r.payloadJson}>
                  <td className="qr-num text-ink-faint">{r.id}</td>
                  <td className="text-ink-dim">{dateTime(r.createdAt)}</td>
                  <td className="qr-num text-cyan">{r.action}</td>
                  <td>{r.actor}</td>
                  <td className="text-ink-dim">
                    {r.targetType ? `${r.targetType}:${r.targetId}` : '—'}
                  </td>
                  <td className="qr-num text-[11px] text-ink-faint">{r.hash.slice(0, 16)}…</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
