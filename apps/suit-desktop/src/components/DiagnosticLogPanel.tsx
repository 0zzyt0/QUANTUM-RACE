import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, FileDown, RefreshCw, ShieldCheck } from 'lucide-react';
import { StatusBadge, SuitButton } from '@quantum-race/suit-ui';
import { diagIpc, isIpcError, type DiagExport, type DiagStatus } from '../ipc';

function formatMb(bytes: number): string {
  const tenths = Math.round(bytes / (1024 * 102.4));
  return `${(tenths / 10).toLocaleString()} MB`;
}

/**
 * Diagnostic log (SQP-072): what SUIT recorded, and a native-dialog export
 * the streamer attaches when reporting a fault. Secrets are redacted and
 * Twitch user ids pseudonymized on the Rust side before anything is written.
 */
export function DiagnosticLogPanel() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<DiagStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [exported, setExported] = useState<DiagExport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await diagIpc.status());
    } catch (err) {
      setError(isIpcError(err) ? err.message : t('diagLog.errors.statusFailed'));
    }
  }, [t]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onExport = async () => {
    setBusy(true);
    setError(null);
    setExported(null);
    try {
      const result = await diagIpc.exportLog();
      if (result) setExported(result);
      await refresh();
    } catch (err) {
      setError(isIpcError(err) ? err.message : t('diagLog.errors.exportFailed'));
    } finally {
      setBusy(false);
    }
  };

  const active = status?.active ?? false;

  return (
    <div className="suit-settings-mod">
      <div className="suit-earning-banner">
        <div className="suit-earning-banner-copy">
          <ShieldCheck size={16} aria-hidden />
          <span>{t('diagLog.hint')}</span>
        </div>
        <div className="suit-comms-badges">
          <StatusBadge status={active ? 'online' : 'offline'} showLed>
            {active ? t('diagLog.active') : t('diagLog.inactive')}
          </StatusBadge>
        </div>
      </div>

      {status && active && (
        <dl className="suit-dl">
          <dt>{t('diagLog.size')}</dt>
          <dd className="suit-num">
            {t('diagLog.sizeValue', {
              used: formatMb(status.totalBytes),
              max: formatMb(status.maxBytes),
              files: status.files,
            })}
          </dd>
          <dt>{t('diagLog.lines')}</dt>
          <dd className="suit-num">{status.linesWritten.toLocaleString()}</dd>
          {status.linesDropped > 0 && (
            <>
              <dt>{t('diagLog.dropped')}</dt>
              <dd className="suit-num">{status.linesDropped.toLocaleString()}</dd>
            </>
          )}
        </dl>
      )}

      {error && (
        <div className="suit-inline-alert is-error" role="alert">
          <AlertTriangle size={15} aria-hidden />
          <span>{error}</span>
        </div>
      )}

      {exported && (
        <div className="suit-inline-alert is-ok" role="status">
          <Check size={15} aria-hidden />
          <span>
            {t('diagLog.exportedOk', {
              file: exported.fileName,
              size: formatMb(exported.sizeBytes),
            })}
          </span>
        </div>
      )}

      <div className="suit-earning-actions">
        <SuitButton variant="primary" disabled={busy || !active} onClick={() => void onExport()}>
          <FileDown size={14} aria-hidden />
          {t('diagLog.export')}
        </SuitButton>
        <SuitButton disabled={busy} onClick={() => void refresh()}>
          <RefreshCw size={14} aria-hidden />
          {t('diagLog.refresh')}
        </SuitButton>
      </div>
    </div>
  );
}
