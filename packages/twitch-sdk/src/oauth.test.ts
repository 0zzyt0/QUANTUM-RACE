import { describe, expect, it, vi } from 'vitest';
import { TwitchOAuth } from './oauth.js';
import { AuthSession, type CredentialStore, type StoredSession } from './session.js';

const CLIENT = 'testpublicclient123';
const grant = {
  device_code: 'private-test-device',
  user_code: 'ABCDEFGH',
  expires_in: 1800,
  interval: 5,
  verification_uri: 'https://untrusted.invalid',
};
const pair = {
  access_token: 'test-access',
  refresh_token: 'test-refresh',
  expires_in: 14400,
  token_type: 'bearer',
};
const identity = {
  client_id: CLIENT,
  login: 'test_broadcaster',
  user_id: '12345',
  scopes: [
    'channel:read:subscriptions',
    'moderator:read:chatters',
    'moderator:read:followers',
  ],
  expires_in: 14400,
};

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function setup() {
  let now = 0;
  let stored: StoredSession | null = null;
  const transport = vi.fn<typeof fetch>();
  const store: CredentialStore = {
    load: async () => stored,
    save: async (value) => {
      stored = structuredClone(value);
    },
    clear: async () => {
      stored = null;
    },
  };
  const oauth = new TwitchOAuth(CLIENT, transport);
  const auth = new AuthSession(
    oauth,
    'broadcaster',
    store,
    (id) => id.login === 'test_broadcaster',
    () => now,
  );
  return { auth, oauth, transport, store, advance: (ms: number) => (now += ms) };
}

async function connect(s: ReturnType<typeof setup>) {
  s.transport.mockResolvedValueOnce(reply(grant));
  await s.auth.start();
  s.advance(5000);
  s.transport.mockResolvedValueOnce(reply(pair)).mockResolvedValueOnce(reply(identity));
  await s.auth.poll();
}

describe('Twitch public-client OAuth (mock transport; no real account)', () => {
  it('uses the fixed Twitch origin and exposes only the public activation code', async () => {
    const s = setup();
    s.transport.mockResolvedValueOnce(reply(grant));
    const view = await s.auth.start();
    expect(view).toEqual({
      state: 'pending',
      code: 'ABCDEFGH',
      url: 'https://www.twitch.tv/activate?public=true&device-code=ABCDEFGH',
      expiresInMs: 1800000,
    });
    expect(s.transport).toHaveBeenCalledTimes(1);
    expect(s.transport.mock.calls[0]?.[0]).toBe('https://id.twitch.tv/oauth2/device');
    const request = s.transport.mock.calls[0]?.[1];
    expect(request?.redirect).toBe('error');
    expect(String(request?.body)).not.toContain('client_secret');
    expect(String(request?.body)).toContain('channel%3Aread%3Asubscriptions');
    await s.auth.poll();
    expect(s.transport).toHaveBeenCalledTimes(1);
  });

  it('honors pending and slow-down intervals', async () => {
    const s = setup();
    s.transport.mockResolvedValueOnce(reply(grant));
    await s.auth.start();
    s.advance(5000);
    s.transport.mockResolvedValueOnce(reply({ message: 'authorization_pending' }, 400));
    await s.auth.poll();
    s.advance(5000);
    s.transport.mockResolvedValueOnce(reply({ message: 'slow_down' }, 400));
    await s.auth.poll();
    s.advance(5000);
    await s.auth.poll();
    expect(s.transport).toHaveBeenCalledTimes(3);
    s.advance(5000);
    s.transport.mockResolvedValueOnce(reply(pair)).mockResolvedValueOnce(reply(identity));
    expect(await s.auth.poll()).toMatchObject({ state: 'connected', login: 'test_broadcaster' });
    expect(JSON.stringify(s.auth.view())).not.toContain('test-access');
    expect(JSON.stringify(s.auth.view())).not.toContain('test-refresh');
  });

  it('expires and cancels pending authorization', async () => {
    const s = setup();
    s.transport.mockResolvedValueOnce(reply(grant));
    await s.auth.start();
    s.advance(1800000);
    await expect(s.auth.poll()).rejects.toThrow('expired');
    s.transport.mockResolvedValueOnce(reply(grant));
    await s.auth.start();
    await s.auth.cancel();
    expect(s.auth.view()).toEqual({ state: 'disconnected' });
    expect(s.transport).toHaveBeenCalledTimes(2);
  });

  it('rejects the wrong client, insufficient scopes and wrong account', async () => {
    const s = setup();
    for (const bad of [
      { ...identity, client_id: 'other' },
      { ...identity, scopes: [] },
      { ...identity, login: 'wrong_account' },
    ]) {
      s.transport.mockResolvedValueOnce(reply(grant));
      await s.auth.start();
      s.advance(5000);
      s.transport
        .mockResolvedValueOnce(reply(pair))
        .mockResolvedValueOnce(reply(bad))
        .mockResolvedValueOnce(reply({}));
      await expect(s.auth.poll()).rejects.toThrow();
      expect(await s.store.load()).toBeNull();
      expect(() => s.auth.accessToken()).toThrow();
    }
  });

  it('validates at startup and invalidates revoked sessions without refreshing', async () => {
    const s = setup();
    await connect(s);
    s.transport.mockResolvedValueOnce(reply(identity));
    expect(await s.auth.restore()).toMatchObject({ state: 'connected' });
    s.advance(55 * 60000);
    s.transport.mockResolvedValueOnce(reply({ message: 'invalid access token' }, 401));
    await expect(s.auth.maintain()).rejects.toThrow('unauthorized');
    expect(await s.store.load()).toBeNull();
    expect(() => s.auth.accessToken()).toThrow();
    expect(s.transport).toHaveBeenCalledTimes(5);
  });

  it('serializes refresh rotation and persists the new pair once', async () => {
    const s = setup();
    await connect(s);
    s.transport
      .mockResolvedValueOnce(reply({ ...pair, access_token: 'next', refresh_token: 'rotated' }))
      .mockResolvedValueOnce(reply(identity));
    s.advance(14400 * 1000);
    await Promise.all([
      s.auth.refreshAfterExpiry('test-access'),
      s.auth.refreshAfterExpiry('test-access'),
    ]);
    expect(s.auth.accessToken()).toBe('next');
    expect((await s.store.load())?.tokens.refresh).toBe('rotated');
    expect(s.transport).toHaveBeenCalledTimes(5);
  });

  it('fails closed on network errors and clears local state before revocation', async () => {
    const s = setup();
    await connect(s);
    s.advance(55 * 60000);
    s.transport.mockRejectedValueOnce(new Error('secret must not leak'));
    await expect(s.auth.maintain()).rejects.toThrow('network');
    expect(() => s.auth.accessToken()).toThrow();
    s.transport.mockRejectedValueOnce(new Error('network failure'));
    await expect(s.auth.disconnect()).rejects.toThrow('network');
    expect(await s.store.load()).toBeNull();
    expect(s.auth.view()).toEqual({ state: 'disconnected' });
  });
});
