/**
 * QR-043: simplified giveaway — open, autopilot (chat evidence, automatic
 * cutoff), launch with the same verified draw, roster, banner and image checks.
 * Times sit in 2024 so the committed beacon round is the real fixture 5000000.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  activateProductionWallet,
  previewWalletTransition,
} from '../../apps/desktop/src/main/wallet-transition.js';
import beacons from '../fixtures/quicknet-beacons.json';
import {
  DEMO_REF,
  QUICKNET,
  commitWithChatEvidence,
  commitmentChatText,
  finalizeDraw,
  getChatPublications,
  getCommitment,
  lockWithSnapshot,
  recordChatPublication,
  roundReleaseUnixMs,
  selfCheckEnvelope,
  verifyBeacon,
  type SeedVault,
} from '@quantum-race/giveaway-engine';
import {
  redeemTickets,
  getSeason,
  getWalletBalance,
  recordWalletMovement,
  moveWalletParticipation,
  previewFinalizedTicketSettlement,
  recoverFinalizedSurplusToWallet,
  getTicketBalance,
} from '@quantum-race/ticket-engine';
import { recordQp, upsertViewer } from '@quantum-race/quantum-economy';
import { getActiveConfig, saveConfig, type Db } from '@quantum-race/database';
import {
  BannerHub,
  SessionHub,
  startOverlayServer,
  type OverlayServer,
} from '@quantum-race/overlay-server';
import { DEFAULT_BANNER_TEMPLATE, parseZonedLocal } from '@quantum-race/shared';
import {
  autopilotStep,
  cancelOrPostponeActive,
  cancelScheduled,
  rescheduleScheduled,
  bannerInput,
  latestSimpleSeasonId,
  openSimpleGiveaway,
  roster,
  rosterCsv,
  updateBanner,
  validateDates,
  type AutopilotDeps,
} from '../../apps/desktop/src/main/simple-giveaway';
import { ImageRejected, inspectImage } from '../../apps/desktop/src/main/banner-image';
import { memoryDb } from '../helpers/db.js';

const ROUND = 5_000_000n;
const RELEASE = Number(roundReleaseUnixMs(ROUND));
const DRAW = RELEASE - 1;
const CUTOFF = DRAW - 3_600_000;
const OPENS = CUTOFF - 10 * 86_400_000;
const DURING = CUTOFF - 86_400_000;
const IMG = 'a'.repeat(64) + '.png';

const vault: SeedVault = {
  seal: (s) => `test:${s.toString('hex')}`,
  unseal: (x) => Buffer.from(x.slice(5), 'hex'),
};
const real = beacons.rounds.find((r) => BigInt(r.round) === ROUND)!;
const beacon = () =>
  verifyBeacon(
    {
      chainHash: QUICKNET.chainHash,
      round: String(real.round),
      randomness: real.randomness,
      signature: real.signature,
    },
    ROUND,
  );

let cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

function open(db: Db, at = OPENS) {
  return openSimpleGiveaway(
    db,
    vault,
    {
      name: 'Sorteo de febrero',
      prize: { name: 'Aurora MR', description: 'Starter ship', value: '', instructions: '' },
      opensAt: at,
      cutoffAt: CUTOFF,
      drawAt: DRAW,
      template: DEFAULT_BANNER_TEMPLATE,
      image: { id: IMG, width: 800, height: 450 },
    },
    at,
  );
}

function entries(db: Db, seasonId: number, tickets: number[]) {
  const config = getActiveConfig(db, DURING);
  tickets.forEach((n, i) => {
    const v = upsertViewer(
      db,
      {
        twitchUserId: String(200 + i),
        login: `pilot${i}`,
        displayName: i === 0 ? '=cmd|calc' : `Pilot${i}`,
        isFollower: false,
      },
      OPENS,
    );
    recordQp(db, {
      eventId: `q${i}`,
      userId: v.id,
      kind: 'giveaway',
      amount: n * 1000,
      source: 'demo',
      ruleVersion: 1,
      actor: 't',
      at: DURING,
    });
    redeemTickets(db, config, {
      eventId: `r${i}`,
      userId: v.id,
      seasonId,
      count: n,
      actor: 'chat',
      at: DURING,
    });
  });
}

function deps(db: Db, clock: { t: number }, publish?: AutopilotDeps['publish']): AutopilotDeps {
  return {
    run: async (work) => work(db),
    chatScope: () => 'bot-scope',
    publish:
      publish ??
      (async (_text, intent) =>
        intent.stillValid(db)
          ? { ok: true, ref: `twitch-chat:42:${'m'.repeat(8)}-${clock.t}`, at: clock.t }
          : { ok: false, reason: 'stale' }),
    vault,
    now: () => clock.t,
  };
}

describe('QR-043 calendar values (Europe/Madrid)', () => {
  it('parses a normal time and refuses invalid, missing and doubled times', () => {
    expect(parseZonedLocal('2026-12-31T21:00', 'Europe/Madrid')).toEqual({
      ok: true,
      utc: Date.UTC(2026, 11, 31, 20, 0),
    });
    expect(parseZonedLocal('2026-07-15T21:00', 'Europe/Madrid')).toEqual({
      ok: true,
      utc: Date.UTC(2026, 6, 15, 19, 0),
    });
    expect(parseZonedLocal('2027-03-28T02:30', 'Europe/Madrid')).toEqual({
      ok: false,
      reason: 'nonexistent',
    });
    expect(parseZonedLocal('2026-10-25T02:30', 'Europe/Madrid')).toEqual({
      ok: false,
      reason: 'ambiguous',
    });
    for (const bad of ['2026-02-30T10:00', '2026-13-01T10:00', '2026-12-01 10:00', '', 'x']) {
      expect(parseZonedLocal(bad, 'Europe/Madrid')).toMatchObject({ ok: false, reason: 'format' });
    }
  });

  it('dates: cutoff ≥ 15 min ahead, draw ≥ 2 min after cutoff, bounded', () => {
    const now = Date.UTC(2026, 11, 7, 12);
    expect(() => validateDates(now, now, now + 10 * 60_000, now + 3_600_000)).toThrow(/too_soon/);
    expect(() => validateDates(now, now, now + 3_600_000, now + 3_600_000 + 60_000)).toThrow(
      /before_cutoff/,
    );
    expect(() => validateDates(now, now, now + 200 * 86_400_000, now + 201 * 86_400_000)).toThrow(
      /too_far/,
    );
    expect(() => validateDates(now, now, now + 3_600_000, now + 9 * 86_400_000)).toThrow(/too_far/);
    expect(() => validateDates(now, now, now + 3_600_000, now + 3_720_000)).not.toThrow();
  });
});

describe('QR-043 prize image checks', () => {
  const pngHeader = (w: number, h: number) => {
    const b = Buffer.alloc(40);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
    b.writeUInt32BE(13, 8);
    b.write('IHDR', 12, 'latin1');
    b.writeUInt32BE(w, 16);
    b.writeUInt32BE(h, 20);
    return b;
  };
  const jpegHeader = (w: number, h: number) =>
    Buffer.from([
      0xff,
      0xd8,
      0xff,
      0xe0,
      0x00,
      0x04,
      0x00,
      0x00,
      0xff,
      0xc0,
      0x00,
      0x11,
      0x08,
      (h >> 8) & 255,
      h & 255,
      (w >> 8) & 255,
      w & 255,
      3,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
    ]);
  const webpX = (w: number, h: number) => {
    const b = Buffer.alloc(32);
    b.write('RIFF', 0, 'latin1');
    b.write('WEBP', 8, 'latin1');
    b.write('VP8X', 12, 'latin1');
    b.writeUIntLE(w - 1, 24, 3);
    b.writeUIntLE(h - 1, 27, 3);
    return b;
  };
  it('accepts real PNG, JPEG and WebP headers with their dimensions', () => {
    expect(inspectImage(pngHeader(1920, 1080))).toEqual({ kind: 'png', width: 1920, height: 1080 });
    expect(inspectImage(jpegHeader(800, 600))).toEqual({ kind: 'jpg', width: 800, height: 600 });
    expect(inspectImage(webpX(640, 360))).toEqual({ kind: 'webp', width: 640, height: 360 });
  });
  it('refuses SVG, HTML, scripts, empty, oversized and absurd dimensions', () => {
    const reason = (b: Buffer) => {
      try {
        inspectImage(b);
        return 'accepted';
      } catch (e) {
        return e instanceof ImageRejected ? e.reason : 'other';
      }
    };
    expect(reason(Buffer.from('<svg onload="alert(1)"></svg>'))).toBe('format');
    expect(reason(Buffer.from('<!doctype html><script>x</script>'))).toBe('format');
    expect(reason(Buffer.from('MZ\x90\x00 executable'))).toBe('format');
    expect(reason(Buffer.alloc(0))).toBe('size');
    expect(reason(Buffer.alloc(9 * 1024 * 1024))).toBe('size');
    expect(reason(pngHeader(100_000, 10))).toBe('dimensions');
    expect(reason(pngHeader(8, 8))).toBe('dimensions');
    expect(reason(jpegHeader(800, 600).subarray(0, 12))).toBe('format'); // truncated
  });
});

describe('QR-058 schedule management', () => {
  it('reschedules an unpublished draft and cancels without a commitment', async () => {
    const { db } = await memoryDb('demo');
    const s = openSimpleGiveaway(
      db,
      vault,
      {
        name: 'Scheduled',
        prize: { name: 'Prize', description: '', value: '', instructions: '' },
        opensAt: OPENS + 3_600_000,
        cutoffAt: CUTOFF,
        drawAt: DRAW,
        template: DEFAULT_BANNER_TEMPLATE,
        image: null,
      },
      OPENS,
    );
    const dates = { opensAt: OPENS + 7_200_000, cutoffAt: CUTOFF, drawAt: DRAW };
    expect(rescheduleScheduled(db, s.id, dates, 'new date', OPENS + 1).opensAt).toBe(dates.opensAt);
    expect(cancelScheduled(db, s.id, 'cancel draft', OPENS + 2).state).toBe('CANCELLED');
    expect(getCommitment(db, s.id)).toBeNull();
    expect(bannerInput(db, OPENS + 3)?.visible).toBe(false);
  });

  it('postpones a committed giveaway without changing its original commitment', async () => {
    const { db } = await memoryDb('demo');
    const s = open(db);
    const c = getCommitment(db, s.id);
    entries(db, s.id, [3, 1]);
    const now = DURING;
    const dates = { opensAt: now + 3_600_000, cutoffAt: CUTOFF, drawAt: DRAW };
    const r = cancelOrPostponeActive(db, vault, s.id, 'postpone', dates, now);
    expect(getSeason(db, s.id).state).toBe('CANCELLED');
    expect(getCommitment(db, s.id)).toEqual(c);
    expect(getSeason(db, r.replacementId!).state).toBe('DRAFT');
    expect(getCommitment(db, r.replacementId!)).toBeNull();
    await autopilotStep(deps(db, { t: dates.opensAt }));
    expect(roster(db, r.replacementId!, dates.opensAt).totalDrawTickets).toBe('0');
    expect(
      db.$client.prepare('SELECT SUM(amount) AS total FROM ticket_wallet_transactions').get(),
    ).toEqual({ total: 4 });
  });
});

describe('QR-043 simple giveaway flow', () => {
  it('opening creates an OPEN season with its commitment; a second one is refused', async () => {
    const { db } = await memoryDb('demo');
    const s = open(db);
    expect(s.state).toBe('OPEN');
    expect(getCommitment(db, s.id)).not.toBeNull();
    expect(latestSimpleSeasonId(db)).toBe(s.id);
    expect(() => open(db, OPENS + 1)).toThrow(/already running/);
  });

  it.each(['demo', 'production'] as const)(
    'QR-065 %s consumes only capped weights and refunds the surplus once on repeated finalization',
    async (mode) => {
      const { db } = await memoryDb(mode);
      if (mode === 'production') {
        const dir = mkdtempSync(join(tmpdir(), 'wallet-final-'));
        cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
        const p = previewWalletTransition(db, OPENS - 2);
        if (p.state !== 'ready') throw new Error(p.state);
        await activateProductionWallet(db, dir, p.digest, () => OPENS - 2);
      }
      const config = getActiveConfig(db, OPENS - 2);
      const { version: _version, ...rules } = config;
      saveConfig(
        db,
        { ...rules, tickets: { ...rules.tickets, maxTicketsPerSeason: 3 } },
        'owner',
        OPENS - 1,
      );
      const seasonId = open(db).id;
      const ids = [8, 2].map((count, index) => {
        const userId = upsertViewer(
          db,
          {
            twitchUserId: String(301 + index),
            login: 'pilot' + index,
            displayName: 'Pilot' + index,
          },
          OPENS,
        ).id;
        const base = { userId, actor: 'owner', at: DURING };
        recordWalletMovement(db, {
          ...base,
          eventId: 'fund-' + index,
          amount: count,
          source: 'admin_adjustment',
        });
        moveWalletParticipation(db, {
          ...base,
          eventId: 'participate-' + index,
          seasonId,
          count,
          direction: 'reserve',
        });
        return userId;
      });
      await autopilotStep(deps(db, { t: DURING + 1 }));
      await autopilotStep(deps(db, { t: CUTOFF + 1 }));
      expect(getSeason(db, seasonId).state).toBe('DRAW_COMMITTED');
      expect(ids.map((id) => getWalletBalance(db, id))).toEqual([0, 0]);
      const input = { seasonId, actor: 'owner', at: RELEASE + 5000, beacon: beacon() };
      const result = finalizeDraw(db, vault, input);
      selfCheckEnvelope(result.envelope);
      expect(finalizeDraw(db, vault, input).replayed).toBe(true);
      expect(previewFinalizedTicketSettlement(db, seasonId)).toMatchObject([
        { held: 8, consumed: 3, credited: 5, remaining: 0 },
        { held: 2, consumed: 2, credited: 0, remaining: 0 },
      ]);
      expect(recoverFinalizedSurplusToWallet(db, seasonId, RELEASE + 6000)).toEqual({
        viewers: 0,
        tickets: 0,
      });
      expect(ids.map((id) => getWalletBalance(db, id))).toEqual([5, 0]);
      expect(ids.map((id) => getTicketBalance(db, id, seasonId).tickets)).toEqual([8, 2]);
    },
  );

  it('DEMO: autopilot records local evidence, closes at the cutoff and gets ready; launch draws once', async () => {
    const { db } = await memoryDb('demo');
    const s = open(db);
    entries(db, s.id, [50, 25, 1]);
    const clock = { t: OPENS + 1000 };
    const publish = async () => {
      throw new Error('demo must never post in chat');
    };
    await autopilotStep(deps(db, clock, publish));
    expect(getChatPublications(db, s.id)).toEqual([
      { kind: 'chat_commitment', ref: DEMO_REF, at: OPENS + 1000 },
    ]);
    // Before the cutoff nothing else happens.
    clock.t = CUTOFF - 1;
    await autopilotStep(deps(db, clock, publish));
    expect(getSeason(db, s.id).state).toBe('OPEN');
    // At the cutoff: list frozen, published (demo) and committed.
    clock.t = CUTOFF + 2000;
    const r = await autopilotStep(deps(db, clock, publish));
    expect(r.note).toBe('ok');
    expect(getSeason(db, s.id).state).toBe('DRAW_COMMITTED');
    expect(roster(db, s.id, clock.t)).toMatchObject({ frozen: true, participants: 3 });
    // Launch = the same verified finalisation; a second call returns the same result.
    const a = finalizeDraw(db, vault, {
      seasonId: s.id,
      beacon: beacon(),
      actor: 'o',
      at: RELEASE + 5000,
    });
    const b = finalizeDraw(db, vault, {
      seasonId: s.id,
      beacon: beacon(),
      actor: 'o',
      at: RELEASE + 9000,
    });
    expect(b.replayed).toBe(true);
    expect(b.winnerName).toBe(a.winnerName);
    selfCheckEnvelope(a.envelope);
  });

  it('PRODUCTION: the bot posts the exact texts in time; waiting for the bot is reported', async () => {
    const { db } = await memoryDb('production');
    const s = open(db);
    entries(db, s.id, [3, 1]);
    const clock = { t: OPENS + 5000 };
    const posted: string[] = [];
    // Bot not connected yet: nothing recorded, the owner sees why.
    const down = await autopilotStep(
      deps(db, clock, async () => ({ ok: false, reason: 'no_bot' })),
    );
    expect(down.note).toBe('waiting_bot');
    expect(getChatPublications(db, s.id)).toEqual([]);
    const up = deps(db, clock, async (text) => {
      posted.push(text);
      return { ok: true, ref: `twitch-chat:42:abcdef12-${posted.length}`, at: clock.t };
    });
    await autopilotStep(up);
    const c = getCommitment(db, s.id)!;
    expect(posted).toEqual([commitmentChatText(c)]);
    expect(posted[0]).toContain(c.commitment);
    expect(posted[0]).toContain(c.targetRound);
    // Repeated passes do not post again.
    await autopilotStep(up);
    expect(posted).toHaveLength(1);
    clock.t = CUTOFF + 1;
    await autopilotStep(up);
    expect(posted).toHaveLength(2);
    expect(posted[1]).toContain('entries closed');
    expect(getSeason(db, s.id).state).toBe('DRAW_COMMITTED');
  });

  it('PRODUCTION: no published commitment by the cutoff → no automatic lock, clear status', async () => {
    const { db } = await memoryDb('production');
    const s = open(db);
    entries(db, s.id, [2]);
    const clock = { t: CUTOFF + 1 };
    const r = await autopilotStep(deps(db, clock, async () => ({ ok: false, reason: 'no_bot' })));
    expect(r.note).toBe('commitment_late');
    expect(getSeason(db, s.id).state).toBe('OPEN');
  });

  it('PRODUCTION: past the beacon round nothing is prepared late', async () => {
    const { db } = await memoryDb('production');
    const s = open(db);
    entries(db, s.id, [2]);
    const clock = { t: OPENS + 10 };
    await autopilotStep(deps(db, clock));
    clock.t = RELEASE + 1; // app was closed through the cutoff and the round
    const r = await autopilotStep(deps(db, clock));
    expect(r.note).toBe('too_late');
    expect(getSeason(db, s.id).state).toBe('OPEN');
  });

  it('evidence is checked: exact text, production reference, timing, both before commit', async () => {
    const { db } = await memoryDb('production');
    const s = open(db);
    entries(db, s.id, [2, 1]);
    const c = getCommitment(db, s.id)!;
    const text = commitmentChatText(c);
    const rec = (over: Partial<Parameters<typeof recordChatPublication>[1]>) =>
      recordChatPublication(db, {
        seasonId: s.id,
        kind: 'chat_commitment',
        ref: 'twitch-chat:42:abcdef12',
        text,
        actor: 'system',
        at: OPENS + 1,
        ...over,
      });
    expect(() => rec({ text: text.replace(c.commitment, '0'.repeat(64)) })).toThrow(
      /does not match/,
    );
    expect(() => rec({ ref: DEMO_REF })).toThrow(/invalid publication reference/);
    expect(() => rec({ ref: 'https://evil.example/x' })).toThrow(/invalid publication reference/);
    expect(() => rec({ at: CUTOFF })).toThrow(/before the cutoff/);
    rec({});
    expect(rec({ ref: 'twitch-chat:42:other123' }).ref).toBe('twitch-chat:42:abcdef12'); // idempotent
    lockWithSnapshot(db, { seasonId: s.id, actor: 'system', at: CUTOFF });
    expect(() =>
      commitWithChatEvidence(db, { seasonId: s.id, actor: 'system', at: CUTOFF + 1 }),
    ).toThrow(/both chat publications/);
  });

  it('a demo database never accepts a chat reference', async () => {
    const { db } = await memoryDb('demo');
    const s = open(db);
    const c = getCommitment(db, s.id)!;
    expect(() =>
      recordChatPublication(db, {
        seasonId: s.id,
        kind: 'chat_commitment',
        ref: 'twitch-chat:42:abcdef12',
        text: commitmentChatText(c),
        actor: 'system',
        at: OPENS + 1,
      }),
    ).toThrow(/invalid publication reference/);
  });
});

describe('QR-043 public outputs', () => {
  it('roster and CSV carry only login, name and tickets; spreadsheet formulas are neutralised', async () => {
    const { db } = await memoryDb('demo');
    const s = open(db);
    entries(db, s.id, [5, 2]);
    const r = roster(db, s.id, DURING);
    expect(r).toMatchObject({ frozen: false, participants: 2, totalDrawTickets: '7' });
    expect(Object.keys(r.rows[0]!).sort()).toEqual([
      'displayName',
      'drawTickets',
      'login',
      'tickets',
    ]);
    const csv = rosterCsv(r);
    expect(csv).toContain(`"'=cmd|calc"`);
    expect(csv).not.toMatch(/twitch|user_id|qp/i);
  });

  it('banner input is sanitized and follows the season; template changes are audited and cosmetic', async () => {
    const { db } = await memoryDb('demo');
    const s = open(db);
    entries(db, s.id, [4]);
    const b = bannerInput(db, DURING)!;
    expect(b).toMatchObject({
      visible: true,
      phase: 'open',
      prize: 'Aurora MR',
      participants: 1,
      totalTickets: '4',
      imageId: IMG,
      mode: 'demo',
    });
    expect(JSON.stringify(b)).not.toMatch(/pilot0|200|userId|seed|commitment/);
    updateBanner(
      db,
      s.id,
      { visible: false, template: { ...DEFAULT_BANNER_TEMPLATE, headline: 'X' } },
      DURING,
    );
    expect(bannerInput(db, DURING)).toMatchObject({
      visible: false,
      name: 'X',
      prize: 'Aurora MR',
    });
    expect(() =>
      updateBanner(
        db,
        s.id,
        { template: { ...DEFAULT_BANNER_TEMPLATE, textColor: 'red' } as never },
        DURING,
      ),
    ).toThrow();
  });
});

describe('QR-043 banner source on the overlay server', () => {
  const TOKENS = {
    race: 'r'.repeat(40),
    hud: 'h'.repeat(40),
    coin: 'c'.repeat(40),
    banner: 'b'.repeat(40),
  };
  async function serve() {
    const dir = mkdtempSync(join(tmpdir(), 'qr043-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html>');
    const img = join(dir, IMG);
    writeFileSync(img, Buffer.from('PNGDATA'));
    const banner = new BannerHub((id) => (id === IMG ? img : null));
    const srv: OverlayServer = await startOverlayServer({
      hub: new SessionHub(),
      banner,
      tokens: TOKENS,
      staticDir: dir,
      port: 0,
    });
    cleanup.push(
      () => srv.close(),
      () => rmSync(dir, { recursive: true, force: true }),
    );
    return { srv, banner };
  }
  const get = (srv: OverlayServer, path: string) =>
    new Promise<{ status: number; type: string | undefined; body: string }>((resolve, reject) => {
      const req = request(
        { host: '127.0.0.1', port: srv.port, path, headers: { Host: `127.0.0.1:${srv.port}` } },
        (res) => {
          let body = '';
          res.on('data', (d) => (body += d));
          res.on('end', () =>
            resolve({ status: res.statusCode!, type: res.headers['content-type'], body }),
          );
        },
      );
      req.on('error', reject);
      req.end();
    });

  it('serves only the current banner image, only with the banner key', async () => {
    const { srv, banner } = await serve();
    expect((await get(srv, '/overlay/banner')).status).toBe(200);
    // Nothing published yet: no image.
    expect((await get(srv, `/overlay-asset/${IMG}?token=${TOKENS.banner}`)).status).toBe(404);
    banner.update({ ...bannerBase(), imageId: IMG });
    expect((await get(srv, `/overlay-asset/${IMG}`)).status).toBe(401);
    expect((await get(srv, `/overlay-asset/${IMG}?token=${TOKENS.coin}`)).status).toBe(401);
    const ok = await get(srv, `/overlay-asset/${IMG}?token=${TOKENS.banner}`);
    expect(ok).toMatchObject({ status: 200, type: 'image/png', body: 'PNGDATA' });
    const other = 'b'.repeat(64) + '.png';
    expect((await get(srv, `/overlay-asset/${other}?token=${TOKENS.banner}`)).status).toBe(404);
    expect(
      (await get(srv, `/overlay-asset/..%2F..%2Fetc%2Fpasswd?token=${TOKENS.banner}`)).status,
    ).toBe(404);
    expect(banner.current()).toMatchObject({ type: 'banner', imagePath: `/overlay-asset/${IMG}` });
  });

  it('refuses a banner key equal to another key', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qr043b-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), 'x');
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    await expect(
      startOverlayServer({
        hub: new SessionHub(),
        banner: new BannerHub(),
        tokens: { ...TOKENS, banner: TOKENS.hud },
        staticDir: dir,
        port: 0,
      }),
    ).rejects.toThrow(/must differ/);
  });

  it('hub: dedups identical updates, increases seq, hides on null, rejects bad image ids', () => {
    const hub = new BannerHub();
    const got: Array<{ seq: number; visible: boolean }> = [];
    hub.subscribe((s) => got.push({ seq: s.seq, visible: s.visible }));
    hub.update(bannerBase());
    hub.update(bannerBase());
    hub.update(null);
    expect(got.map((g) => g.visible)).toEqual([false, true, false]);
    expect(got[2]!.seq).toBeGreaterThan(got[1]!.seq);
    expect(() => hub.update({ ...bannerBase(), imageId: '../x.png' })).toThrow();
  });
});

function bannerBase() {
  return {
    visible: true,
    mode: 'demo' as const,
    phase: 'open' as const,
    name: 'Sorteo',
    prize: 'Aurora',
    description: '',
    value: '',
    instructions: '',
    timezone: 'Europe/Madrid',
    opensAt: OPENS,
    cutoffAt: CUTOFF,
    drawAt: DRAW,
    participants: 2,
    totalTickets: '7',
    imageId: null,
    logoId: null,
    template: DEFAULT_BANNER_TEMPLATE,
  };
}
