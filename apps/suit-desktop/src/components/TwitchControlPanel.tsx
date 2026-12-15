import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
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
  type IpcError,
  type TwitchRole,
  type TwitchRoleStatus,
  type TwitchStatus,
} from '../ipc';
import {
  chatBadgeKind,
  formatCountdown,
  getMismatchLogins,
  isBotMismatch,
  isBroadcasterMismatch,
  isSafeTwitchActivationUrl,
  mapTwitchErrorKey,
  normalizeBotLogin,
  normalizeClientId,
  roleBadgeKind,
  streamLiveBadgeKind,
  validateBotLogin,
  validateTwitchConfig,
} from './twitchHelpers';

interface ActivePairing {
  userCode: string;
  url: string;
  expiresAtMs: number;
}

interface Props {
  appStatus: AppStatus | null;
}

const ROLES: readonly TwitchRole[] = ['broadcaster', 'bot'];

/**
 * Authoritative Twitch configuration, Device Code Flow pairing and live chat
 * control console wired to Claude's `twitchIpc` (`SQP-004c`).
 *
 * No tokens, refresh tokens or device codes ever reach this component; only
 * short user codes, Twitch activation URLs and backend-verified role states.
 */
export function TwitchControlPanel({ appStatus }: Props) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<TwitchStatus | null>(null);
  const [loadError, setLoadError] = useState<IpcError | null>(null);

  const [clientIdInput, setClientIdInput] = useState('');
  const [botLoginInput, setBotLoginInput] = useState('');
  const [dirty, setDirty] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configSavedNotice, setConfigSavedNotice] = useState(false);
  const [configFormError, setConfigFormError] = useState<string | null>(null);

  const [activations, setActivations] = useState<Record<TwitchRole, ActivePairing | null>>({
    broadcaster: null,
    bot: null,
  });
  const [roleBusy, setRoleBusy] = useState<Record<TwitchRole, boolean>>({
    broadcaster: false,
    bot: false,
  });
  const [roleActionError, setRoleActionError] = useState<Record<TwitchRole, string | null>>({
    broadcaster: null,
    bot: null,
  });
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [disconnectRole, setDisconnectRole] = useState<TwitchRole | null>(null);
  const [switchModalOpen, setSwitchModalOpen] = useState(false);
  const [switchBotLoginInput, setSwitchBotLoginInput] = useState('');
  const [switchBotError, setSwitchBotError] = useState<string | null>(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatActionError, setChatActionError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const pollTimersRef = useRef<Record<TwitchRole, number | null>>({
    broadcaster: null,
    bot: null,
  });
  const pollGenRef = useRef<Record<TwitchRole, number>>({
    broadcaster: 0,
    bot: 0,
  });

  const stopPollingRole = useCallback((role: TwitchRole) => {
    pollGenRef.current[role] += 1;
    const timer = pollTimersRef.current[role];
    if (timer !== null) {
      window.clearTimeout(timer);
      pollTimersRef.current[role] = null;
    }
  }, []);

  const refreshStatus = useCallback(() => {
    return twitchIpc
      .getStatus()
      .then((next) => {
        if (!mountedRef.current) return;
        setStatus(next);
        setLoadError(null);
        setActivations((prev) => ({
          broadcaster: next.broadcaster.state === 'pending' ? prev.broadcaster : null,
          bot: next.bot.state === 'pending' ? prev.bot : null,
        }));
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setLoadError(
          isIpcError(err) ? err : { code: 'IPC_ERROR', message: t('twitch.errors.generic') },
        );
      });
  }, [t]);

  useEffect(() => {
    mountedRef.current = true;
    void refreshStatus();
    return () => {
      mountedRef.current = false;
      stopPollingRole('broadcaster');
      stopPollingRole('bot');
    };
  }, [refreshStatus, stopPollingRole]);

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
    const id = window.setInterval(() => void refreshStatus(), fastPoll ? 2500 : 8000);
    return () => window.clearInterval(id);
  }, [refreshStatus, fastPoll]);

  // Countdown tick only while at least one Device Code activation is visible.
  const hasActivation = activations.broadcaster !== null || activations.bot !== null;
  useEffect(() => {
    if (!hasActivation) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasActivation]);

  const scheduleRolePoll = useCallback(
    (role: TwitchRole, delayMs: number, generation: number) => {
      const waitMs = Math.max(1000, delayMs);
      pollTimersRef.current[role] = window.setTimeout(() => {
        pollTimersRef.current[role] = null;
        if (!mountedRef.current || pollGenRef.current[role] !== generation) return;

        twitchIpc
          .poll(role)
          .then((res) => {
            if (!mountedRef.current || pollGenRef.current[role] !== generation) return;
            if (res.state === 'connected') {
              stopPollingRole(role);
              setActivations((prev) => ({ ...prev, [role]: null }));
              setRoleActionError((prev) => ({ ...prev, [role]: null }));
              void refreshStatus();
            } else {
              scheduleRolePoll(role, res.retryInMs, generation);
            }
          })
          .catch((err: unknown) => {
            if (!mountedRef.current || pollGenRef.current[role] !== generation) return;
            stopPollingRole(role);
            setActivations((prev) => ({ ...prev, [role]: null }));
            setRoleActionError((prev) => ({
              ...prev,
              [role]: isIpcError(err) ? t(mapTwitchErrorKey(err)) : t('twitch.errors.generic'),
            }));
            void refreshStatus();
          });
      }, waitMs);
    },
    [refreshStatus, stopPollingRole, t],
  );

  const handleSaveConfig = (e: FormEvent) => {
    e.preventDefault();
    if (savingConfig) return;
    setConfigSavedNotice(false);

    const channel = status?.channel ?? '0zzyt0';
    const check = validateTwitchConfig(clientIdInput, botLoginInput, channel);
    if (!check.ok) {
      const key =
        check.reason === 'invalidClientId'
          ? 'twitch.errors.invalidClientId'
          : check.reason === 'botMatchesChannel'
            ? 'twitch.errors.botMatchesChannel'
            : 'twitch.errors.invalidBotLogin';
      setConfigFormError(t(key, { channel }));
      return;
    }

    setSavingConfig(true);
    setConfigFormError(null);
    twitchIpc
      .configure(check.clientId, check.botLogin)
      .then((next) => {
        if (!mountedRef.current) return;
        stopPollingRole('broadcaster');
        stopPollingRole('bot');
        setActivations({ broadcaster: null, bot: null });
        setRoleActionError({ broadcaster: null, bot: null });
        setChatActionError(null);
        setStatus(next);
        setClientIdInput(next.clientId ?? check.clientId);
        setBotLoginInput(next.botLogin ?? check.botLogin);
        setDirty(false);
        setConfigSavedNotice(true);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setConfigFormError(
          isIpcError(err) ? t(mapTwitchErrorKey(err), { channel }) : t('twitch.errors.generic'),
        );
      })
      .finally(() => {
        if (mountedRef.current) setSavingConfig(false);
      });
  };

  const handleBeginPairing = (role: TwitchRole) => {
    if (roleBusy[role]) return;
    stopPollingRole(role);
    const generation = pollGenRef.current[role];
    setRoleBusy((prev) => ({ ...prev, [role]: true }));
    setRoleActionError((prev) => ({ ...prev, [role]: null }));

    twitchIpc
      .begin(role)
      .then((act) => {
        if (!mountedRef.current || pollGenRef.current[role] !== generation) return;
        setActivations((prev) => ({
          ...prev,
          [role]: {
            userCode: act.userCode,
            url: act.url,
            expiresAtMs: Date.now() + act.expiresInMs,
          },
        }));
        setStatus((prev) =>
          prev
            ? {
                ...prev,
                [role]: { ...prev[role], state: 'pending', error: undefined },
              }
            : prev,
        );
        scheduleRolePoll(role, act.pollAfterMs, generation);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setRoleActionError((prev) => ({
          ...prev,
          [role]: isIpcError(err) ? t(mapTwitchErrorKey(err)) : t('twitch.errors.generic'),
        }));
        void refreshStatus();
      })
      .finally(() => {
        if (mountedRef.current) setRoleBusy((prev) => ({ ...prev, [role]: false }));
      });
  };

  const handleCancelPairing = (role: TwitchRole) => {
    if (roleBusy[role]) return;
    stopPollingRole(role);
    setRoleBusy((prev) => ({ ...prev, [role]: true }));
    setRoleActionError((prev) => ({ ...prev, [role]: null }));

    twitchIpc
      .cancel(role)
      .then((next) => {
        if (!mountedRef.current) return;
        setActivations((prev) => ({ ...prev, [role]: null }));
        setStatus(next);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setRoleActionError((prev) => ({
          ...prev,
          [role]: isIpcError(err) ? t(mapTwitchErrorKey(err)) : t('twitch.errors.generic'),
        }));
      })
      .finally(() => {
        if (mountedRef.current) setRoleBusy((prev) => ({ ...prev, [role]: false }));
      });
  };

  const handleConfirmDisconnect = () => {
    if (!disconnectRole || roleBusy[disconnectRole]) return;
    const role = disconnectRole;
    stopPollingRole(role);
    setRoleBusy((prev) => ({ ...prev, [role]: true }));
    setRoleActionError((prev) => ({ ...prev, [role]: null }));

    twitchIpc
      .disconnect(role)
      .then((next) => {
        if (!mountedRef.current) return;
        setActivations((prev) => ({ ...prev, [role]: null }));
        setStatus(next);
        setDisconnectRole(null);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setRoleActionError((prev) => ({
          ...prev,
          [role]: isIpcError(err) ? t(mapTwitchErrorKey(err)) : t('twitch.errors.generic'),
        }));
        setDisconnectRole(null);
      })
      .finally(() => {
        if (mountedRef.current) setRoleBusy((prev) => ({ ...prev, [role]: false }));
      });
  };

  const handleOpenSwitchBotModal = () => {
    setSwitchBotLoginInput(status?.botLogin ?? '');
    setSwitchBotError(null);
    setSwitchModalOpen(true);
  };

  const handleCloseSwitchBotModal = () => {
    if (roleBusy.bot) return;
    setSwitchModalOpen(false);
    setSwitchBotError(null);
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
      setSwitchBotError(t(key, { channel: currentChannel }));
      return;
    }

    stopPollingRole('bot');
    const generation = pollGenRef.current.bot;
    setRoleBusy((prev) => ({ ...prev, bot: true }));
    setSwitchBotError(null);
    setRoleActionError((prev) => ({ ...prev, bot: null }));
    setChatActionError(null);

    twitchIpc
      .switchBot(check.botLogin, true)
      .then((act) => {
        if (!mountedRef.current || pollGenRef.current.bot !== generation) return;
        setSwitchModalOpen(false);
        setActivations((prev) => ({
          ...prev,
          bot: {
            userCode: act.userCode,
            url: act.url,
            expiresAtMs: Date.now() + act.expiresInMs,
          },
        }));
        setStatus((prev) =>
          prev
            ? {
                ...prev,
                botLogin: check.botLogin,
                bot: { ...prev.bot, state: 'pending', error: undefined },
                chat: { ...prev.chat, state: 'stopped', connectedAs: undefined },
              }
            : prev,
        );
        if (!dirty) {
          setBotLoginInput(check.botLogin);
        }
        scheduleRolePoll('bot', act.pollAfterMs, generation);
        void refreshStatus();
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setSwitchBotError(
          isIpcError(err)
            ? t(mapTwitchErrorKey(err), { channel: currentChannel })
            : t('twitch.errors.generic'),
        );
        void refreshStatus();
      })
      .finally(() => {
        if (mountedRef.current) setRoleBusy((prev) => ({ ...prev, bot: false }));
      });
  };

  const handleChatToggle = (action: 'start' | 'stop') => {
    if (chatBusy) return;
    setChatBusy(true);
    setChatActionError(null);
    const req = action === 'start' ? twitchIpc.startChat() : twitchIpc.stopChat();

    req
      .then((next) => {
        if (!mountedRef.current) return;
        setStatus(next);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setChatActionError(
          isIpcError(err) ? t(mapTwitchErrorKey(err)) : t('twitch.errors.generic'),
        );
        void refreshStatus();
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
            <StatusBadge status={streamLiveBadgeKind(status.live)} showLed pulse={status.live}>
              {t(status.live ? 'twitch.streamLive' : 'twitch.streamOffline')}
            </StatusBadge>
          )}
          <SuitButton onClick={() => void refreshStatus()}>
            <RefreshCw size={14} aria-hidden />
            {t('twitch.refresh')}
          </SuitButton>
        </div>
      </div>

      {status && (
        <p className="suit-hint suit-twitch-live-note">
          {t(status.live ? 'twitch.liveEarningActive' : 'twitch.liveEarningPaused')}
        </p>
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
                setConfigFormError(null);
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
                setConfigFormError(null);
              }}
              placeholder={t('twitch.botLoginPlaceholder')}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        </div>

        {configFormError && (
          <div className="suit-inline-alert is-error" role="alert">
            <AlertTriangle size={15} aria-hidden />
            <span>{configFormError}</span>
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
          <SuitButton type="submit" variant="primary" disabled={savingConfig || configUnchanged}>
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
          const actionErr = roleActionError[role];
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

        {chatActionError && (
          <div className="suit-inline-alert is-error" role="alert">
            <AlertTriangle size={14} aria-hidden />
            <span>{chatActionError}</span>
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
                setSwitchBotError(null);
              }}
              placeholder={t('twitch.botLoginPlaceholder')}
              autoComplete="off"
              spellCheck={false}
              disabled={roleBusy.bot}
            />
          </label>
          {switchBotError && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={14} aria-hidden />
              <span>{switchBotError}</span>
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
