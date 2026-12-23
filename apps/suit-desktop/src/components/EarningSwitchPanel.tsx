import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Pause, Play, RefreshCw } from 'lucide-react';
import { StatusBadge, SuitButton, SuitModal } from '@quantum-race/suit-ui';
import {
  economyIpc,
  isIpcError,
  type AppStatus,
  type EarningControls,
  type EarningSwitch,
} from '../ipc';
import { EARNING_SWITCHES, earningSwitchErrorKey } from './earningSwitchModels';

interface Props {
  appStatus: AppStatus | null;
}

interface Pending {
  kind: EarningSwitch;
  enabled: boolean;
}

/**
 * The QC and Tickets earning switches (SQP-061), read from and written to
 * SQLite through `economyIpc`. Every change asks for confirmation and is
 * audited by the backend; this component keeps no state of its own.
 */
export function EarningSwitchPanel({ appStatus }: Props) {
  const { t } = useTranslation();
  const dbReady = appStatus?.database === 'ready';
  const production = appStatus?.environment === 'production';

  const [controls, setControls] = useState<EarningControls | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const mountedRef = useRef(true);

  const load = useCallback(() => {
    setLoading(true);
    return economyIpc
      .getEarningControls()
      .then((res) => {
        if (!mountedRef.current) return;
        setControls(res);
        setErrorKey(null);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setErrorKey(earningSwitchErrorKey(isIpcError(err) ? err.code : undefined, 'load'));
      })
      .finally(() => {
        if (mountedRef.current) setLoading(false);
      });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    if (dbReady) void load();
    return () => {
      mountedRef.current = false;
    };
  }, [dbReady, load]);

  const confirm = () => {
    if (!pending) return;
    setSaving(true);
    economyIpc
      .setEarningControl(pending.kind, pending.enabled)
      .then((res) => {
        if (!mountedRef.current) return;
        setControls(res);
        setErrorKey(null);
        setPending(null);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setErrorKey(earningSwitchErrorKey(isIpcError(err) ? err.code : undefined, 'save'));
        setPending(null);
      })
      .finally(() => {
        if (mountedRef.current) setSaving(false);
      });
  };

  const allPaused = controls !== null && !controls.qc && !controls.tickets;

  return (
    <div className="suit-earning suit-earning-switches">
      <div className="suit-earning-banner">
        <div className="suit-earning-banner-copy">
          <span>{t('earningSwitch.help')}</span>
        </div>
        <div className="suit-earning-banner-meta">
          <SuitButton onClick={() => void load()} disabled={loading || !dbReady}>
            <RefreshCw size={14} aria-hidden />
            {t('earning.refresh')}
          </SuitButton>
        </div>
      </div>

      {!dbReady && (
        <div className="suit-inline-alert is-warn" role="status">
          <AlertTriangle size={15} aria-hidden />
          <span>{t('earning.errors.databaseNotReady')}</span>
        </div>
      )}

      {allPaused && production && (
        <div className="suit-inline-alert is-warn" role="status">
          <AlertTriangle size={15} aria-hidden />
          <span>{t('earningSwitch.allPaused')}</span>
        </div>
      )}

      {errorKey && (
        <div className="suit-inline-alert is-error" role="alert">
          <AlertTriangle size={15} aria-hidden />
          <span>{t(errorKey)}</span>
        </div>
      )}

      <div className="suit-earning-grid">
        {EARNING_SWITCHES.map((kind) => {
          const on = controls?.[kind];
          return (
            <div key={kind} className="suit-earning-field">
              <div className="suit-earning-field-head">
                <span className="suit-field-label">{t(`earningSwitch.kinds.${kind}`)}</span>
                <StatusBadge status={on === undefined ? 'standby' : on ? 'online' : 'warning'}>
                  {on === undefined
                    ? t('earning.loading')
                    : on
                      ? t('earningSwitch.on')
                      : t('earningSwitch.off')}
                </StatusBadge>
              </div>
              <span className="suit-hint">{t(`earningSwitch.hints.${kind}`)}</span>
              <SuitButton
                variant={on ? 'danger' : 'primary'}
                disabled={on === undefined || saving || !dbReady}
                onClick={() => setPending({ kind, enabled: !on })}
              >
                {on ? <Pause size={14} aria-hidden /> : <Play size={14} aria-hidden />}
                {on ? t('earningSwitch.pause') : t('earningSwitch.resume')}
              </SuitButton>
            </div>
          );
        })}
      </div>

      <SuitModal
        open={pending !== null}
        title={t('earningSwitch.confirmTitle')}
        code="AUDIT"
        tone={pending?.enabled ? 'emerald' : 'crimson'}
        onClose={() => !saving && setPending(null)}
      >
        {pending && (
          <>
            <p className="suit-panel-desc">
              {t('earningSwitch.confirm', {
                kind: t(`earningSwitch.kinds.${pending.kind}`),
                state: pending.enabled ? t('earningSwitch.on') : t('earningSwitch.off'),
              })}
            </p>
            <div className="suit-modal-footer">
              <SuitButton onClick={() => setPending(null)} disabled={saving}>
                {t('viewers.cancel')}
              </SuitButton>
              <SuitButton
                variant={pending.enabled ? 'primary' : 'danger'}
                disabled={saving}
                onClick={confirm}
              >
                {saving
                  ? t('earning.saving')
                  : pending.enabled
                    ? t('earningSwitch.resume')
                    : t('earningSwitch.pause')}
              </SuitButton>
            </div>
          </>
        )}
      </SuitModal>
    </div>
  );
}
