/**
 * `twitch_*` commands. Owner: Claude (SQP-004c).
 *
 * No token, refresh token or device code ever reaches the renderer: pairing
 * only exposes the short user code and Twitch's activation URL. Credentials
 * live in the OS credential store, one entry per profile (demo/production).
 */
import { invoke, type IpcError } from './core';

export type TwitchRole = 'broadcaster' | 'bot';

/**
 * - `checking`: stored credentials are being validated with Twitch (after start
 *   or a config change).
 * - `pending`: pairing started; keep polling.
 * - `unavailable`: the credential store or Twitch cannot be reached; `error` says why.
 * - `disconnected` may carry an `error` (e.g. expired code, revoked access).
 * - `connected` can carry an `error` (with `expected` / `actual` logins) when
 *   the paired account is not the configured one:
 *   - `BOT_MISMATCH` (e.g. `botLogin` was changed) **blocks** chat start until
 *     the config names the paired bot again;
 *   - `BROADCASTER_MISMATCH` (e.g. the channel account was renamed) is a
 *     **warning** only: the bot still joins the fixed `#0zzyt0` channel.
 */
export interface TwitchRoleStatus {
  state: 'checking' | 'disconnected' | 'pending' | 'connected' | 'unavailable';
  login?: string;
  error?: IpcError;
}

export interface TwitchChatState {
  state: 'stopped' | 'connecting' | 'connected';
  /** The bot's login while connected. */
  connectedAs?: string;
  lastDisconnect?: 'noToken' | 'authRejected' | 'reconnect' | 'network';
  /** Chat messages that could not be processed (storage errors). */
  failedMessages: number;
  /** Replies dropped because they expired or the queue was full. */
  droppedReplies: number;
}

export interface TwitchFailedTopic {
  topic: string;
  status?: number;
  code: string;
  reason?: string;
}

export interface TwitchStreamWatcherStatus {
  /** Distinguishes real offline from unverified/error or checking states (`SQP-071`). */
  state: 'stopped' | 'checking' | 'live' | 'offline' | 'error';
  /** EventSub transport health; Helix live polling stays active even when degraded/unavailable. */
  eventsub: 'disconnected' | 'connecting' | 'connected' | 'degraded' | 'unavailable';
  /** Non-fatal EventSub topics that failed to subscribe. */
  failedTopics?: TwitchFailedTopic[];
  /** Last error preventing live verification, if any. */
  error?: IpcError;
  /** Last follower/subscriber roster sync error, if any. */
  rosterError?: IpcError;
}

export interface TwitchStatus {
  /** Fixed: the owner's channel. */
  channel: '0zzyt0';
  clientId: string | null;
  botLogin: string | null;
  /** The saved config could not be read; saving new values replaces it. */
  configError?: IpcError;
  broadcaster: TwitchRoleStatus;
  bot: TwitchRoleStatus;
  chat: TwitchChatState;
  /**
   * Whether the stream is online. QC is earned and `!canjear` works only while
   * live. Reads `false` until the stream state is known.
   */
  live: boolean;
  /** Detailed watcher diagnostics from Rust (`SQP-071`). */
  stream?: TwitchStreamWatcherStatus;
}

export interface TwitchActivation {
  /** Show this to the streamer. */
  userCode: string;
  /** Open in the browser; the code is pre-filled. */
  url: string;
  expiresInMs: number;
  /** Do not poll before this. */
  pollAfterMs: number;
}

export type TwitchPoll =
  { state: 'pending'; retryInMs: number } | { state: 'connected'; login: string };

/**
 * Errors keep `details.twitchAuth` from the auth service (`EXPIRED`, `DENIED`,
 * `BUSY`, `STORAGE`, `NETWORK`, `REVOKE_FAILED`, ...) or `details.twitch`
 * (`NOT_CONFIGURED`, `BOT_NOT_CONNECTED`, `BOT_MISMATCH`, `DATABASE_NOT_READY`, and
 * `NOT_PAIRING` from `poll` when no pairing was started). Config errors carry
 * `details.field` (`clientId` or `botLogin`).
 */
export const twitchIpc = {
  getStatus: () => invoke<TwitchStatus>('twitch_get_status'),
  /** Client ID `[A-Za-z0-9]{10,100}`; bot login `[a-z0-9_]{1,25}`, not the channel. */
  configure: (clientId: string, botLogin: string) =>
    invoke<TwitchStatus>('twitch_configure', { clientId, botLogin }),
  begin: (role: TwitchRole) => invoke<TwitchActivation>('twitch_begin', { role }),
  poll: (role: TwitchRole) => invoke<TwitchPoll>('twitch_poll', { role }),
  cancel: (role: TwitchRole) => invoke<TwitchStatus>('twitch_cancel', { role }),
  /**
   * Replaces the bot with a different Twitch account (SQP-006c). Ask the
   * streamer to confirm first and pass `confirm: true`; otherwise the call
   * fails with `details.twitch: 'CONFIRMATION_REQUIRED'`. It stops the chat,
   * disconnects the current bot (keeping its pin), saves `botLogin` and starts
   * pairing: show the code and poll / cancel `'bot'` as usual. If cancelled, the
   * old bot stays offline until paired again. With no previously paired bot it
   * fails with `twitchAuth: 'INVALID_CONFIGURATION'`: use `begin('bot')`.
   */
  switchBot: (botLogin: string, confirm: boolean) =>
    invoke<TwitchActivation>('twitch_switch_bot', { botLogin, confirm }),
  /** Disconnecting the bot also stops the chat. */
  disconnect: (role: TwitchRole) => invoke<TwitchStatus>('twitch_disconnect', { role }),
  /** Needs an open database and a connected bot. */
  startChat: () => invoke<TwitchStatus>('twitch_chat_start'),
  stopChat: () => invoke<TwitchStatus>('twitch_chat_stop'),
};
