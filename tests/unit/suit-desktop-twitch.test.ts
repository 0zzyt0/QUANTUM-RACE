import { describe, expect, it } from 'vitest';
import type { TwitchStatus } from '../../apps/suit-desktop/src/ipc';
import {
  chatBadgeKind,
  formatCountdown,
  isSafeTwitchActivationUrl,
  mapTwitchErrorKey,
  roleBadgeKind,
  summarizeTwitchLink,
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

  it('maps structured Rust twitch_* IpcError details to localized keys', () => {
    expect(
      mapTwitchErrorKey({
        code: 'AUTH',
        message: 'expired',
        details: { twitchAuth: 'EXPIRED' },
      }),
    ).toBe('twitch.errors.expired');

    expect(
      mapTwitchErrorKey({
        code: 'AUTH',
        message: 'vault missing',
        details: { twitchAuth: 'STORAGE' },
      }),
    ).toBe('twitch.errors.storage');

    expect(
      mapTwitchErrorKey({
        code: 'AUTH',
        message: 'wrong login',
        details: { twitchAuth: 'WRONG_ACCOUNT' },
      }),
    ).toBe('twitch.errors.wrongAccount');

    expect(
      mapTwitchErrorKey({
        code: 'PRECONDITION',
        message: 'connect bot first',
        details: { twitch: 'BOT_NOT_CONNECTED' },
      }),
    ).toBe('twitch.errors.botNotConnected');

    expect(
      mapTwitchErrorKey({
        code: 'VALIDATION',
        message: 'invalid',
        details: { field: 'botLogin' },
      }),
    ).toBe('twitch.errors.invalidBotLogin');

    expect(mapTwitchErrorKey({ code: 'UNKNOWN', message: 'boom' })).toBe('twitch.errors.generic');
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
  });
});
