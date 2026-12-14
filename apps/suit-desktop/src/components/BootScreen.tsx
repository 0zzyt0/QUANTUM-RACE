import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AppStatus } from '../ipc';

const STEPS = ['core', 'data', 'link'] as const;

interface Props {
  status: AppStatus | null;
  onRetry: () => void;
}

/** On-board computer boot sequence with a light "Loading…" animation. */
export function BootScreen({ status, onRetry }: Props) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(1);
  useEffect(() => {
    const id = setInterval(() => setShown((n) => Math.min(n + 1, STEPS.length)), 420);
    return () => clearInterval(id);
  }, []);
  const failed = status?.database === 'error';
  const ready = status?.database === 'ready';
  // A database failure stops the sequence at the data step.
  const visible = failed ? 2 : shown;

  return (
    <div className="suit-boot" role="status" aria-live="polite">
      <img src="/quantum-play.png" alt="" className="suit-boot-emblem" />
      <h1 className="qr-title suit-boot-title">{t('app.title')}</h1>
      <ul className="suit-boot-log qr-num">
        {STEPS.slice(0, visible).map((s, i) => {
          const fail = failed && s === 'data';
          const done = !fail && (i < visible - 1 || ready);
          return (
            <li key={s}>
              <span className={fail ? 'crit' : done ? 'ok' : 'run'}>
                {fail ? '[FAIL]' : done ? '[ OK ]' : '[ .. ]'}
              </span>{' '}
              {t(`boot.${s}`)}
              {!done && !fail && <span className="suit-ellipsis" aria-hidden />}
            </li>
          );
        })}
      </ul>
      {failed ? (
        <div className="suit-boot-error">
          <p className="qr-title">{t('boot.failed')}</p>
          <p>{t('boot.dataError')}</p>
          <p className="qr-num">
            {status.databaseError?.code}: {status.databaseError?.message}
          </p>
          <button type="button" className="suit-btn" onClick={onRetry}>
            {t('error.retry')}
          </button>
        </div>
      ) : (
        <div className="suit-boot-bar" aria-hidden>
          <span />
        </div>
      )}
    </div>
  );
}
