import { describe, expect, it, vi } from 'vitest';
import { IdentityBindings, type IdentityBindingsRecord } from './identity-binding.js';
import { AuthSession, type CredentialStore, type StoredSession } from './session.js';
import { TwitchOAuth, type Identity } from './oauth.js';

const CLIENT = 'testpublicclient123';
const EXPECTED = { broadcaster: 'owner_test', bot: 'bot_test' };
const SCOPES = [
  'channel:read:subscriptions',
  'moderator:read:chatters',
  'moderator:read:followers',
];

function identity(login: string, userId: string): Identity {
  return { login, userId, scopes: SCOPES, expiresIn: 14400 };
}

function fixture() {
  let stored: IdentityBindingsRecord | null = null;
  const persist = vi.fn(async (record: IdentityBindingsRecord) => {
    stored = structuredClone(record);
  });
  const policy = () => new IdentityBindings(CLIENT, EXPECTED, stored, persist);
  return { policy, persist, stored: () => stored };
}

describe('QR-040 durable identity policy', () => {
  it('requires the expected login for the first binding and persists the ID', async () => {
    const f = fixture();
    const policy = f.policy();
    expect(await policy.accept('broadcaster', identity('wrong', '1'))).toBe(false);
    expect(f.persist).not.toHaveBeenCalled();
    expect(await policy.accept('broadcaster', identity('owner_test', '123'))).toBe(true);
    expect(f.stored()).toEqual({
      version: 1,
      clientId: CLIENT,
      broadcaster: '123',
      bot: null,
    });
  });

  it('accepts a rename after restart but rejects a recycled login', async () => {
    const f = fixture();
    await f.policy().accept('broadcaster', identity('owner_test', '123'));
    const restored = f.policy();
    expect(await restored.accept('broadcaster', identity('renamed_owner', '123'))).toBe(true);
    expect(await restored.accept('broadcaster', identity('owner_test', '999'))).toBe(false);
    expect(f.persist).toHaveBeenCalledTimes(1);
  });

  it('serializes competing role bindings and never assigns one ID to both roles', async () => {
    const f = fixture();
    const policy = f.policy();
    expect(
      await Promise.all([
        policy.accept('broadcaster', identity('owner_test', '123')),
        policy.accept('bot', identity('bot_test', '123')),
      ]),
    ).toEqual([true, false]);
    expect(await policy.accept('bot', identity('bot_test', '456'))).toBe(true);
    expect(await policy.accept('bot', identity('renamed_bot', '456'))).toBe(true);
    expect(await policy.accept('bot', identity('bot_test', '123'))).toBe(false);
  });

  it('fails closed on persistence failure and does not create an in-memory binding', async () => {
    const f = fixture();
    const policy = f.policy();
    f.persist.mockRejectedValueOnce(new Error('disk failure'));
    await expect(policy.accept('broadcaster', identity('owner_test', '123'))).rejects.toThrow(
      'disk failure',
    );
    expect(f.stored()).toBeNull();
    expect(await policy.accept('broadcaster', identity('renamed_owner', '123'))).toBe(false);
    expect(await policy.accept('broadcaster', identity('owner_test', '123'))).toBe(true);
  });

  it('rejects duplicate IDs, wrong client binding, and malformed stored IDs', () => {
    const record = { version: 1 as const, clientId: CLIENT, broadcaster: '123', bot: '456' };
    const persist = async () => undefined;
    for (const bad of [
      { ...record, bot: '123' },
      { ...record, clientId: 'differentclient' },
      { ...record, broadcaster: '0' },
      { ...record, bot: '456\n' },
    ]) {
      expect(() => new IdentityBindings(CLIENT, EXPECTED, bad, persist)).toThrow();
    }
  });
});

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function validation(login: string, userId: string) {
  return reply({
    client_id: CLIENT,
    login,
    user_id: userId,
    scopes: SCOPES,
    expires_in: 14400,
  });
}

function authFixture(legacy: StoredSession | null = null) {
  const f = fixture();
  let stored = legacy;
  let now = 0;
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
  const make = () => {
    const policy = f.policy();
    return new AuthSession(
      new TwitchOAuth(CLIENT, transport),
      'broadcaster',
      store,
      (id) => policy.accept('broadcaster', id),
      () => now,
    );
  };
  const authorize = async (auth: AuthSession, login: string, userId: string) => {
    transport.mockResolvedValueOnce(
      reply({ device_code: 'device-test', user_code: 'ABCDEFGH', expires_in: 1800, interval: 5 }),
    );
    await auth.start();
    now += 5000;
    transport
      .mockResolvedValueOnce(
        reply({
          access_token: 'test-access',
          refresh_token: 'test-refresh',
          expires_in: 14400,
          token_type: 'bearer',
        }),
      )
      .mockResolvedValueOnce(validation(login, userId));
    return auth.poll();
  };
  return { ...f, make, authorize, store, transport, advance: (ms: number) => (now += ms) };
}

const legacy: StoredSession = {
  identity: identity('owner_test', '123'),
  tokens: { access: 'legacy-access', refresh: 'legacy-refresh', expiresIn: 14400 },
};

describe('QR-040 session integration', () => {
  it('migrates a previously accepted encrypted session and validates a renamed account', async () => {
    const f = authFixture(legacy);
    const auth = f.make();
    f.transport.mockResolvedValueOnce(validation('renamed_owner', '123'));
    expect(await auth.restore()).toMatchObject({ state: 'connected', login: 'renamed_owner' });
    expect(f.stored()?.broadcaster).toBe('123');
    expect(auth.accessToken()).toBe('legacy-access');
    expect((await f.store.load())?.identity.login).toBe('renamed_owner');
  });

  it('retains the migrated identity when the legacy token is revoked', async () => {
    const f = authFixture(legacy);
    const auth = f.make();
    f.transport.mockResolvedValueOnce(reply({ message: 'invalid access token' }, 401));
    await expect(auth.restore()).rejects.toThrow('unauthorized');
    expect(await f.store.load()).toBeNull();
    expect(f.stored()?.broadcaster).toBe('123');
    const restarted = f.make();
    f.transport.mockResolvedValueOnce(
      reply({
        device_code: 'device-test',
        user_code: 'ABCDEFGH',
        expires_in: 1800,
        interval: 5,
      }),
    );
    await restarted.start();
    f.advance(5000);
    f.transport
      .mockResolvedValueOnce(
        reply({
          access_token: 'wrong-token',
          refresh_token: 'wrong-refresh',
          expires_in: 14400,
          token_type: 'bearer',
        }),
      )
      .mockResolvedValueOnce(validation('owner_test', '999'))
      .mockResolvedValueOnce(reply({}));
    await expect(restarted.poll()).rejects.toThrow('denied');
    expect(f.stored()?.broadcaster).toBe('123');
    expect(() => restarted.accessToken()).toThrow();
  });

  it('preserves the pin through disconnect and permits reauthorization after rename', async () => {
    const f = authFixture();
    const auth = f.make();
    await f.authorize(auth, 'owner_test', '123');
    f.transport.mockResolvedValueOnce(reply({}));
    await auth.disconnect();
    expect(await f.store.load()).toBeNull();
    expect(f.stored()?.broadcaster).toBe('123');
    expect(await f.authorize(f.make(), 'renamed_owner', '123')).toMatchObject({
      state: 'connected',
      login: 'renamed_owner',
    });
  });

  it('rejects a changed ID on periodic validation and preserves the original pin', async () => {
    const f = authFixture();
    const auth = f.make();
    await f.authorize(auth, 'owner_test', '123');
    f.advance(55 * 60000);
    f.transport.mockResolvedValueOnce(validation('owner_test', '999'));
    await expect(auth.maintain()).rejects.toThrow('denied');
    expect(f.stored()?.broadcaster).toBe('123');
    expect(() => auth.accessToken()).toThrow();
  });

  it('accepts a rename during refresh without changing the pin', async () => {
    const f = authFixture();
    const auth = f.make();
    await f.authorize(auth, 'owner_test', '123');
    f.advance(14400 * 1000);
    f.transport
      .mockResolvedValueOnce(
        reply({
          access_token: 'next-access',
          refresh_token: 'next-refresh',
          expires_in: 14400,
          token_type: 'bearer',
        }),
      )
      .mockResolvedValueOnce(validation('renamed_owner', '123'));
    await auth.refreshAfterExpiry('test-access');
    expect(auth.view()).toMatchObject({ state: 'connected', login: 'renamed_owner' });
    expect(auth.accessToken()).toBe('next-access');
    expect(f.stored()?.broadcaster).toBe('123');
  });

  it('blocks authorization after a legacy binding cannot be persisted', async () => {
    const f = authFixture(legacy);
    const auth = f.make();
    f.persist.mockRejectedValueOnce(new Error('storage failure'));
    await expect(auth.restore()).rejects.toThrow('storage failure');
    expect(f.transport).not.toHaveBeenCalled();
    await expect(auth.start()).rejects.toThrow('denied');
    await expect(auth.disconnect()).rejects.toThrow('full reset');
    expect(await f.store.load()).toEqual(legacy);
    expect(() => auth.accessToken()).toThrow();
  });
});
