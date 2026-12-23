import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TwitchActivation, TwitchPoll, TwitchStatus } from '../../apps/suit-desktop/src/ipc';
import {
  chatBadgeKind,
  formatCountdown,
  formatFailedTopics,
  formatWatcherErrorCode,
  isBotMismatch,
  isBroadcasterMismatch,
  isSafeTwitchActivationUrl,
  mapTwitchErrorKey,
  roleBadgeKind,
  streamLiveBadgeKind,
  streamStatusBadge,
  summarizeTwitchLink,
  validateBotLogin,
  validateTwitchConfig,
} from '../../apps/suit-desktop/src/components/twitchHelpers';
import {
  createTwitchPairingController,
  type TwitchPairingIpc,
} from '../../apps/suit-desktop/src/components/twitchPairingController';

function makeStatus(overrides: Partial<TwitchStatus> = {}): TwitchStatus {
  return {
    channel: '0zzyt0',
    clientId: 'abc1234567890',
    botLogin: 'quantum_bot',
    broadcaster: { state: 'disconnected' },
    bot: { state: 'disconnected' },
    chat: {
      state: 'stopped',
      failedMessages: 0,
      droppedReplies: 0,
    },
    live: false,
    ...overrides,
  };
}

describe('SQP-014 Twitch config, pairing and status helpers', () => {
  it('validates clientId and botLogin matching Rust SQP-004c rules', () => {
    expect(validateTwitchConfig('  Abc1234567890  ', '  @Quantum_Bot  ')).toEqual({
      ok: true,
      clientId: 'Abc1234567890',
      botLogin: 'quantum_bot',
    });

    expect(validateTwitchConfig('short', 'quantum_bot')).toEqual({
      ok: false,
      field: 'clientId',
      reason: 'invalidClientId',
    });

    expect(validateTwitchConfig('abc1234567-bad!', 'quantum_bot')).toEqual({
      ok: false,
      field: 'clientId',
      reason: 'invalidClientId',
    });

    expect(validateTwitchConfig('abc1234567890', 'bad-bot!')).toEqual({
      ok: false,
      field: 'botLogin',
      reason: 'invalidBotLogin',
    });

    expect(validateTwitchConfig('abc1234567890', '@0ZZYT0')).toEqual({
      ok: false,
      field: 'botLogin',
      reason: 'botMatchesChannel',
    });

    expect(validateBotLogin('  @New_Bot_2  ')).toEqual({ ok: true, botLogin: 'new_bot_2' });
    expect(validateBotLogin('0zzyt0')).toEqual({ ok: false, reason: 'botMatchesChannel' });
    expect(validateBotLogin('bad login')).toEqual({ ok: false, reason: 'invalidBotLogin' });
  });

  it('only accepts HTTPS Twitch hosts for Device Code activation links', () => {
    expect(isSafeTwitchActivationUrl('https://www.twitch.tv/activate?device-code=ABCD-1234')).toBe(
      true,
    );
    expect(isSafeTwitchActivationUrl('https://id.twitch.tv/oauth2/device')).toBe(true);
    expect(isSafeTwitchActivationUrl('http://www.twitch.tv/activate')).toBe(false);
    expect(isSafeTwitchActivationUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeTwitchActivationUrl('https://twitch.tv.example.com/activate')).toBe(false);
    expect(isSafeTwitchActivationUrl('not-a-url')).toBe(false);
  });

  it('maps structured Rust twitch_* IpcError details and real suit_core ErrorCodes', () => {
    expect(
      mapTwitchErrorKey({
        code: 'CONFLICT',
        message: 'expired',
        details: { twitchAuth: 'EXPIRED' },
      }),
    ).toBe('twitch.errors.expired');

    expect(
      mapTwitchErrorKey({
        code: 'INTERNAL',
        message: 'vault missing',
        details: { twitchAuth: 'STORAGE' },
      }),
    ).toBe('twitch.errors.storage');

    expect(
      mapTwitchErrorKey({
        code: 'CONFLICT',
        message: 'db still opening',
        details: { twitch: 'DATABASE_NOT_READY' },
      }),
    ).toBe('twitch.errors.databaseNotReady');

    expect(
      mapTwitchErrorKey({
        code: 'CONFLICT',
        message: 'bot mismatch',
        details: { twitch: 'BOT_MISMATCH', expected: 'new_bot', actual: 'old_bot' },
      }),
    ).toBe('twitch.errors.botMismatch');

    expect(
      mapTwitchErrorKey({
        code: 'CONFLICT',
        message: 'broadcaster renamed',
        details: { twitch: 'BROADCASTER_MISMATCH', expected: '0zzyt0', actual: 'renamed' },
      }),
    ).toBe('twitch.errors.broadcasterMismatch');

    expect(
      mapTwitchErrorKey({
        code: 'CONFLICT',
        message: 'not pairing',
        details: { twitch: 'NOT_PAIRING' },
      }),
    ).toBe('twitch.errors.notPairing');

    expect(
      mapTwitchErrorKey({
        code: 'CONFLICT',
        message: 'profile mismatch',
        details: { twitch: 'PROFILE_MISMATCH' },
      }),
    ).toBe('twitch.errors.profileMismatch');

    expect(
      mapTwitchErrorKey({
        code: 'INVALID_ARGUMENT',
        message: 'confirm first',
        details: { twitch: 'CONFIRMATION_REQUIRED' },
      }),
    ).toBe('twitch.errors.confirmationRequired');

    expect(
      mapTwitchErrorKey({
        code: 'INVALID_ARGUMENT',
        message: 'no previous bot',
        details: { twitchAuth: 'INVALID_CONFIGURATION' },
      }),
    ).toBe('twitch.errors.noPreviousBot');

    expect(
      mapTwitchErrorKey({
        code: 'INVALID_ARGUMENT',
        message: 'invalid',
        details: { field: 'botLogin' },
      }),
    ).toBe('twitch.errors.invalidBotLogin');

    expect(mapTwitchErrorKey({ code: 'INVALID_ARGUMENT', message: 'bad' })).toBe(
      'twitch.errors.invalidConfig',
    );
    expect(mapTwitchErrorKey({ code: 'INTERNAL', message: 'boom' })).toBe(
      'twitch.errors.unavailable',
    );
    // Bare CONFLICT without twitchAuth: 'BUSY' must NOT masquerade as busy.
    expect(mapTwitchErrorKey({ code: 'CONFLICT', message: 'other conflict' })).toBe(
      'twitch.errors.generic',
    );
  });

  it('formats countdowns and maps role/chat states to SUIT status badges', () => {
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(-5000)).toBe('00:00');
    expect(formatCountdown(90_001)).toBe('01:31');
    expect(formatCountdown(1_800_000)).toBe('30:00');

    expect(roleBadgeKind('checking')).toBe('standby');
    expect(roleBadgeKind('pending')).toBe('standby');
    expect(roleBadgeKind('connected')).toBe('online');
    expect(roleBadgeKind('unavailable')).toBe('error');
    expect(roleBadgeKind('disconnected')).toBe('offline');

    expect(chatBadgeKind('connected')).toBe('online');
    expect(chatBadgeKind('connecting')).toBe('standby');
    expect(chatBadgeKind('stopped')).toBe('offline');

    expect(streamLiveBadgeKind(true)).toBe('online');
    expect(streamLiveBadgeKind(false)).toBe('offline');
  });

  it('summarizes Home COMMS-01 Twitch telemetry across lifecycle states', () => {
    expect(summarizeTwitchLink(null, { code: 'IPC', message: 'fail' }).led).toBe('error');
    expect(summarizeTwitchLink(null, null).stateKey).toBe('twitch.roleState.checking');

    expect(
      summarizeTwitchLink(makeStatus({ configError: { code: 'CONFIG', message: 'corrupt' } }), null)
        .stateKey,
    ).toBe('twitch.summary.configError');

    expect(summarizeTwitchLink(makeStatus({ clientId: null, botLogin: null }), null).stateKey).toBe(
      'twitch.summary.notConfigured',
    );

    expect(
      summarizeTwitchLink(
        makeStatus({
          bot: { state: 'connected', login: 'quantum_bot' },
          chat: {
            state: 'connected',
            connectedAs: 'quantum_bot',
            failedMessages: 0,
            droppedReplies: 0,
          },
        }),
        null,
      ),
    ).toMatchObject({
      led: 'online',
      badge: 'online',
      stateKey: 'twitch.summary.chatConnected',
      hintParams: { channel: '0zzyt0', bot: 'quantum_bot' },
    });

    expect(
      summarizeTwitchLink(makeStatus({ broadcaster: { state: 'checking' } }), null).stateKey,
    ).toBe('twitch.roleState.checking');

    expect(
      summarizeTwitchLink(makeStatus({ bot: { state: 'connected', login: 'quantum_bot' } }), null)
        .stateKey,
    ).toBe('twitch.summary.botReady');

    expect(
      summarizeTwitchLink(makeStatus({ broadcaster: { state: 'unavailable' } }), null).led,
    ).toBe('error');

    const botMismatchStatus = makeStatus({
      bot: {
        state: 'connected',
        login: 'old_bot',
        error: {
          code: 'CONFLICT',
          message: 'mismatch',
          details: { twitch: 'BOT_MISMATCH', expected: 'quantum_bot', actual: 'old_bot' },
        },
      },
    });
    expect(isBotMismatch(botMismatchStatus.bot)).toBe(true);
    expect(summarizeTwitchLink(botMismatchStatus, null)).toMatchObject({
      led: 'error',
      badge: 'error',
      stateKey: 'twitch.summary.botMismatch',
      hintParams: { actual: 'old_bot', expected: 'quantum_bot' },
    });

    const broadcasterWarnStatus = makeStatus({
      broadcaster: {
        state: 'connected',
        login: 'renamed_host',
        error: {
          code: 'CONFLICT',
          message: 'renamed',
          details: { twitch: 'BROADCASTER_MISMATCH', expected: '0zzyt0', actual: 'renamed_host' },
        },
      },
      bot: { state: 'connected', login: 'quantum_bot' },
    });
    expect(isBroadcasterMismatch(broadcasterWarnStatus.broadcaster)).toBe(true);
    expect(summarizeTwitchLink(broadcasterWarnStatus, null)).toMatchObject({
      led: 'standby',
      badge: 'standby',
      stateKey: 'twitch.summary.broadcasterMismatch',
    });
  });
});

function createMockIpc(initial: TwitchStatus) {
  let current = initial;
  const activation: TwitchActivation = {
    userCode: 'SUIT-7742',
    url: 'https://www.twitch.tv/activate?device-code=SUIT-7742',
    expiresInMs: 600_000,
    pollAfterMs: 3500,
  };

  const getStatus = vi.fn(async () => current);
  const configure = vi.fn(async (clientId: string, botLogin: string) => {
    current = {
      ...current,
      clientId,
      botLogin,
      broadcaster: { state: 'disconnected' },
      bot: { state: 'disconnected' },
      chat: { ...current.chat, state: 'stopped', connectedAs: undefined },
    };
    return current;
  });
  const begin = vi.fn(async (role: 'broadcaster' | 'bot') => {
    current = { ...current, [role]: { state: 'pending' } };
    return activation;
  });
  const switchBot = vi.fn(async (botLogin: string, confirm: boolean) => {
    expect(confirm).toBe(true);
    current = {
      ...current,
      botLogin,
      bot: { state: 'pending' },
      chat: { ...current.chat, state: 'stopped', connectedAs: undefined },
    };
    return activation;
  });
  const poll = vi.fn(async (role: 'broadcaster' | 'bot'): Promise<TwitchPoll> => {
    const login = role === 'bot' ? (current.botLogin ?? 'quantum_bot') : '0zzyt0';
    current = { ...current, [role]: { state: 'connected', login } };
    return { state: 'connected', login };
  });
  const cancel = vi.fn(async (role: 'broadcaster' | 'bot') => {
    current = { ...current, [role]: { state: 'disconnected' } };
    return current;
  });
  const disconnect = vi.fn(async (role: 'broadcaster' | 'bot') => {
    current = {
      ...current,
      [role]: { state: 'disconnected' },
      ...(role === 'bot'
        ? { chat: { ...current.chat, state: 'stopped', connectedAs: undefined } }
        : {}),
    };
    return current;
  });

  const ipc: TwitchPairingIpc = {
    getStatus,
    configure,
    begin,
    poll,
    cancel,
    switchBot,
    disconnect,
  };

  return {
    ipc,
    mocks: { getStatus, configure, begin, poll, cancel, switchBot, disconnect },
    setCurrent: (next: TwitchStatus) => {
      current = next;
    },
  };
}

describe('SQP-019 app-level Twitch pairing lifecycle controller', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('preserves pending begin("bot") activation and single 3.5 s poll across unmount/remount navigation', async () => {
    vi.useFakeTimers();
    const { ipc, mocks } = createMockIpc(makeStatus());
    const controller = createTwitchPairingController(ipc);

    const listenerA = vi.fn();
    const unsubA = controller.subscribe(listenerA);
    await controller.refreshStatus();

    const started = await controller.begin('bot');
    expect(started).toBe(true);
    expect(controller.getSnapshot().activations.bot?.userCode).toBe('SUIT-7742');
    expect(controller.getSnapshot().status?.bot.state).toBe('pending');

    // Simulate navigating away from Settings (unmount) before the 3.5 s first poll.
    unsubA();
    await vi.advanceTimersByTimeAsync(1500);
    expect(mocks.poll).toHaveBeenCalledTimes(0);

    // Simulate returning to Settings (remount) and refreshing status while pending.
    const listenerB = vi.fn();
    const unsubB = controller.subscribe(listenerB);
    await controller.refreshStatus();
    expect(controller.getSnapshot().activations.bot?.userCode).toBe('SUIT-7742');
    expect(controller.getSnapshot().status?.bot.state).toBe('pending');

    // Complete remaining 2.0 s -> exactly ONE poll fires and clears the activation.
    await vi.advanceTimersByTimeAsync(2000);
    expect(mocks.poll).toHaveBeenCalledTimes(1);
    expect(mocks.poll).toHaveBeenCalledWith('bot');
    expect(controller.getSnapshot().activations.bot).toBeNull();
    expect(controller.getSnapshot().status?.bot.state).toBe('connected');

    // Advancing further never produces duplicate polls.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.poll).toHaveBeenCalledTimes(1);

    unsubB();
    controller.dispose();
  });

  it('preserves pending switchBot activation and single 3.5 s poll across navigation and retries', async () => {
    vi.useFakeTimers();
    const { ipc, mocks } = createMockIpc(
      makeStatus({
        bot: { state: 'connected', login: 'old_bot' },
        chat: {
          state: 'connected',
          connectedAs: 'old_bot',
          failedMessages: 0,
          droppedReplies: 0,
        },
      }),
    );

    // First poll returns pending with server retryInMs, second poll connects.
    mocks.poll
      .mockResolvedValueOnce({ state: 'pending', retryInMs: 4000 })
      .mockImplementationOnce(async () => {
        return { state: 'connected', login: 'new_bot' };
      });

    const controller = createTwitchPairingController(ipc);
    const unsub = controller.subscribe(() => undefined);
    await controller.refreshStatus();

    const outcome = await controller.switchBot('new_bot');
    expect(outcome).toEqual({ ok: true });
    expect(mocks.switchBot).toHaveBeenCalledWith('new_bot', true);
    expect(controller.getSnapshot().activations.bot?.userCode).toBe('SUIT-7742');
    expect(controller.getSnapshot().status?.chat.state).toBe('stopped');

    // Navigate away and back before first poll.
    unsub();
    await vi.advanceTimersByTimeAsync(2000);
    const unsubReturn = controller.subscribe(() => undefined);
    await controller.refreshStatus();
    expect(controller.getSnapshot().activations.bot?.userCode).toBe('SUIT-7742');

    // First poll fires at 3.5 s and stays pending for retryInMs (4.0 s).
    await vi.advanceTimersByTimeAsync(1500);
    expect(mocks.poll).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().activations.bot?.userCode).toBe('SUIT-7742');

    await vi.advanceTimersByTimeAsync(3999);
    expect(mocks.poll).toHaveBeenCalledTimes(1);

    // Second poll fires at +4.0 s and completes connection.
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.poll).toHaveBeenCalledTimes(2);
    expect(controller.getSnapshot().activations.bot).toBeNull();

    unsubReturn();
    controller.dispose();
  });

  it('cancels pending poll timers on explicit cancel and configure without stale polls', async () => {
    vi.useFakeTimers();
    const { ipc, mocks } = createMockIpc(makeStatus());
    const controller = createTwitchPairingController(ipc);
    await controller.refreshStatus();

    await controller.begin('bot');
    await vi.advanceTimersByTimeAsync(1500);
    await controller.cancel('bot');

    expect(mocks.cancel).toHaveBeenCalledWith('bot');
    expect(controller.getSnapshot().activations.bot).toBeNull();
    expect(controller.getSnapshot().status?.bot.state).toBe('disconnected');

    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.poll).toHaveBeenCalledTimes(0);

    // Re-configuring also cancels any pending pairing timer.
    await controller.begin('broadcaster');
    const saved = await controller.configure('newclientid1234', 'next_bot');
    expect(saved.ok).toBe(true);
    expect(controller.getSnapshot().activations.broadcaster).toBeNull();

    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.poll).toHaveBeenCalledTimes(0);

    controller.dispose();
  });

  it('ignores stale getStatus responses that resolve after begin("bot") started', async () => {
    vi.useFakeTimers();
    const { ipc, mocks } = createMockIpc(makeStatus());
    let resolveStaleStatus!: (status: TwitchStatus) => void;
    mocks.getStatus.mockImplementationOnce(
      () =>
        new Promise<TwitchStatus>((res) => {
          resolveStaleStatus = res;
        }),
    );

    const controller = createTwitchPairingController(ipc);
    const staleRefresh = controller.refreshStatus();

    // Start pairing while the older getStatus call is still in-flight.
    await controller.begin('bot');
    expect(controller.getSnapshot().activations.bot?.userCode).toBe('SUIT-7742');

    // Stale getStatus arrives claiming bot is still disconnected -> must NOT wipe activation/timer.
    resolveStaleStatus(makeStatus({ bot: { state: 'disconnected' } }));
    await staleRefresh;
    expect(controller.getSnapshot().activations.bot?.userCode).toBe('SUIT-7742');

    await vi.advanceTimersByTimeAsync(3500);
    expect(mocks.poll).toHaveBeenCalledTimes(1);

    controller.dispose();
  });

  it('keeps TwitchControlPanel and EarningSettingsPanel effects decoupled from i18n t()', () => {
    const twitchPanelSrc = readFileSync(
      resolve(process.cwd(), 'apps/suit-desktop/src/components/TwitchControlPanel.tsx'),
      'utf8',
    );
    const earningPanelSrc = readFileSync(
      resolve(process.cwd(), 'apps/suit-desktop/src/components/EarningSettingsPanel.tsx'),
      'utf8',
    );

    // Pairing timers must stay in the app-level controller, never torn down on unmount or language switch.
    expect(twitchPanelSrc).toContain('twitchPairingController');
    expect(twitchPanelSrc).not.toContain('stopPollingRole');
    expect(twitchPanelSrc).not.toMatch(
      /use(?:Effect|Callback)\([\s\S]*?,\s*\[[^\]]*\bt\b[^\]]*\]\)/,
    );
    expect(earningPanelSrc).not.toMatch(
      /use(?:Effect|Callback)\([\s\S]*?,\s*\[[^\]]*\bt\b[^\]]*\]\)/,
    );
  });

  it('distinguishes live, checking, unverified/error and real offline states (SQP-071)', () => {
    expect(streamStatusBadge(null)).toEqual({
      kind: 'offline',
      labelKey: 'twitch.streamOffline',
      pulse: false,
    });
    expect(
      streamStatusBadge(
        makeStatus({
          live: false,
          stream: { state: 'checking', eventsub: 'connecting' },
        }),
      ),
    ).toEqual({
      kind: 'standby',
      labelKey: 'twitch.streamChecking',
      pulse: true,
    });
    expect(
      streamStatusBadge(
        makeStatus({
          live: false,
          stream: {
            state: 'error',
            eventsub: 'unavailable',
            error: { code: 'INTERNAL', message: 'failed', details: { status: 503 } },
          },
        }),
      ),
    ).toEqual({
      kind: 'error',
      labelKey: 'twitch.streamUnverified',
      pulse: false,
    });
    expect(
      streamStatusBadge(
        makeStatus({
          live: true,
          stream: {
            state: 'live',
            eventsub: 'degraded',
            failedTopics: [{ topic: 'channel.hype_train.begin', status: 403, code: 'INTERNAL' }],
          },
        }),
      ),
    ).toEqual({
      kind: 'online',
      labelKey: 'twitch.streamLive',
      pulse: true,
    });

    expect(
      formatFailedTopics([
        { topic: 'channel.hype_train.begin', status: 403, code: 'INTERNAL' },
        { topic: 'channel.raid', code: 'INTEGRITY_ERROR', reason: 'eventsub_condition' },
        { topic: 'channel.cheer', code: 'INTERNAL' },
      ]),
    ).toBe('channel.hype_train.begin (403), channel.raid (eventsub_condition), channel.cheer');

    expect(
      formatWatcherErrorCode({ code: 'INTERNAL', message: 'fail', details: { status: 503 } }),
    ).toBe('HTTP 503');
    expect(
      formatWatcherErrorCode({
        code: 'INTEGRITY_ERROR',
        message: 'Invalid Twitch response',
        details: { twitch: 'INVALID_RESPONSE', reason: 'roster_truncated' },
      }),
    ).toBe('INTEGRITY_ERROR · roster_truncated');
    expect(
      formatWatcherErrorCode({
        code: 'CONFLICT',
        message: 'unauth',
        details: { twitchAuth: 'UNAUTHORIZED' },
      }),
    ).toBe('CONFLICT · UNAUTHORIZED');

    const link = summarizeTwitchLink(
      makeStatus({
        chat: {
          state: 'connected',
          connectedAs: 'quantum_bot',
          failedMessages: 0,
          droppedReplies: 0,
        },
        stream: {
          state: 'error',
          eventsub: 'unavailable',
          error: { code: 'INTERNAL', message: 'helix down', details: { status: 503 } },
        },
      }),
      null,
    );
    expect(link.led).toBe('error');
    expect(link.stateKey).toBe('twitch.summary.watcherError');
    expect(link.hintParams).toEqual({ channel: '0zzyt0', code: 'HTTP 503' });
  });
});
