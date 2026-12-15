import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw, ShieldAlert } from 'lucide-react';
import { StatusBadge, SuitButton, computeBootProgress } from '@quantum-race/suit-ui';
import type { AppStatus, IpcError } from '../ipc';

const STEPS = ['core', 'data', 'link'] as const;

interface Props {
  status: AppStatus | null;
  onRetry: () => void;
  retrying?: boolean;
  retryError?: IpcError | null;
}

/**
 * On-board computer POST & boot sequence.
 * Preserves app_get_status polling contract and fail-closed database error state.
 */
export function BootScreen({ status, onRetry, retrying = false, retryError = null }: Props) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(1);

  useEffect(() => {
    const id = setInterval(() => setShown((n) => Math.min(n + 1, STEPS.length)), 420);
    return () => clearInterval(id);
  }, []);

  const failed = status?.database === 'error';
  const ready = status?.database === 'ready';
  // A database failure halts the POST sequence at the data integrity check.
  const visible = failed ? 2 : shown;
  const progress = computeBootProgress(visible, STEPS.length, status?.database ?? null);

  return (
    <div className={`suit-boot${failed ? ' is-failed' : ''}`} role="status" aria-live="polite">
      <div className="suit-backdrop" aria-hidden />
      <div className="suit-boot-frame">
        <div className="suit-boot-emblem-wrap">
          <div className="suit-boot-ring suit-boot-ring-outer" aria-hidden />
          <div className="suit-boot-ring suit-boot-ring-inner" aria-hidden />
          <img src="/quantum-play.png" alt="" className="suit-boot-emblem" />
        </div>

        <div className="suit-boot-heading">
          <p className="suit-num suit-boot-eyebrow">{t('boot.systemTag')}</p>
          <h1 className="suit-title suit-boot-title">{t('app.title')}</h1>
          {status && (
            <StatusBadge status={status.environment} showLed pulse={!failed}>
              {t(`app.${status.environment}`)}
            </StatusBadge>
          )}
        </div>

        <ul className="suit-boot-log suit-num">
          {STEPS.slice(0, visible).map((s, i) => {
            const fail = failed && s === 'data';
            const done = !fail && (s === 'core' ? i < visible - 1 || ready : ready);
            return (
              <li key={s} className={fail ? 'is-fail' : done ? 'is-done' : 'is-run'}>
                <span className={fail ? 'crit' : done ? 'ok' : 'run'}>
                  {fail ? '[FAIL]' : done ? '[ OK ]' : '[ .. ]'}
                </span>{' '}
                <span className="suit-boot-step-text">
                  {t(`boot.${s}`)}
                  {!done && !fail && <span className="suit-ellipsis" aria-hidden />}
                </span>
              </li>
            );
          })}
        </ul>

        {failed ? (
          <div className="suit-boot-error">
            <div className="suit-boot-error-head">
              <ShieldAlert size={18} aria-hidden />
              <p className="suit-title">{t('boot.failed')}</p>
            </div>
            <p className="suit-boot-error-desc">{t('boot.dataError')}</p>
            <p className="suit-num suit-boot-error-code">
              {status.databaseError?.code}: {status.databaseError?.message}
            </p>
            {retryError && (
              <p className="suit-num suit-boot-error-code" role="alert">
                {retryError.code}: {retryError.message}
              </p>
            )}
            <SuitButton variant="danger" onClick={onRetry} disabled={retrying}>
              <RotateCcw size={15} aria-hidden />
              {retrying ? t('boot.retrying') : t('error.retry')}
            </SuitButton>
          </div>
        ) : (
          <div className="suit-boot-progress-wrap">
            <div className="suit-boot-progress-meta suit-num">
              <span>{ready ? t('boot.ready') : t('boot.loading')}</span>
              <span>{progress}%</span>
            </div>
            <div className="suit-boot-bar" aria-hidden>
              <span className="suit-boot-bar-fill" style={{ width: `${progress}%` }} />
              <span className="suit-boot-bar-sheen" />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
