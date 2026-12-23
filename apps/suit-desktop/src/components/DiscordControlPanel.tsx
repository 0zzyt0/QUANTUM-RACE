import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Check,
  Eye,
  EyeOff,
  Info,
  Lock,
  Save,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { StatusBadge, SuitButton } from '@quantum-race/suit-ui';
import {
  discordIpc,
  type AppStatus,
  type DiscordDeliveryOutcome,
  type DiscordFlags,
  type DiscordStatus,
} from '../ipc';
import { isValidDiscordWebhookUrl } from './settingsModulesModels';

interface Props {
  appStatus: AppStatus | null;
}

/**
 * Real Discord webhook & announcement console (`DISC-04`, SQP-060).
 *
 * Security invariants (ADR-0023, PR #108 & SQP-060):
 * - Stored webhooks live strictly in the OS credential vault per profile
 *   generation and reach the UI masked only (`••••••••`), never revealed.
 * - Temporary Reveal (10 s auto-re-mask + stream warning) applies ONLY to
 *   the operator's unsaved replacement input before saving.
 * - DEMO profile blocks real HTTP delivery with an explicit notice;
 *   PRODUCTION sends real webhook announcements only when configured and
 *   enabled by the corresponding persistent flag.
 */
export function DiscordControlPanel({ appStatus }: Props) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<DiscordStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [webhookInput, setWebhookInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastOutcome, setLastOutcome] = useState<DiscordDeliveryOutcome | null>(null);
  const [revealInput, setRevealInput] = useState(false);

  const revealTimerRef = useRef<number | null>(null);

  const clearRevealTimer = () => {
    if (revealTimerRef.current !== null) {
      window.clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
  };

  useEffect(() => () => clearRevealTimer(), []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await discordIpc.getStatus();
      setStatus(next);
      setLastOutcome(next.lastDelivery);
      setActionError(next.lastError);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : t('settingsModules.discord.errors.loadFailed');
      setActionError(message);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void refresh();
  }, [refresh, appStatus?.environment]);

  const handleToggleRevealInput = () => {
    clearRevealTimer();
    if (revealInput) {
      setRevealInput(false);
      return;
    }
    setRevealInput(true);
    revealTimerRef.current = window.setTimeout(() => {
      setRevealInput(false);
    }, 10_000);
  };

  const handleSaveWebhook = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setActionError(null);
    const trimmed = webhookInput.trim();
    if (!isValidDiscordWebhookUrl(trimmed)) {
      setInputError(t('settingsModules.discord.errors.invalidWebhook'));
      return;
    }
    setBusy(true);
    try {
      const next = await discordIpc.saveWebhook(trimmed);
      clearRevealTimer();
      setRevealInput(false);
      setInputError(null);
      setWebhookInput('');
      setStatus(next);
      setLastOutcome(next.lastDelivery);
      setActionError(next.lastError);
      setNotice(t('settingsModules.discord.savedNotice'));
    } catch (err) {
      const message =
        err instanceof Error ? err.message : t('settingsModules.discord.errors.saveFailed');
      setActionError(message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteWebhook = async () => {
    setNotice(null);
    setActionError(null);
    setBusy(true);
    try {
      const next = await discordIpc.deleteWebhook();
      setStatus(next);
      setLastOutcome(null);
      setNotice(t('settingsModules.discord.deletedNotice'));
    } catch (err) {
      const message =
        err instanceof Error ? err.message : t('settingsModules.discord.errors.deleteFailed');
      setActionError(message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleFlag = async (key: keyof DiscordFlags, checked: boolean) => {
    if (!status) return;
    setNotice(null);
    setActionError(null);
    setBusy(true);
    try {
      const next = await discordIpc.setFlags({ ...status.flags, [key]: checked });
      setStatus(next);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : t('settingsModules.discord.errors.flagsFailed');
      setActionError(message);
    } finally {
      setBusy(false);
    }
  };

  const handleSendTest = async () => {
    setNotice(null);
    setActionError(null);
    setSending(true);
    try {
      const outcome = await discordIpc.sendTest();
      setLastOutcome(outcome);
      const next = await discordIpc.getStatus();
      setStatus(next);
      setActionError(next.lastError);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : t('settingsModules.discord.errors.sendFailed');
      setActionError(message);
      try {
        const next = await discordIpc.getStatus();
        setStatus(next);
      } catch {
        /* keep primary redacted error */
      }
    } finally {
      setSending(false);
    }
  };

  const env = status?.environment ?? appStatus?.environment ?? 'demo';
  const isDemo = env === 'demo';
  const configured = status?.configured ?? false;
  const vaultSupported = status?.vaultSupported ?? true;
  const maskedSavedWebhook = status?.maskedWebhook ?? '—';

  const statusBadgeKind = sending
    ? 'standby'
    : actionError
      ? 'error'
      : configured
        ? 'online'
        : 'offline';
  const statusBadgeLabel = sending
    ? t('settingsModules.discord.scenarios.sending')
    : actionError
      ? t('settingsModules.discord.scenarios.error')
      : configured
        ? t('settingsModules.discord.scenarios.configured')
        : t('settingsModules.discord.scenarios.empty');

  return (
    <div className="suit-settings-mod">
      <div className="suit-earning-banner">
        <div className="suit-earning-banner-copy">
          <ShieldCheck size={16} aria-hidden />
          <span>{t('settingsModules.discord.securityHint')}</span>
        </div>
        <div className="suit-comms-badges">
          <StatusBadge status={env} showLed>
            {t(`app.${env}`)}
          </StatusBadge>
          <StatusBadge status={statusBadgeKind} showLed pulse={sending}>
            {statusBadgeLabel}
          </StatusBadge>
        </div>
      </div>

      <div
        className={`suit-inline-alert ${isDemo ? 'is-warn' : 'is-ok'}`}
        role="status"
        data-discord-env={env}
      >
        <Info size={15} aria-hidden />
        <span>
          {isDemo
            ? t('settingsModules.discord.demoBlockedBanner')
            : t('settingsModules.discord.productionReadyBanner')}
        </span>
      </div>

      {!loading && !vaultSupported && (
        <div className="suit-inline-alert is-error" role="alert">
          <AlertTriangle size={15} aria-hidden />
          <span>{t('settingsModules.discord.errors.vaultUnsupported')}</span>
        </div>
      )}

      {actionError && (
        <div className="suit-inline-alert is-error" role="alert">
          <AlertTriangle size={15} aria-hidden />
          <span>{actionError}</span>
        </div>
      )}

      {notice && (
        <div className="suit-inline-alert is-ok" role="status">
          <Check size={15} aria-hidden />
          <span>{notice}</span>
        </div>
      )}

      {lastOutcome && (
        <div
          className={`suit-inline-alert ${lastOutcome.delivered ? 'is-ok' : 'is-warn'}`}
          role="status"
        >
          {lastOutcome.delivered ? <Check size={15} aria-hidden /> : <Info size={15} aria-hidden />}
          <span>
            {lastOutcome.simulated
              ? t('settingsModules.discord.demoSimulatedOutcome')
              : lastOutcome.delivered
                ? t('settingsModules.discord.liveDeliveredOutcome', {
                    code: lastOutcome.statusCode ?? 204,
                  })
                : lastOutcome.message}
          </span>
        </div>
      )}

      <div className="suit-discord-masked-box">
        <div className="suit-obs-row-head">
          <span className="suit-field-label">{t('settingsModules.discord.savedWebhookLabel')}</span>
          <div className="suit-obs-row-actions">
            <span className="suit-hint suit-earning-audit-note">
              <Lock size={13} aria-hidden />
              {t('settingsModules.discord.vaultMaskedOnly')}
            </span>
            {configured && (
              <SuitButton
                type="button"
                disabled={busy || sending || !vaultSupported}
                onClick={() => void handleDeleteWebhook()}
              >
                <Trash2 size={14} aria-hidden />
                {t('settingsModules.discord.deleteWebhook')}
              </SuitButton>
            )}
          </div>
        </div>
        <p className="suit-obs-url suit-num" data-masked="true">
          {loading ? '…' : maskedSavedWebhook}
        </p>
      </div>

      <form className="suit-earning-form" onSubmit={(e) => void handleSaveWebhook(e)} noValidate>
        <div className="suit-field">
          <div className="suit-obs-row-head">
            <label htmlFor="suit-discord-webhook-input" className="suit-field-label">
              {t('settingsModules.discord.replaceWebhookLabel')}
            </label>
            <div className="suit-obs-row-actions">
              <span className="suit-obs-reveal-warn">{t('obs.revealStreamWarn')}</span>
              <SuitButton type="button" onClick={handleToggleRevealInput} disabled={!webhookInput}>
                {revealInput ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
                {revealInput ? t('obs.hideUrl') : t('obs.revealUrl')}
              </SuitButton>
            </div>
          </div>
          <input
            id="suit-discord-webhook-input"
            type={revealInput ? 'text' : 'password'}
            className="suit-input suit-num suit-input-plain"
            value={webhookInput}
            disabled={busy || !vaultSupported}
            onChange={(e) => {
              const next = e.target.value;
              setWebhookInput(next);
              if (!next) {
                clearRevealTimer();
                setRevealInput(false);
              }
              setInputError(null);
              setNotice(null);
            }}
            placeholder={t('settingsModules.discord.webhookPlaceholder')}
            autoComplete="off"
            spellCheck={false}
          />
        </div>

        {inputError && (
          <div className="suit-inline-alert is-error" role="alert">
            <AlertTriangle size={14} aria-hidden />
            <span>{inputError}</span>
          </div>
        )}

        <div className="suit-obs-presets">
          <label className="suit-obs-check">
            <input
              type="checkbox"
              disabled={busy || !status}
              checked={status?.flags.giveawayCreated ?? false}
              onChange={(e) => void handleToggleFlag('giveawayCreated', e.target.checked)}
            />
            <span>{t('settingsModules.discord.flags.giveaways')}</span>
          </label>
          <label className="suit-obs-check">
            <input
              type="checkbox"
              disabled={busy || !status}
              checked={status?.flags.giveawayWinner ?? false}
              onChange={(e) => void handleToggleFlag('giveawayWinner', e.target.checked)}
            />
            <span>{t('settingsModules.discord.flags.winners')}</span>
          </label>
          <label className="suit-obs-check">
            <input
              type="checkbox"
              disabled={busy || !status}
              checked={status?.flags.streamLive ?? false}
              onChange={(e) => void handleToggleFlag('streamLive', e.target.checked)}
            />
            <span>{t('settingsModules.discord.flags.liveStart')}</span>
          </label>
        </div>

        <div className="suit-earning-foot">
          <span className="suit-hint suit-earning-audit-note">
            <Info size={14} aria-hidden />
            {isDemo
              ? t('settingsModules.discord.demoFootHint')
              : t('settingsModules.discord.productionFootHint')}
          </span>
          <div className="suit-earning-actions">
            <SuitButton
              type="button"
              disabled={!configured || busy || sending}
              onClick={() => void handleSendTest()}
            >
              <Send size={14} aria-hidden />
              {isDemo
                ? t('settingsModules.discord.testPostDemo')
                : t('settingsModules.discord.testPostLive')}
            </SuitButton>
            <SuitButton
              type="submit"
              variant="primary"
              disabled={busy || !vaultSupported || !webhookInput.trim()}
            >
              <Save size={14} aria-hidden />
              {t('settingsModules.discord.saveWebhook')}
            </SuitButton>
          </div>
        </div>
      </form>
    </div>
  );
}
