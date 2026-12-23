import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Bot,
  Check,
  Copy,
  ExternalLink,
  Link2,
  MessageSquare,
  Play,
  Radio,
  RefreshCw,
  Repeat2,
  Save,
  ShieldCheck,
  Square,
  Unlink,
  X,
} from 'lucide-react';
import { StatusBadge, SuitButton, SuitModal } from '@quantum-race/suit-ui';
import {
  isIpcError,
  twitchIpc,
  type AppStatus,
  type TwitchRole,
  type TwitchRoleStatus,
} from '../ipc';
import {
  chatBadgeKind,
  formatCountdown,
  formatFailedTopics,
  formatWatcherErrorCode,
  getMismatchLogins,
  isBotMismatch,
  isBroadcasterMismatch,
  isSafeTwitchActivationUrl,
  mapTwitchErrorKey,
  normalizeBotLogin,
  normalizeClientId,
  roleBadgeKind,
  streamStatusBadge,
  validateBotLogin,
  validateTwitchConfig,
} from './twitchHelpers';
import { twitchPairingController, type TwitchPairingController } from './twitchPairingController';

interface Props {
  appStatus: AppStatus | null;
  controller?: TwitchPairingController;
}

const ROLES: readonly TwitchRole[] = ['broadcaster', 'bot'];

/**
 * Authoritative Twitch configuration, Device Code Flow pairing and live chat
 * control console wired to Claude's `twitchIpc` (`SQP-004c` / `SQP-006c`).
 *
 * Pairing timers and short activation data live in the app-level
 * `twitchPairingController`, independent of translation changes and route
 * unmounts. No tokens, refresh tokens or device codes ever reach this view.
 */
export function TwitchControlPanel({ appStatus, controller = twitchPairingController }: Props) {
  const { t } = useTranslation();
  const snap = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const { status, loadError, activations, roleBusy, roleErrorKey } = snap;

  const [clientIdInput, setClientIdInput] = useState(() => status?.clientId ?? '');
  const [botLoginInput, setBotLoginInput] = useState(() => status?.botLogin ?? '');
  const [dirty, setDirty] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configSavedNotice, setConfigSavedNotice] = useState(false);
  const [configFormErrorKey, setConfigFormErrorKey] = useState<string | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [disconnectRole, setDisconnectRole] = useState<TwitchRole | null>(null);
  const [switchModalOpen, setSwitchModalOpen] = useState(false);
  const [switchBotLoginInput, setSwitchBotLoginInput] = useState('');
  const [switchBotErrorKey, setSwitchBotErrorKey] = useState<string | null>(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatActionErrorKey, setChatActionErrorKey] = useState<string | null>(null);

  const mountedRef = useRef(true);

  // Initial mount fetch only. Cleanup never stops app-level pairing polls so
  // switching languages (ES <-> EN) or tabs (Settings -> Home -> Settings)
  // preserves pending activations and server-timed poll schedules.
  useEffect(() => {
    mountedRef.current = true;
    void controller.refreshStatus();
    return () => {
      mountedRef.current = false;
    };
  }, [controller]);

  // Sync form inputs from authoritative config when the operator is not editing.
  useEffect(() => {
    if (!status || dirty) return;
    setClientIdInput(status.clientId ?? '');
    setBotLoginInput(status.botLogin ?? '');
  }, [status, dirty]);

  // Keep telemetry fresh (faster while credentials are being verified or chat is connecting).
  const fastPoll =
    status !== null &&
    (status.broadcaster.state === 'checking' ||
      status.bot.state === 'checking' ||
      status.chat.state === 'connecting');

  useEffect(() => {
    const id = window.setInterval(() => void controller.refreshStatus(), fastPoll ? 2500 : 8000);
    return () => window.clearInterval(id);
  }, [controller, fastPoll]);

  // Countdown tick only while at least one Device Code activation is visible.
  const hasActivation = activations.broadcaster !== null || activations.bot !== null;
  useEffect(() => {
    if (!hasActivation) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasActivation]);

  const handleSaveConfig = (e: FormEvent) => {
    e.preventDefault();
    if (savingConfig || roleBusy.bot || roleBusy.broadcaster) return;
    setConfigSavedNotice(false);

    const currentChannel = status?.channel ?? '0zzyt0';
    const check = validateTwitchConfig(clientIdInput, botLoginInput, currentChannel);
    if (!check.ok) {
      const key =
        check.reason === 'invalidClientId'
          ? 'twitch.errors.invalidClientId'
          : check.reason === 'botMatchesChannel'
            ? 'twitch.errors.botMatchesChannel'
            : 'twitch.errors.invalidBotLogin';
      setConfigFormErrorKey(key);
      return;
    }

    setSavingConfig(true);
    setConfigFormErrorKey(null);
    void controller
      .configure(check.clientId, check.botLogin)
      .then((outcome) => {
        if (!mountedRef.current) return;
        if (outcome.ok) {
          setChatActionErrorKey(null);
          setClientIdInput(outcome.data.clientId ?? check.clientId);
          setBotLoginInput(outcome.data.botLogin ?? check.botLogin);
          setDirty(false);
          setConfigSavedNotice(true);
        } else {
          setConfigFormErrorKey(outcome.errorKey);
        }
      })
      .finally(() => {
        if (mountedRef.current) setSavingConfig(false);
      });
  };

  const handleBeginPairing = (role: TwitchRole) => {
    void controller.begin(role);
  };

  const handleCancelPairing = (role: TwitchRole) => {
    void controller.cancel(role);
  };

  const handleConfirmDisconnect = () => {
    if (!disconnectRole || roleBusy[disconnectRole]) return;
    const role = disconnectRole;
    void controller.disconnect(role).finally(() => {
      if (mountedRef.current) setDisconnectRole(null);
    });
  };

  const handleOpenSwitchBotModal = () => {
    setSwitchBotLoginInput(status?.botLogin ?? '');
    setSwitchBotErrorKey(null);
    setSwitchModalOpen(true);
  };

  const handleCloseSwitchBotModal = () => {
    if (roleBusy.bot) return;
    setSwitchModalOpen(false);
    setSwitchBotErrorKey(null);
  };

  const handleConfirmSwitchBot = (e?: FormEvent) => {
    e?.preventDefault();
    if (roleBusy.bot) return;

    const currentChannel = status?.channel ?? '0zzyt0';
    const check = validateBotLogin(switchBotLoginInput, currentChannel);
    if (!check.ok) {
      const key =
        check.reason === 'botMatchesChannel'
          ? 'twitch.errors.botMatchesChannel'
          : 'twitch.errors.invalidBotLogin';
      setSwitchBotErrorKey(key);
      return;
    }

    setSwitchBotErrorKey(null);
    setChatActionErrorKey(null);
    void controller.switchBot(check.botLogin).then((outcome) => {
      if (!mountedRef.current) return;
      if (outcome.ok) {
        setSwitchModalOpen(false);
        if (!dirty) {
          setBotLoginInput(check.botLogin);
        }
      } else {
        setSwitchBotErrorKey(outcome.errorKey);
      }
    });
  };

  const handleChatToggle = (action: 'start' | 'stop') => {
    if (chatBusy) return;
    setChatBusy(true);
    setChatActionErrorKey(null);
    const req = action === 'start' ? twitchIpc.startChat() : twitchIpc.stopChat();

    req
      .then((next) => {
        controller.setStatus(next);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setChatActionErrorKey(isIpcError(err) ? mapTwitchErrorKey(err) : 'twitch.errors.generic');
        void controller.refreshStatus();
      })
      .finally(() => {
        if (mountedRef.current) setChatBusy(false);
      });
  };

  const handleCopy = (key: string, value: string) => {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!clipboard?.writeText) return;
    void clipboard
      .writeText(value)
      .then(() => {
        if (!mountedRef.current) return;
        setCopiedKey(key);
        window.setTimeout(() => {
          if (mountedRef.current) setCopiedKey((cur) => (cur === key ? null : cur));
        }, 2000);
      })
      .catch(() => undefined);
  };

  const configured = Boolean(status?.clientId && status?.botLogin);
  const channel = status?.channel ?? '0zzyt0';
  const normalizedClientId = normalizeClientId(clientIdInput);
  const normalizedBotLogin = normalizeBotLogin(botLoginInput);
  const configUnchanged =
    status !== null &&
    !status.configError &&
    normalizedClientId === (status.clientId ?? '') &&
    normalizedBotLogin === (status.botLogin ?? '');
  const botMismatch = isBotMismatch(status?.bot);
  const canStartChat =
    status !== null &&
    status.bot.state === 'connected' &&
    !botMismatch &&
    status.chat.state === 'stopped' &&
    appStatus?.database === 'ready';

  const streamBadge = streamStatusBadge(status);
  const failedTopicsSummary = formatFailedTopics(status?.stream?.failedTopics);

  return (
    <div className="suit-twitch">
      <div className="suit-twitch-banner">
        <div className="suit-twitch-banner-copy">
          <ShieldCheck size={16} aria-hidden />
          <span>
            {t('twitch.profileIsolation', {
              profile: appStatus ? t(`app.${appStatus.environment}`) : '—',
              channel,
            })}
          </span>
        </div>
        <div className="suit-twitch-banner-actions">
          {status && (
            <StatusBadge status={streamBadge.kind} showLed pulse={streamBadge.pulse}>
              {t(streamBadge.labelKey)}
            </StatusBadge>
          )}
          <SuitButton onClick={() => void controller.refreshStatus()}>
            <RefreshCw size={14} aria-hidden />
            {t('twitch.refresh')}
          </SuitButton>
        </div>
      </div>

      {status && (
        <p className="suit-hint suit-twitch-live-note">
          {status.live
            ? t('twitch.liveEarningActive')
            : status.stream?.state === 'checking'
              ? t('twitch.liveEarningChecking')
              : status.stream?.state === 'error'
                ? t('twitch.liveEarningUnverified')
                : t('twitch.liveEarningPaused')}
        </p>
      )}

      {status?.stream?.state === 'error' && status.stream.error && (
        <div className="suit-inline-alert is-error" role="alert">
          <AlertTriangle size={15} aria-hidden />
          <span>
            {t('twitch.watcherErrorBanner', {
              reason: t(mapTwitchErrorKey(status.stream.error), { channel }),
              code: formatWatcherErrorCode(status.stream.error),
            })}
          </span>
        </div>
      )}

      {status?.stream?.eventsub === 'unavailable' && (
        <div className="suit-inline-alert is-warn" role="status">
          <AlertTriangle size={15} aria-hidden />
          <span>{t('twitch.eventsubUnavailableBanner')}</span>
        </div>
      )}

      {failedTopicsSummary && (
        <div className="suit-inline-alert is-warn" role="status">
          <AlertTriangle size={15} aria-hidden />
          <span>{t('twitch.eventsubDegradedBanner', { topics: failedTopicsSummary })}</span>
        </div>
      )}

      {status?.stream?.rosterError && (
        <div className="suit-inline-alert is-warn" role="status">
          <AlertTriangle size={15} aria-hidden />
          <span>
            {t('twitch.rosterErrorBanner', {
              code: formatWatcherErrorCode(status.stream.rosterError),
            })}
          </span>
        </div>
      )}

      {loadError && (
        <div className="suit-inline-alert is-error" role="alert">
          <AlertTriangle size={15} aria-hidden />
          <span>
            {t(mapTwitchErrorKey(loadError))} ({loadError.code})
          </span>
        </div>
      )}

      {status?.configError && (
        <div className="suit-inline-alert is-warn" role="alert">
          <AlertTriangle size={15} aria-hidden />
          <span>
            {t('twitch.configDamaged')} ({status.configError.code})
          </span>
        </div>
      )}

      <form className="suit-twitch-config" onSubmit={handleSaveConfig} noValidate>
        <div className="suit-twitch-config-head">
          <p className="suit-title suit-twitch-subhead">{t('twitch.configTitle')}</p>
          <StatusBadge status="info">#{channel}</StatusBadge>
        </div>
        <p className="suit-hint">{t('twitch.configHint')}</p>

        <div className="suit-twitch-fields">
          <label className="suit-field">
            <span className="suit-field-label">{t('twitch.clientIdLabel')}</span>
            <input
              type="text"
              className="suit-input suit-num"
              value={clientIdInput}
              onChange={(e) => {
                setClientIdInput(e.target.value);
                setDirty(true);
                setConfigSavedNotice(false);
                setConfigFormErrorKey(null);
              }}
              placeholder={t('twitch.clientIdPlaceholder')}
              autoComplete="off"
              spellCheck={false}
            />
          </label>

          <label className="suit-field">
            <span className="suit-field-label">{t('twitch.botLoginLabel')}</span>
            <input
              type="text"
              className="suit-input suit-num"
              value={botLoginInput}
              onChange={(e) => {
                setBotLoginInput(e.target.value);
                setDirty(true);
                setConfigSavedNotice(false);
                setConfigFormErrorKey(null);
              }}
              placeholder={t('twitch.botLoginPlaceholder')}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        </div>

        {configFormErrorKey && (
          <div className="suit-inline-alert is-error" role="alert">
            <AlertTriangle size={15} aria-hidden />
            <span>{t(configFormErrorKey, { channel })}</span>
          </div>
        )}

        {configSavedNotice && (
          <div className="suit-inline-alert is-ok" role="status">
            <Check size={15} aria-hidden />
            <span>{t('twitch.configSaved')}</span>
          </div>
        )}

        <div className="suit-twitch-config-foot">
          <span className="suit-hint">{t('twitch.configReopenHint')}</span>
          <SuitButton
            type="submit"
            variant="primary"
            disabled={savingConfig || configUnchanged || roleBusy.bot || roleBusy.broadcaster}
          >
            <Save size={14} aria-hidden />
            {savingConfig ? t('twitch.savingConfig') : t('twitch.saveConfig')}
          </SuitButton>
        </div>
      </form>

      <div className="suit-twitch-roles">
        {ROLES.map((role) => {
          const roleStatus: TwitchRoleStatus = status?.[role] ?? { state: 'checking' };
          const activation = activations[role];
          const busy = roleBusy[role];
          const actionErr = roleErrorKey[role] ? t(roleErrorKey[role], { channel }) : null;
          const expectedLogin = role === 'broadcaster' ? channel : (status?.botLogin ?? '—');
          const mismatch = getMismatchLogins(roleStatus.error);
          const backendErr = roleStatus.error
            ? t(mapTwitchErrorKey(roleStatus.error), {
                expected: mismatch.expected ?? expectedLogin,
                actual: mismatch.actual ?? roleStatus.login ?? '—',
                channel,
              })
            : null;
          const isWarnOnly =
            !actionErr && role === 'broadcaster' && isBroadcasterMismatch(roleStatus);
          const RoleIcon = role === 'broadcaster' ? Radio : Bot;
          const safeUrl =
            activation && isSafeTwitchActivationUrl(activation.url) ? activation.url : null;
          const remainingMs = activation ? activation.expiresAtMs - nowMs : 0;

          return (
            <div key={role} className="suit-twitch-role-card">
              <div className="suit-twitch-role-head">
                <div className="suit-twitch-role-title">
                  <span className="suit-link-icon" aria-hidden>
                    <RoleIcon size={17} aria-hidden />
                  </span>
                  <div>
                    <p className="suit-title">{t(`twitch.roles.${role}`)}</p>
                    <p className="suit-hint suit-num">
                      {roleStatus.state === 'connected' && roleStatus.login
                        ? `@${roleStatus.login}`
                        : `@${expectedLogin}`}
                    </p>
                  </div>
                </div>
                <StatusBadge
                  status={roleBadgeKind(roleStatus.state)}
                  showLed
                  pulse={
                    roleStatus.state === 'connected' ||
                    roleStatus.state === 'checking' ||
                    roleStatus.state === 'pending'
                  }
                >
                  {t(`twitch.roleState.${roleStatus.state}`)}
                </StatusBadge>
              </div>

              <p className="suit-hint">{t(`twitch.roleDesc.${role}`)}</p>

              {(actionErr || backendErr) && (
                <div
                  className={`suit-inline-alert ${isWarnOnly ? 'is-warn' : 'is-error'}`}
                  role={isWarnOnly ? 'status' : 'alert'}
                >
                  <AlertTriangle size={14} aria-hidden />
                  <span>{actionErr ?? backendErr}</span>
                </div>
              )}

              {roleStatus.state === 'pending' && activation && (
                <div className="suit-twitch-activation" role="status" aria-live="polite">
                  <div className="suit-twitch-code-row">
                    <div>
                      <span className="suit-field-label">{t('twitch.userCodeLabel')}</span>
                      <p className="suit-num suit-twitch-user-code">{activation.userCode}</p>
                    </div>
                    <span className="suit-num suit-twitch-expiry">
                      {t('twitch.expiresIn', { time: formatCountdown(remainingMs) })}
                    </span>
                  </div>

                  <div className="suit-twitch-activation-actions">
                    <SuitButton
                      onClick={() => handleCopy(`${role}-code`, activation.userCode)}
                      aria-label={t('twitch.copyCode')}
                    >
                      {copiedKey === `${role}-code` ? (
                        <Check size={14} aria-hidden />
                      ) : (
                        <Copy size={14} aria-hidden />
                      )}
                      {copiedKey === `${role}-code` ? t('twitch.copied') : t('twitch.copyCode')}
                    </SuitButton>

                    {safeUrl && (
                      <a
                        className="suit-btn suit-btn-primary suit-twitch-ext-link"
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink size={14} aria-hidden />
                        {t('twitch.openActivation')}
                      </a>
                    )}
                  </div>
                  <p className="suit-hint">{t('twitch.pollingHint')}</p>
                </div>
              )}

              <div className="suit-twitch-role-actions">
                {roleStatus.state === 'pending' ? (
                  <SuitButton onClick={() => handleCancelPairing(role)} disabled={busy}>
                    <X size={14} aria-hidden />
                    {t('twitch.cancelPairing')}
                  </SuitButton>
                ) : roleStatus.state === 'connected' ? (
                  <>
                    <SuitButton
                      variant="danger"
                      onClick={() => setDisconnectRole(role)}
                      disabled={busy}
                    >
                      <Unlink size={14} aria-hidden />
                      {t('twitch.disconnect')}
                    </SuitButton>
                    {role === 'bot' && configured && (
                      <SuitButton
                        variant={botMismatch ? 'primary' : 'default'}
                        onClick={handleOpenSwitchBotModal}
                        disabled={busy}
                      >
                        <Repeat2 size={14} aria-hidden />
                        {t('twitch.switchBot')}
                      </SuitButton>
                    )}
                  </>
                ) : (
                  <>
                    <SuitButton
                      variant="primary"
                      onClick={() => handleBeginPairing(role)}
                      disabled={!configured || busy || roleStatus.state === 'checking'}
                    >
                      <Link2 size={14} aria-hidden />
                      {busy ? t('twitch.startingPairing') : t('twitch.connect')}
                    </SuitButton>
                    {role === 'bot' && configured && roleStatus.state !== 'checking' && (
                      <SuitButton onClick={handleOpenSwitchBotModal} disabled={busy}>
                        <Repeat2 size={14} aria-hidden />
                        {t('twitch.switchBot')}
                      </SuitButton>
                    )}
                  </>
                )}

                {!configured && <span className="suit-hint">{t('twitch.saveConfigFirst')}</span>}
              </div>
            </div>
          );
        })}
      </div>

      <div className="suit-twitch-chat">
        <div className="suit-twitch-chat-head">
          <div className="suit-twitch-role-title">
            <span className="suit-link-icon" aria-hidden>
              <MessageSquare size={17} aria-hidden />
            </span>
            <div>
              <p className="suit-title">{t('twitch.chatTitle')}</p>
              <p className="suit-hint">
                {status?.chat.state === 'connected' && status.chat.connectedAs
                  ? t('twitch.chatConnectedAs', {
                      bot: status.chat.connectedAs,
                      channel,
                    })
                  : t('twitch.chatCommandsHint')}
              </p>
            </div>
          </div>

          <StatusBadge
            status={chatBadgeKind(status?.chat.state ?? 'stopped')}
            showLed
            pulse={status?.chat.state === 'connected' || status?.chat.state === 'connecting'}
          >
            {t(`twitch.chatState.${status?.chat.state ?? 'stopped'}`)}
          </StatusBadge>
        </div>

        {chatActionErrorKey && (
          <div className="suit-inline-alert is-error" role="alert">
            <AlertTriangle size={14} aria-hidden />
            <span>{t(chatActionErrorKey, { channel })}</span>
          </div>
        )}

        {status?.chat.lastDisconnect && (
          <div className="suit-inline-alert is-warn" role="status">
            <AlertTriangle size={14} aria-hidden />
            <span>
              {t('twitch.lastDisconnectLabel')}:{' '}
              {t(`twitch.disconnectReason.${status.chat.lastDisconnect}`)}
            </span>
          </div>
        )}

        <div className="suit-twitch-chat-foot">
          <div className="suit-twitch-metrics suit-num">
            <span
              className={`suit-twitch-metric${(status?.chat.failedMessages ?? 0) > 0 ? ' is-warn' : ''}`}
            >
              {t('twitch.failedMessages')}: {status?.chat.failedMessages ?? 0}
            </span>
            <span
              className={`suit-twitch-metric${(status?.chat.droppedReplies ?? 0) > 0 ? ' is-warn' : ''}`}
            >
              {t('twitch.droppedReplies')}: {status?.chat.droppedReplies ?? 0}
            </span>
          </div>

          <div className="suit-twitch-chat-actions">
            {status?.chat.state === 'stopped' || !status ? (
              <SuitButton
                variant="primary"
                onClick={() => handleChatToggle('start')}
                disabled={!canStartChat || chatBusy}
              >
                <Play size={14} aria-hidden />
                {t('twitch.startChat')}
              </SuitButton>
            ) : (
              <SuitButton
                variant="danger"
                onClick={() => handleChatToggle('stop')}
                disabled={chatBusy}
              >
                <Square size={14} aria-hidden />
                {t('twitch.stopChat')}
              </SuitButton>
            )}
          </div>
        </div>

        {status && botMismatch && status.chat.state === 'stopped' && (
          <p className="suit-hint">{t('twitch.chatBlockedBotMismatch')}</p>
        )}
        {status && status.bot.state !== 'connected' && status.chat.state === 'stopped' && (
          <p className="suit-hint">{t('twitch.chatNeedsBot')}</p>
        )}
      </div>

      <SuitModal
        open={switchModalOpen}
        title={t('twitch.switchBotModalTitle')}
        code="AUTH-SWAP"
        tone="amber"
        onClose={handleCloseSwitchBotModal}
        footer={
          <>
            <SuitButton onClick={handleCloseSwitchBotModal} disabled={roleBusy.bot}>
              {t('viewers.cancel')}
            </SuitButton>
            <SuitButton
              variant="primary"
              onClick={() => handleConfirmSwitchBot()}
              disabled={roleBusy.bot}
            >
              <Repeat2 size={14} aria-hidden />
              {roleBusy.bot ? t('twitch.startingPairing') : t('twitch.confirmSwitchBot')}
            </SuitButton>
          </>
        }
      >
        <form className="suit-modal-form" onSubmit={handleConfirmSwitchBot} noValidate>
          <p className="suit-modal-lead">{t('twitch.switchBotModalDesc')}</p>
          <p className="suit-hint">{t('twitch.switchBotCancelHint')}</p>
          <label className="suit-field">
            <span className="suit-field-label">{t('twitch.switchBotLoginLabel')}</span>
            <input
              type="text"
              className="suit-input suit-num suit-input-plain"
              value={switchBotLoginInput}
              onChange={(e) => {
                setSwitchBotLoginInput(e.target.value);
                setSwitchBotErrorKey(null);
              }}
              placeholder={t('twitch.botLoginPlaceholder')}
              autoComplete="off"
              spellCheck={false}
              disabled={roleBusy.bot}
            />
          </label>
          {switchBotErrorKey && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={14} aria-hidden />
              <span>{t(switchBotErrorKey, { channel })}</span>
            </div>
          )}
        </form>
      </SuitModal>

      <SuitModal
        open={disconnectRole !== null}
        title={
          disconnectRole
            ? t('twitch.disconnectModalTitle', { role: t(`twitch.roles.${disconnectRole}`) })
            : ''
        }
        code="AUTH-DISC"
        tone="crimson"
        onClose={() => setDisconnectRole(null)}
        footer={
          <>
            <SuitButton onClick={() => setDisconnectRole(null)}>{t('viewers.cancel')}</SuitButton>
            <SuitButton
              variant="danger"
              onClick={handleConfirmDisconnect}
              disabled={disconnectRole !== null && roleBusy[disconnectRole]}
            >
              <Unlink size={14} aria-hidden />
              {t('twitch.confirmDisconnect')}
            </SuitButton>
          </>
        }
      >
        {disconnectRole && (
          <p className="suit-modal-lead">
            {t(
              disconnectRole === 'bot'
                ? 'twitch.disconnectBotDesc'
                : 'twitch.disconnectBroadcasterDesc',
            )}
          </p>
        )}
      </SuitModal>
    </div>
  );
}
