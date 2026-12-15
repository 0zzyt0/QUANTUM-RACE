import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, Eye, EyeOff, Info, Save, Send, ShieldCheck } from 'lucide-react';
import { StatusBadge, SuitButton } from '@quantum-race/suit-ui';
import {
  createDiscordPreviewState,
  discordBadgeKind,
  isValidDiscordWebhookUrl,
  maskDiscordWebhookUrl,
  type DiscordScenarioId,
  type DiscordState,
} from './settingsModulesModels';

const SCENARIOS: readonly DiscordScenarioId[] = ['empty', 'configured', 'sending', 'sent', 'error'];

/**
 * Discord announcements & masked webhook console (`DISC-04`, SQP-022).
 *
 * Security invariant: webhook URLs stay masked by default (`••••••••`), never
 * logged, and auto-re-mask 10 s after temporary reveal with a stream warning.
 */
export function DiscordControlPanel() {
  const { t } = useTranslation();
  const [state, setState] = useState<DiscordState>(() => createDiscordPreviewState('configured'));
  const [webhookInput, setWebhookInput] = useState('');
  const [inputErrorKey, setInputErrorKey] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [revealed, setRevealed] = useState(false);

  const revealTimerRef = useRef<number | null>(null);

  const clearRevealTimer = () => {
    if (revealTimerRef.current !== null) {
      window.clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
  };

  useEffect(() => () => clearRevealTimer(), []);

  const handleToggleReveal = () => {
    clearRevealTimer();
    if (revealed) {
      setRevealed(false);
      return;
    }
    setRevealed(true);
    revealTimerRef.current = window.setTimeout(() => {
      setRevealed(false);
    }, 10_000);
  };

  const handleSelectScenario = (id: DiscordScenarioId) => {
    clearRevealTimer();
    setRevealed(false);
    setInputErrorKey(null);
    setSavedNotice(false);
    setState(createDiscordPreviewState(id));
  };

  const handleSaveWebhook = (e: FormEvent) => {
    e.preventDefault();
    setSavedNotice(false);
    const trimmed = webhookInput.trim();
    if (!isValidDiscordWebhookUrl(trimmed)) {
      setInputErrorKey('settingsModules.discord.errors.invalidWebhook');
      return;
    }
    clearRevealTimer();
    setRevealed(false);
    setInputErrorKey(null);
    setWebhookInput('');
    setState((prev) => ({
      ...prev,
      status: 'configured',
      webhookUrl: trimmed,
      errorKey: null,
    }));
    setSavedNotice(true);
  };

  const shownWebhook = state.webhookUrl
    ? revealed
      ? state.webhookUrl
      : maskDiscordWebhookUrl(state.webhookUrl)
    : '—';

  return (
    <div className="suit-settings-mod">
      <div className="suit-earning-banner">
        <div className="suit-earning-banner-copy">
          <ShieldCheck size={16} aria-hidden />
          <span>{t('settingsModules.discord.securityHint')}</span>
        </div>
        <div className="suit-comms-badges">
          <StatusBadge status="info">{t('settingsModules.previewBadge')}</StatusBadge>
          <StatusBadge
            status={discordBadgeKind(state.status)}
            showLed
            pulse={state.status === 'sending'}
          >
            {t(`settingsModules.discord.scenarios.${state.status}`)}
          </StatusBadge>
        </div>
      </div>

      <div
        className="suit-settings-mod-scenarios"
        role="group"
        aria-label={t('settingsModules.scenarios')}
      >
        {SCENARIOS.map((id) => (
          <SuitButton
            key={id}
            active={state.status === id}
            onClick={() => handleSelectScenario(id)}
          >
            {t(`settingsModules.discord.scenarios.${id}`)}
          </SuitButton>
        ))}
      </div>

      {state.errorKey && (
        <div className="suit-inline-alert is-error" role="alert">
          <AlertTriangle size={15} aria-hidden />
          <span>{t(state.errorKey)}</span>
        </div>
      )}

      {state.status === 'sent' && state.lastReceiptId && (
        <div className="suit-inline-alert is-ok" role="status">
          <Check size={15} aria-hidden />
          <span>{t('settingsModules.discord.sentNotice', { receipt: state.lastReceiptId })}</span>
        </div>
      )}

      <div className="suit-discord-masked-box">
        <div className="suit-obs-row-head">
          <span className="suit-field-label">{t('settingsModules.discord.savedWebhookLabel')}</span>
          <div className="suit-obs-row-actions">
            <span className="suit-obs-reveal-warn">{t('obs.revealStreamWarn')}</span>
            <SuitButton onClick={handleToggleReveal} disabled={!state.webhookUrl}>
              {revealed ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
              {revealed ? t('obs.hideUrl') : t('obs.revealUrl')}
            </SuitButton>
          </div>
        </div>
        <p className="suit-obs-url suit-num" data-masked={!revealed}>
          {shownWebhook}
        </p>
      </div>

      <form className="suit-earning-form" onSubmit={handleSaveWebhook} noValidate>
        <label className="suit-field">
          <span className="suit-field-label">
            {t('settingsModules.discord.replaceWebhookLabel')}
          </span>
          <input
            type="password"
            className="suit-input suit-num suit-input-plain"
            value={webhookInput}
            onChange={(e) => {
              setWebhookInput(e.target.value);
              setInputErrorKey(null);
              setSavedNotice(false);
            }}
            placeholder={t('settingsModules.discord.webhookPlaceholder')}
            autoComplete="off"
            spellCheck={false}
          />
        </label>

        {inputErrorKey && (
          <div className="suit-inline-alert is-error" role="alert">
            <AlertTriangle size={14} aria-hidden />
            <span>{t(inputErrorKey)}</span>
          </div>
        )}

        {savedNotice && (
          <div className="suit-inline-alert is-ok" role="status">
            <Check size={14} aria-hidden />
            <span>{t('settingsModules.discord.savedPreviewNotice')}</span>
          </div>
        )}

        <div className="suit-obs-presets">
          <label className="suit-obs-check">
            <input
              type="checkbox"
              checked={state.flags.announceGiveaways}
              onChange={(e) =>
                setState((p) => ({
                  ...p,
                  flags: { ...p.flags, announceGiveaways: e.target.checked },
                }))
              }
            />
            <span>{t('settingsModules.discord.flags.giveaways')}</span>
          </label>
          <label className="suit-obs-check">
            <input
              type="checkbox"
              checked={state.flags.announceWinners}
              onChange={(e) =>
                setState((p) => ({
                  ...p,
                  flags: { ...p.flags, announceWinners: e.target.checked },
                }))
              }
            />
            <span>{t('settingsModules.discord.flags.winners')}</span>
          </label>
          <label className="suit-obs-check">
            <input
              type="checkbox"
              checked={state.flags.announceLiveStart}
              onChange={(e) =>
                setState((p) => ({
                  ...p,
                  flags: { ...p.flags, announceLiveStart: e.target.checked },
                }))
              }
            />
            <span>{t('settingsModules.discord.flags.liveStart')}</span>
          </label>
        </div>

        <div className="suit-earning-foot">
          <span className="suit-hint suit-earning-audit-note">
            <Info size={14} aria-hidden />
            {t('settingsModules.discord.noRealPostHint')}
          </span>
          <div className="suit-earning-actions">
            <SuitButton
              type="button"
              disabled={!state.webhookUrl || state.status === 'sending'}
              onClick={() => handleSelectScenario('sent')}
            >
              <Send size={14} aria-hidden />
              {t('settingsModules.discord.previewTestPost')}
            </SuitButton>
            <SuitButton type="submit" variant="primary" disabled={!webhookInput.trim()}>
              <Save size={14} aria-hidden />
              {t('settingsModules.discord.saveWebhook')}
            </SuitButton>
          </div>
        </div>
      </form>
    </div>
  );
}
