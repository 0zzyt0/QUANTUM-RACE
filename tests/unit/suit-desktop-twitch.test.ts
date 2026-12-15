import { describe, expect, it } from 'vitest';
import type { TwitchStatus } from '../../apps/suit-desktop/src/ipc';
import {
  chatBadgeKind,
  formatCountdown,
  isBotMismatch,
  isBroadcasterMismatch,
  isSafeTwitchActivationUrl,
  mapTwitchErrorKey,
  roleBadgeKind,
  streamLiveBadgeKind,
  summarizeTwitchLink,
  validateBotLogin,
  validateTwitchConfig,
} from '../../apps/suit-desktop/src/components/twitchHelpers';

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
