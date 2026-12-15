import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, Coins, Info, RefreshCw, RotateCcw, Save } from 'lucide-react';
import { StatusBadge, SuitButton } from '@quantum-race/suit-ui';
import {
  economyIpc,
  isIpcError,
  type AppStatus,
  type EarningSettingsState,
  type IpcError,
} from '../ipc';
import {
  EARNING_FIELD_BOUNDS,
  EARNING_FIELD_ORDER,
  isEarningDraftDirty,
  mapEarningSettingsError,
  settingsToDraft,
  validateEarningDraft,
  type EarningDraft,
  type EarningField,
} from './earningHelpers';

interface Props {
  appStatus: AppStatus | null;
}

const EMPTY_DRAFT: EarningDraft = {
  qcPerMinute: '',
  intervalMinutes: '',
  qcPerBit: '',
  qcPerGiftSub: '',
  qcPerTicket: '',
};

/**
 * Authoritative QC earning & Ticket redemption settings console wired to
 * Claude's `economyIpc` (`SQP-008`). Every save creates a versioned, audited
 * reward-rules snapshot in SQLite; this component never computes payouts.
 */
export function EarningSettingsPanel({ appStatus }: Props) {
  const { t, i18n } = useTranslation();
  const numberLocale = i18n.language === 'en' ? 'en-US' : 'es-ES';

  const [state, setState] = useState<EarningSettingsState | null>(null);
  const [draft, setDraft] = useState<EarningDraft>(EMPTY_DRAFT);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<IpcError | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<EarningField | null>(null);
  const [savedVersion, setSavedVersion] = useState<number | null>(null);

  const mountedRef = useRef(true);
  const dbReady = appStatus?.database === 'ready';

  const formatBound = useCallback(
    (n: number) => new Intl.NumberFormat(numberLocale).format(n),
    [numberLocale],
  );

  const loadSettings = useCallback(() => {
    setLoading(true);
    return economyIpc
      .getEarningSettings()
      .then((res) => {
        if (!mountedRef.current) return;
        setState(res);
        setDraft(settingsToDraft(res.settings));
        setLoadError(null);
        setFormError(null);
        setErrorField(null);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setLoadError(
          isIpcError(err) ? err : { code: 'IPC_ERROR', message: t('earning.errors.generic') },
        );
      })
      .finally(() => {
        if (mountedRef.current) setLoading(false);
      });
  }, [t]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!dbReady) return;
    void loadSettings();
  }, [dbReady, loadSettings]);

  const dirty = isEarningDraftDirty(draft, state?.settings ?? null);

  const handleFieldChange = (field: EarningField, value: string) => {
    setDraft((prev) => ({ ...prev, [field]: value }));
    setFormError(null);
    setErrorField((cur) => (cur === field ? null : cur));
    setSavedVersion(null);
  };

  const handleReset = () => {
    if (!state) return;
    setDraft(settingsToDraft(state.settings));
    setFormError(null);
    setErrorField(null);
    setSavedVersion(null);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (saving || !state || !dbReady) return;

    const check = validateEarningDraft(draft, state.settings);
    if (!check.ok) {
      const key =
        check.reason === 'notInteger' ? 'earning.errors.notInteger' : 'earning.errors.outOfRange';
      setErrorField(check.field);
      setFormError(
        t(key, {
          field: t(`earning.fields.${check.field}.label`),
          min: formatBound(check.min),
          max: formatBound(check.max),
        }),
      );
      return;
    }

    setSaving(true);
    setFormError(null);
    setErrorField(null);
    setSavedVersion(null);

    economyIpc
      .setEarningSettings(check.settings)
      .then((res) => {
        if (!mountedRef.current) return;
        setState(res);
        setDraft(settingsToDraft(res.settings));
        setLoadError(null);
        setSavedVersion(res.version);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        if (isIpcError(err)) {
          const mapped = mapEarningSettingsError(err);
          setErrorField(mapped.field ?? null);
          setFormError(
            t(mapped.key, {
              field: mapped.field ? t(`earning.fields.${mapped.field}.label`) : '',
              min: mapped.min !== undefined ? formatBound(mapped.min) : '',
              max: mapped.max !== undefined ? formatBound(mapped.max) : '',
            }),
          );
        } else {
          setFormError(t('earning.errors.generic'));
        }
      })
      .finally(() => {
        if (mountedRef.current) setSaving(false);
      });
  };

  return (
    <div className="suit-earning">
      <div className="suit-earning-banner">
        <div className="suit-earning-banner-copy">
          <Info size={16} aria-hidden />
          <span>{t('earning.liveOnlyNote')}</span>
        </div>
        <div className="suit-earning-banner-meta">
          <StatusBadge status={state ? 'info' : 'standby'}>
            {state ? t('earning.rulesVersion', { version: state.version }) : t('earning.loading')}
          </StatusBadge>
          <SuitButton onClick={() => void loadSettings()} disabled={loading || !dbReady}>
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

      {loadError && (
        <div className="suit-inline-alert is-error" role="alert">
          <AlertTriangle size={15} aria-hidden />
          <span>
            {t(mapEarningSettingsError(loadError).key)} ({loadError.code})
          </span>
        </div>
      )}

      <form className="suit-earning-form" onSubmit={handleSubmit} noValidate>
        <div className="suit-earning-grid">
          {EARNING_FIELD_ORDER.map((field) => {
            const bounds = EARNING_FIELD_BOUNDS[field];
            const hasErr = errorField === field;
            const inputId = `suit-earning-${field}`;
            return (
              <label key={field} htmlFor={inputId} className="suit-earning-field">
                <div className="suit-earning-field-head">
                  <span className="suit-field-label">{t(`earning.fields.${field}.label`)}</span>
                  <span className="suit-earning-range suit-num">
                    {formatBound(bounds.min)}–{formatBound(bounds.max)}
                  </span>
                </div>
                <div className="suit-earning-input-row">
                  <input
                    id={inputId}
                    type="text"
                    inputMode="numeric"
                    className={`suit-input suit-num${hasErr ? ' is-invalid' : ''}`}
                    value={draft[field]}
                    onChange={(e) => handleFieldChange(field, e.target.value)}
                    disabled={!state || saving || !dbReady}
                    aria-invalid={hasErr}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="suit-earning-unit suit-num">
                    {t(`earning.fields.${field}.unit`)}
                  </span>
                </div>
                <span className="suit-hint">{t(`earning.fields.${field}.hint`)}</span>
              </label>
            );
          })}
        </div>

        {formError && (
          <div className="suit-inline-alert is-error" role="alert">
            <AlertTriangle size={15} aria-hidden />
            <span>{formError}</span>
          </div>
        )}

        {savedVersion !== null && (
          <div className="suit-inline-alert is-ok" role="status">
            <Check size={15} aria-hidden />
            <span>{t('earning.savedNotice', { version: savedVersion })}</span>
          </div>
        )}

        <div className="suit-earning-foot">
          <span className="suit-hint suit-earning-audit-note">
            <Coins size={14} aria-hidden />
            {t('earning.auditHint')}
          </span>
          <div className="suit-earning-actions">
            <SuitButton type="button" onClick={handleReset} disabled={!dirty || saving || !state}>
              <RotateCcw size={14} aria-hidden />
              {t('earning.reset')}
            </SuitButton>
            <SuitButton
              type="submit"
              variant="primary"
              disabled={!dirty || saving || !state || !dbReady}
            >
              <Save size={14} aria-hidden />
              {saving ? t('earning.saving') : t('earning.save')}
            </SuitButton>
          </div>
        </div>
      </form>
    </div>
  );
}
