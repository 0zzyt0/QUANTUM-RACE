import type {
  IpcError,
  TwitchChatState,
  TwitchFailedTopic,
  TwitchRoleStatus,
  TwitchStatus,
} from '../ipc';

export type TwitchLedStatus = 'online' | 'offline' | 'standby' | 'error';

export const CLIENT_ID_PATTERN = /^[A-Za-z0-9]{10,100}$/;
export const BOT_LOGIN_PATTERN = /^[a-z0-9_]{1,25}$/;

const ALLOWED_ACTIVATION_HOSTS = new Set(['www.twitch.tv', 'twitch.tv', 'id.twitch.tv']);

export function normalizeClientId(raw: string): string {
  return raw.trim();
}

export function normalizeBotLogin(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase();
}

export type BotLoginValidation =
  { ok: true; botLogin: string } | { ok: false; reason: 'invalidBotLogin' | 'botMatchesChannel' };

/** Validates a Twitch bot login against Rust's SQP-004c / SQP-006c rules. */
export function validateBotLogin(rawBotLogin: string, channel = '0zzyt0'): BotLoginValidation {
  const botLogin = normalizeBotLogin(rawBotLogin);
  if (!BOT_LOGIN_PATTERN.test(botLogin)) {
    return { ok: false, reason: 'invalidBotLogin' };
  }
  if (botLogin === channel.toLowerCase()) {
    return { ok: false, reason: 'botMatchesChannel' };
  }
  return { ok: true, botLogin };
}

export type TwitchConfigValidation =
  | { ok: true; clientId: string; botLogin: string }
  | {
      ok: false;
      field: 'clientId' | 'botLogin';
      reason: 'invalidClientId' | 'invalidBotLogin' | 'botMatchesChannel';
    };

/**
 * Mirrors Rust's authoritative SQP-004c config validation for immediate UX feedback.
 * The Rust backend always enforces the same rules on save.
 */
export function validateTwitchConfig(
  rawClientId: string,
  rawBotLogin: string,
  channel = '0zzyt0',
): TwitchConfigValidation {
  const clientId = normalizeClientId(rawClientId);
  if (!CLIENT_ID_PATTERN.test(clientId)) {
    return { ok: false, field: 'clientId', reason: 'invalidClientId' };
  }

  const botCheck = validateBotLogin(rawBotLogin, channel);
  if (!botCheck.ok) {
    return { ok: false, field: 'botLogin', reason: botCheck.reason };
  }

  return { ok: true, clientId, botLogin: botCheck.botLogin };
}

/** Defense-in-depth check ensuring external activation links only open Twitch over HTTPS. */
export function isSafeTwitchActivationUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && ALLOWED_ACTIVATION_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

function readDetails(err: IpcError | undefined): Record<string, unknown> | null {
  return err?.details && typeof err.details === 'object'
    ? (err.details as Record<string, unknown>)
    : null;
}

export function getTwitchDetail(err: IpcError | undefined): string | null {
  const details = readDetails(err);
  return typeof details?.twitch === 'string' ? details.twitch : null;
}

export function getMismatchLogins(err: IpcError | undefined): {
  expected: string | null;
  actual: string | null;
} {
  const details = readDetails(err);
  return {
    expected: typeof details?.expected === 'string' ? details.expected : null,
    actual: typeof details?.actual === 'string' ? details.actual : null,
  };
}

/** `BOT_MISMATCH` on a connected bot blocks live chat until config matches the paired bot. */
export function isBotMismatch(role: TwitchRoleStatus | undefined): boolean {
  return role?.state === 'connected' && getTwitchDetail(role.error) === 'BOT_MISMATCH';
}

/** `BROADCASTER_MISMATCH` is warning-only: live chat still joins fixed `#0zzyt0`. */
export function isBroadcasterMismatch(role: TwitchRoleStatus | undefined): boolean {
  return role?.state === 'connected' && getTwitchDetail(role.error) === 'BROADCASTER_MISMATCH';
}

export function mapTwitchErrorKey(err: IpcError): string {
  const details = readDetails(err);
  const twitchAuth = typeof details?.twitchAuth === 'string' ? details.twitchAuth : null;
  const twitch = typeof details?.twitch === 'string' ? details.twitch : null;
  const field = typeof details?.field === 'string' ? details.field : null;

  switch (twitchAuth) {
    case 'EXPIRED':
      return 'twitch.errors.expired';
    case 'DENIED':
      return 'twitch.errors.denied';
    case 'BUSY':
      return 'twitch.errors.busy';
    case 'STORAGE':
      return 'twitch.errors.storage';
    case 'NETWORK':
      return 'twitch.errors.network';
    case 'UNAUTHORIZED':
      return 'twitch.errors.unauthorized';
    case 'REVOKE_FAILED':
      return 'twitch.errors.revokeFailed';
    case 'INVALID_CONFIGURATION':
      return 'twitch.errors.noPreviousBot';
    default:
      break;
  }

  switch (twitch) {
    case 'NOT_CONFIGURED':
      return 'twitch.errors.notConfigured';
    case 'BOT_NOT_CONNECTED':
      return 'twitch.errors.botNotConnected';
    case 'BOT_MISMATCH':
      return 'twitch.errors.botMismatch';
    case 'BROADCASTER_MISMATCH':
      return 'twitch.errors.broadcasterMismatch';
    case 'DATABASE_NOT_READY':
      return 'twitch.errors.databaseNotReady';
    case 'NOT_PAIRING':
      return 'twitch.errors.notPairing';
    case 'PROFILE_MISMATCH':
      return 'twitch.errors.profileMismatch';
    case 'CONFIRMATION_REQUIRED':
      return 'twitch.errors.confirmationRequired';
    default:
      break;
  }

  if (field === 'clientId') return 'twitch.errors.invalidClientId';
  if (field === 'botLogin') return 'twitch.errors.invalidBotLogin';

  switch (err.code) {
    case 'INVALID_ARGUMENT':
      return 'twitch.errors.invalidConfig';
    case 'INTERNAL':
      return 'twitch.errors.unavailable';
    default:
      return 'twitch.errors.generic';
  }
}

export function roleBadgeKind(state: TwitchRoleStatus['state']): TwitchLedStatus {
  switch (state) {
    case 'connected':
      return 'online';
    case 'checking':
    case 'pending':
      return 'standby';
    case 'unavailable':
      return 'error';
    case 'disconnected':
    default:
      return 'offline';
  }
}

export function chatBadgeKind(state: TwitchChatState['state']): TwitchLedStatus {
  switch (state) {
    case 'connected':
      return 'online';
    case 'connecting':
      return 'standby';
    case 'stopped':
    default:
      return 'offline';
  }
}

/** Maps authoritative `TwitchStatus.live` stream status to a SUIT LED badge kind. */
export function streamLiveBadgeKind(live: boolean): TwitchLedStatus {
  return live ? 'online' : 'offline';
}

export interface StreamBadgeDescriptor {
  kind: TwitchLedStatus;
  labelKey: string;
  pulse: boolean;
}

/**
 * Maps `TwitchStatus` (`live` + `stream` watcher telemetry) to a badge that
 * distinguishes verified LIVE, verified OFFLINE, CHECKING and UNVERIFIED/ERROR
 * so watcher failures are never disguised as an unexplained OFFLINE (`SQP-071`).
 */
export function streamStatusBadge(status: TwitchStatus | null): StreamBadgeDescriptor {
  if (!status) {
    return { kind: 'offline', labelKey: 'twitch.streamOffline', pulse: false };
  }
  if (status.live || status.stream?.state === 'live') {
    return { kind: 'online', labelKey: 'twitch.streamLive', pulse: true };
  }
  if (status.stream?.state === 'error') {
    return { kind: 'error', labelKey: 'twitch.streamUnverified', pulse: false };
  }
  if (status.stream?.state === 'checking') {
    return { kind: 'standby', labelKey: 'twitch.streamChecking', pulse: true };
  }
  return { kind: 'offline', labelKey: 'twitch.streamOffline', pulse: false };
}

/** Formats non-fatal failed EventSub topics into a compact operator-readable summary. */
export function formatFailedTopics(topics: readonly TwitchFailedTopic[] | undefined): string {
  if (!topics || topics.length === 0) return '';
  return topics
    .map((item) => {
      if (typeof item.status === 'number') return `${item.topic} (${item.status})`;
      if (item.reason) return `${item.topic} (${item.reason})`;
      return item.topic;
    })
    .join(', ');
}

/** Extracts a safe diagnostic tag (`HTTP 403` / `CODE · reason`) from a watcher/roster `IpcError`. */
export function formatWatcherErrorCode(err: IpcError | undefined): string {
  if (!err) return '';
  const details = readDetails(err);
  const httpStatus = typeof details?.status === 'number' ? details.status : null;
  const reason = typeof details?.reason === 'string' ? details.reason : null;
  const auth = typeof details?.twitchAuth === 'string' ? details.twitchAuth : null;
  if (httpStatus !== null) return `HTTP ${httpStatus}`;
  if (reason) return `${err.code} · ${reason}`;
  if (auth) return `${err.code} · ${auth}`;
  return err.code;
}

export function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface TwitchLinkSummary {
  led: TwitchLedStatus;
  badge: TwitchLedStatus;
  stateKey: string;
  hintKey: string;
  hintParams?: Record<string, string>;
}

/** Derives Home COMMS-01 link telemetry from authoritative `twitch_get_status` output. */
export function summarizeTwitchLink(
  status: TwitchStatus | null,
  loadError: IpcError | null,
): TwitchLinkSummary {
  if (loadError) {
    return {
      led: 'error',
      badge: 'error',
      stateKey: 'home.dataUnavailable',
      hintKey: 'twitch.summary.loadError',
    };
  }
  if (!status) {
    return {
      led: 'standby',
      badge: 'standby',
      stateKey: 'twitch.roleState.checking',
      hintKey: 'twitch.summary.loading',
    };
  }
  if (status.configError) {
    return {
      led: 'error',
      badge: 'error',
      stateKey: 'twitch.summary.configError',
      hintKey: 'twitch.summary.configErrorHint',
    };
  }
  if (!status.clientId || !status.botLogin) {
    return {
      led: 'offline',
      badge: 'standby',
      stateKey: 'twitch.summary.notConfigured',
      hintKey: 'twitch.summary.notConfiguredHint',
    };
  }
  if (status.chat.state === 'connected') {
    if (status.stream?.state === 'error') {
      return {
        led: 'error',
        badge: 'error',
        stateKey: 'twitch.summary.watcherError',
        hintKey: 'twitch.summary.watcherErrorHint',
        hintParams: {
          channel: status.channel,
          code: formatWatcherErrorCode(status.stream.error),
        },
      };
    }
    return {
      led: 'online',
      badge: 'online',
      stateKey: 'twitch.summary.chatConnected',
      hintKey: 'twitch.summary.chatConnectedHint',
      hintParams: {
        channel: status.channel,
        bot: status.chat.connectedAs ?? status.botLogin,
      },
    };
  }
  if (status.chat.state === 'connecting') {
    return {
      led: 'standby',
      badge: 'standby',
      stateKey: 'twitch.summary.chatConnecting',
      hintKey: 'twitch.summary.chatConnectingHint',
      hintParams: { channel: status.channel },
    };
  }
  if (status.broadcaster.state === 'pending' || status.bot.state === 'pending') {
    return {
      led: 'standby',
      badge: 'standby',
      stateKey: 'twitch.summary.pairing',
      hintKey: 'twitch.summary.pairingHint',
    };
  }
  if (status.broadcaster.state === 'checking' || status.bot.state === 'checking') {
    return {
      led: 'standby',
      badge: 'standby',
      stateKey: 'twitch.roleState.checking',
      hintKey: 'twitch.summary.checkingHint',
    };
  }
  if (status.broadcaster.state === 'unavailable' || status.bot.state === 'unavailable') {
    return {
      led: 'error',
      badge: 'error',
      stateKey: 'twitch.roleState.unavailable',
      hintKey: 'twitch.summary.unavailableHint',
    };
  }
  if (isBotMismatch(status.bot)) {
    const mismatch = getMismatchLogins(status.bot.error);
    return {
      led: 'error',
      badge: 'error',
      stateKey: 'twitch.summary.botMismatch',
      hintKey: 'twitch.summary.botMismatchHint',
      hintParams: {
        actual: mismatch.actual ?? status.bot.login ?? '—',
        expected: mismatch.expected ?? status.botLogin,
      },
    };
  }
  if (status.bot.state === 'connected') {
    if (isBroadcasterMismatch(status.broadcaster)) {
      return {
        led: 'standby',
        badge: 'standby',
        stateKey: 'twitch.summary.broadcasterMismatch',
        hintKey: 'twitch.summary.broadcasterMismatchHint',
        hintParams: { channel: status.channel },
      };
    }
    return {
      led: 'online',
      badge: 'online',
      stateKey: 'twitch.summary.botReady',
      hintKey: 'twitch.summary.botReadyHint',
      hintParams: { bot: status.bot.login ?? status.botLogin },
    };
  }
  return {
    led: 'offline',
    badge: 'standby',
    stateKey: 'home.notConnected',
    hintKey: 'twitch.summary.needsPairing',
    hintParams: { channel: status.channel },
  };
}
