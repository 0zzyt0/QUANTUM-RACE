/**
 * QR-018: the desktop NOVA runtime. The pairing key stays in MAIN (sealed on
 * disk, never in what the renderer gets back), the commentator listens with the
 * HUD scope only, and lines go to 127.0.0.1 with the key.
 */
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type * as NodeFs from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fsFail = vi.hoisted(() => ({ on: false }));
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof NodeFs>();
  return {
    ...fs,
    writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
      if (fsFail.on && String(args[0]).endsWith('nova.json')) throw new Error('EROFS');
      return fs.writeFileSync(...args);
    },
  };
});
import { DEFAULT_NOVA_SETTINGS } from '@quantum-race/nova-connector';
import { SessionHub, type Scope } from '@quantum-race/overlay-server';
import { NovaRuntime, type KeySealer } from '../../apps/desktop/src/main/nova';

const KEY = 'n0va-pairing-key-' + 'x'.repeat(26);

const sealer = (available: boolean): KeySealer => ({
  available: () => available,
  seal: (k) => Buffer.from(k).reverse().toString('base64'),
  unseal: (s) => Buffer.from(s, 'base64').reverse().toString(),
});

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function setup(encryption = true) {
  const dir = mkdtempSync(join(tmpdir(), 'qr-nova-'));
  const hub = new SessionHub({});
  const scopes: Scope[] = [];
  const subscribe = hub.subscribe.bind(hub);
  hub.subscribe = (scope, listener) => {
    scopes.push(scope);
    return subscribe(scope, listener);
  };
  const rt = new NovaRuntime(dir, hub, sealer(encryption), 'es');
  cleanups.push(() => {
    rt.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, rt, scopes };
}

async function fakeNova() {
  const seen: Array<{ auth?: string; host?: string; url?: string; body: string }> = [];
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      seen.push({ auth: req.headers.authorization, host: req.headers.host, url: req.url, body });
      const ok = req.headers.authorization === `Bearer ${KEY}`;
      res
        .writeHead(ok ? (req.url === '/quiz/v1/decir' ? 202 : 200) : 401, {
          'Content-Type': 'application/json',
        })
        .end(
          JSON.stringify(
            !ok
              ? { ok: false }
              : req.url === '/quiz/v1/estado'
                ? { ok: true, protocolo: 1, app: 'NOVA AI', version: 'test', hablando: false }
                : { ok: true },
          ),
        );
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  cleanups.push(() => new Promise<void>((r) => server.close(() => r())));
  return { port, seen };
}

describe('QR-018 desktop NOVA runtime', () => {
  it('listens to the shared session with the HUD scope only', () => {
    const { rt, scopes } = setup();
    rt.start();
    expect(scopes).toEqual(['hud']);
  });

  it('starts disabled with defaults in the app language and no key', () => {
    const { rt } = setup();
    const info = rt.info();
    expect(info.settings).toEqual({ ...DEFAULT_NOVA_SETTINGS, lang: 'es' });
    expect(info.keySet).toBe(false);
    expect(info.status.connection).toBe('disabled');
  });

  it('stores the key sealed in an owner-only file and never returns it', async () => {
    const { dir, rt } = setup(true);
    const info = await rt.setKey(KEY);
    expect(info.keySet).toBe(true);
    expect(info.keyProtected).toBe(true);
    expect(JSON.stringify(info)).not.toContain(KEY);
    const file = readFileSync(join(dir, 'nova.json'), 'utf8');
    expect(file).not.toContain(KEY);
    expect(file).toContain('"ss1:');
    if (process.platform !== 'win32')
      expect(statSync(join(dir, 'nova.json')).mode & 0o777).toBe(0o600);
    // A fresh runtime (app restart) can still use it.
    const again = new NovaRuntime(dir, new SessionHub({}), sealer(true), 'en');
    expect(again.info().keySet).toBe(true);
    expect(again.info().settings.lang).toBe('es');
  });

  it('without secure storage the key is session-only and never written (QR-038)', async () => {
    const { dir, rt } = setup(false);
    const info = await rt.setKey(KEY);
    expect(info).toMatchObject({ keySet: true, keyProtected: false, keySessionOnly: true });
    expect(JSON.stringify(info)).not.toContain(KEY);
    expect(readFileSync(join(dir, 'nova.json'), 'utf8')).not.toContain(KEY);
    // After a restart the key is gone: it has to be pasted again.
    const again = new NovaRuntime(dir, new SessionHub({}), sealer(false), 'es');
    expect(again.info().keySet).toBe(false);
  });

  it('a plain-text key left by an older build is sealed or removed on load', async () => {
    for (const secure of [true, false]) {
      const dir = mkdtempSync(join(tmpdir(), 'qr-nova-old-'));
      cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
      writeFileSync(
        join(dir, 'nova.json'),
        JSON.stringify({ settings: DEFAULT_NOVA_SETTINGS, key: `plain:${KEY}` }),
      );
      const rt = new NovaRuntime(dir, new SessionHub({}), sealer(secure), 'es');
      expect(readFileSync(join(dir, 'nova.json'), 'utf8')).not.toContain(KEY);
      expect(rt.info()).toMatchObject({
        keySet: true,
        keyProtected: secure,
        keySessionOnly: !secure,
        keyIssue: 'rotate', // it was readable on disk: create a new one in NOVA
      });
    }
  });

  it('QR-038 N3: a sealed record is never opened without secure storage', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qr-nova-weak-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    // A record sealed by an older build (possibly with Linux basic_text).
    const sealed = `ss1:${Buffer.from(KEY).reverse().toString('base64')}`;
    writeFileSync(
      join(dir, 'nova.json'),
      JSON.stringify({ settings: DEFAULT_NOVA_SETTINGS, key: sealed }),
    );
    let unsealCalls = 0;
    const weak: KeySealer = {
      ...sealer(false),
      unseal: (x) => (unsealCalls++, sealer(false).unseal(x)),
    };
    const rt = new NovaRuntime(dir, new SessionHub({}), weak, 'es');
    expect(unsealCalls).toBe(0);
    expect(rt.info()).toMatchObject({
      keySet: false,
      keyProtected: false,
      keyIssue: 'weak_removed',
    });
    expect(readFileSync(join(dir, 'nova.json'), 'utf8')).not.toContain('ss1:');
    expect((await rt.test('x')).outcome).toBe('offline');
  });

  it('QR-038 N3: a key sealed elsewhere is reported unusable, not protected', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qr-nova-foreign-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(
      join(dir, 'nova.json'),
      JSON.stringify({ settings: DEFAULT_NOVA_SETTINGS, key: 'ss1:AAAA' }),
    );
    const foreign: KeySealer = {
      ...sealer(true),
      unseal: () => {
        throw new Error('cannot decrypt');
      },
    };
    const rt = new NovaRuntime(dir, new SessionHub({}), foreign, 'es');
    expect(rt.info()).toMatchObject({ keyProtected: false, keyIssue: 'unusable' });
  });

  it('QR-038 N3: a failed migration write neither crashes nor reports protection', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qr-nova-ro-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(
      join(dir, 'nova.json'),
      JSON.stringify({ settings: DEFAULT_NOVA_SETTINGS, key: `plain:${KEY}` }),
    );
    fsFail.on = true; // every rewrite of nova.json fails (disk full, read-only…)
    try {
      const rt = new NovaRuntime(dir, new SessionHub({}), sealer(true), 'es');
      expect(rt.info()).toMatchObject({
        keySet: true,
        keyProtected: false,
        keySessionOnly: true,
        keyIssue: 'plain_left_on_disk',
      });
      // A later save failure leaves memory unchanged and surfaces as an error.
      await expect(rt.setKey(KEY)).rejects.toThrow(/EROFS/);
      expect(rt.info()).toMatchObject({ keySessionOnly: true, keyIssue: 'plain_left_on_disk' });
    } finally {
      fsFail.on = false;
    }
  });

  it('«Probar voz» reaches NOVA on 127.0.0.1 with the key; without a key nothing is sent', async () => {
    const nova = await fakeNova();
    const { rt } = setup();
    await rt.save({ ...DEFAULT_NOVA_SETTINGS, enabled: true, port: nova.port });
    expect((await rt.test('Prueba')).outcome).toBe('offline'); // no key yet
    expect(nova.seen.filter((s) => s.url === '/quiz/v1/decir')).toHaveLength(0);

    await rt.setKey(KEY);
    expect(rt.info().status.connection).toBe('online');
    expect((await rt.test('Prueba')).outcome).toBe('queued');
    const said = nova.seen.filter((s) => s.url === '/quiz/v1/decir');
    expect(said).toHaveLength(1);
    expect(said[0]!.auth).toBe(`Bearer ${KEY}`);
    expect(said[0]!.host).toBe(`127.0.0.1:${nova.port}`);
    expect(JSON.parse(said[0]!.body)).toMatchObject({ v: 1, tipo: 'prueba', texto: 'Prueba' });

    await rt.clearKey();
    expect((await rt.test('Prueba')).outcome).toBe('offline');
    expect(nova.seen.filter((s) => s.url === '/quiz/v1/decir')).toHaveLength(1);
  });

  it('a wrong key is reported as unauthorized', async () => {
    const nova = await fakeNova();
    const { rt } = setup();
    await rt.save({ ...DEFAULT_NOVA_SETTINGS, enabled: true, port: nova.port });
    await rt.setKey('wrong-key-' + 'y'.repeat(20));
    expect(rt.info().status.connection).toBe('unauthorized');
  });
});
