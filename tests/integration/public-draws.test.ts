/**
 * QR-045 (+ ChatGPT review G1–G7): public verification repository — publisher
 * against a fake GitHub and a fake TSA, recorded evidence checks, independent
 * timestamps, fences, outbox, announcements, privacy and DEMO isolation.
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import beacons from '../fixtures/quicknet-beacons.json';
import {
  DEMO_REF,
  QUICKNET,
  announcementEligible,
  assertPublicRecord,
  cancelDraw,
  commitWithPublicEvidence,
  drawFolder,
  finalizeDraw,
  getCommitment,
  getPublicationDestination,
  getRepoPublications,
  pinPublicationDestination,
  receiptHash,
  recordAnnouncement,
  recordRepoPublication,
  revealWinner,
  roundReleaseUnixMs,
  verifyBeacon,
  verifyTimestampToken,
  type RepoEvidence,
  type SeedVault,
} from '@quantum-race/giveaway-engine';
import { getSeason, redeemTickets } from '@quantum-race/ticket-engine';
import { recordQp, upsertViewer } from '@quantum-race/quantum-economy';
import { getActiveConfig, type Db } from '@quantum-race/database';
import {
  DEADLINE_MARGIN_MS,
  PublicDrawsRuntime,
  publishFile,
  readBounded,
  verifyDestination,
  type OpContext,
  type PublicRepoConfig,
  type PublishJob,
  type SecretBox,
} from '../../apps/desktop/src/main/public-draws';
import {
  autopilotStep,
  openSimpleGiveaway,
  resetOutboxForTests,
  type AutopilotDeps,
} from '../../apps/desktop/src/main/simple-giveaway';
import { memoryDb } from '../helpers/db.js';
import { DEST, FULL, fakeGitHub, fakeRepo, trustTestTsa } from '../helpers/repo.js';
import { testTimestamp } from '../helpers/tsa.js';

beforeAll(trustTestTsa);
beforeEach(resetOutboxForTests);

const ROUND = 5_000_000n;
const RELEASE = Number(roundReleaseUnixMs(ROUND));
const DRAW = RELEASE - 1;
const CUTOFF = DRAW - 3_600_000;
const NOW = CUTOFF - 10 * 86_400_000;
const TOKEN = 'github_pat_' + 'A'.repeat(60);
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

let cleanup: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanup.reverse()) c();
  cleanup = [];
});

function open(db: Db, at = NOW, dates = { cutoffAt: CUTOFF, drawAt: DRAW }) {
  return openSimpleGiveaway(
    db,
    vault,
    {
      name: 'Sorteo',
      prize: { name: 'Aurora MR', description: '', value: '', instructions: '' },
      opensAt: at,
      ...dates,
      template: {},
      image: null,
    },
    at,
  );
}

function entries(db: Db, seasonId: number, tickets: number[], at = NOW, prefix = 'a') {
  const config = getActiveConfig(db, at);
  tickets.forEach((n, i) => {
    const v = upsertViewer(
      db,
      {
        twitchUserId: String(700 + i),
        login: `pilot${i}`,
        displayName: `Pilot${i}`,
        isFollower: false,
      },
      at,
    );
    recordQp(db, {
      eventId: `${prefix}q${i}`,
      userId: v.id,
      kind: 'giveaway',
      amount: n * 1000,
      source: 'demo',
      ruleVersion: 1,
      actor: 't',
      at: at + 1,
    });
    redeemTickets(db, config, {
      eventId: `${prefix}r${i}`,
      userId: v.id,
      seasonId,
      count: n,
      actor: 'chat',
      at: at + 1,
    });
  });
}

function deps(
  db: Db,
  clock: { t: number },
  repo = fakeRepo(clock),
  posted: string[] = [],
  bot: { up: boolean } = { up: true },
): AutopilotDeps {
  return {
    run: async (work) => work(db),
    publishRepo: repo.publishRepo,
    repoDestination: () => DEST,
    chatScope: () => (bot.up ? 'bot-scope' : null),
    publish: async (text, intent) => {
      if (!intent.stillValid(db)) return { ok: false, reason: 'stale' };
      if (!bot.up) return { ok: false, reason: 'no_bot' };
      posted.push(text);
      return { ok: true, ref: `twitch-chat:42:msg-${posted.length}-abcdef`, at: clock.t };
    },
    text: (kind, v) => `${kind} ${v.url} ${v.winner}`,
    folderLink: (url) => url.replace('/blob/', '/tree/'),
    vault,
    now: () => clock.t,
  };
}

const CFG: PublicRepoConfig = {
  owner: '0zzyt0',
  repo: 'QUANTUM-RACE-PUBLIC-DRAWS',
  repoId: 4242,
  fullName: FULL,
  branch: 'main',
  verifiedAt: 0,
};
const PATH = 'draws/2024/02/qr-test/manifest.json';
const box = (available = true): SecretBox & { on: boolean } => {
  const b = {
    on: available,
    available: () => b.on,
    seal: (x: string) => Buffer.from(x).reverse().toString('base64'),
    unseal: (x: string) => Buffer.from(x, 'base64').reverse().toString(),
  };
  return b;
};
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'qr045-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const job = (over: Partial<PublishJob> = {}): PublishJob => ({
  drawId: 'qr-test',
  kind: 'repo_manifest',
  path: PATH,
  bytes: Buffer.from('{"a":1}'),
  message: 'm',
  deadlineAt: Infinity,
  pin: null,
  timestampsRequired: true,
  ...over,
});
const fenced = () => Object.assign(new Error('fenced'), { reason: 'fenced' });

describe('publisher against a fake GitHub', () => {
  it('verifies the destination: fine-grained token, public (also anonymously), writable, same id and branch', async () => {
    await expect(
      verifyDestination('0zzyt0', 'QUANTUM-RACE-PUBLIC-DRAWS', TOKEN, fakeGitHub().fetchImpl),
    ).resolves.toMatchObject({ repoId: 4242, branch: 'main' });
    const v = (
      o: Parameters<typeof fakeGitHub>[0],
      want?: { repoId: number; branch?: string },
      token = TOKEN,
      repo = 'QUANTUM-RACE-PUBLIC-DRAWS',
    ) => verifyDestination('0zzyt0', repo, token, fakeGitHub(o).fetchImpl, want);
    await expect(v({}, undefined, 'ghp_' + 'A'.repeat(36))).rejects.toThrow(/token_format/);
    await expect(v({}, undefined, TOKEN, 'other')).rejects.toThrow(/not_found/);
    await expect(v({ private: true })).rejects.toThrow(/private/);
    await expect(v({ archived: true })).rejects.toThrow(/archived/);
    await expect(v({ push: false })).rejects.toThrow(/no_write/);
    await expect(v({ id: 9 }, { repoId: 4242 })).rejects.toThrow(/identity_changed/);
    await expect(v({ anonId: 77 })).rejects.toThrow(/identity_changed/); // anonymous view is another repo
    await expect(v({ defaultBranch: 'dev' }, { repoId: 4242, branch: 'main' })).rejects.toThrow(
      /branch_changed/,
    );
    await expect(v({ offline: true })).rejects.toThrow(/network/);
  });

  it('create-only upload, anonymous read-back pinned to the commit, idempotent retry, conflict refused', async () => {
    const gh = fakeGitHub();
    const bytes = Buffer.from('{"a":1}');
    const a = await publishFile(CFG, TOKEN, PATH, bytes, 'm', gh.fetchImpl, () => 1000);
    expect(a.url).toBe(`https://github.com/${FULL}/blob/${a.evidence.commitSha}/${PATH}`);
    expect(a.evidence).toMatchObject({
      repoId: 4242,
      fullName: FULL,
      branch: 'main',
      path: PATH,
      ackAt: 1000,
    });
    const b = await publishFile(CFG, TOKEN, PATH, bytes, 'm', gh.fetchImpl, () => 2000);
    expect(b.evidence.commitSha).toBe(a.evidence.commitSha);
    expect(gh.calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
    expect(gh.calls.find((c) => c.method === 'PUT')!.sha).toBeUndefined(); // never a replacing PUT
    await expect(
      publishFile(CFG, TOKEN, PATH, Buffer.from('{"a":2}'), 'm', gh.fetchImpl),
    ).rejects.toThrow(/conflict/);
    expect(gh.calls.filter((c) => c.url.startsWith('https://raw.')).every((c) => !c.auth)).toBe(
      true,
    );
    await expect(
      publishFile(CFG, TOKEN, '../../etc/passwd', bytes, 'm', gh.fetchImpl),
    ).rejects.toThrow(/provider/);
    await expect(
      publishFile(CFG, TOKEN, PATH, Buffer.alloc(1024 * 1024 + 1, 1), 'm', gh.fetchImpl),
    ).rejects.toThrow(/too_large/);
    await expect(
      publishFile(CFG, TOKEN, PATH, bytes, 'm', fakeGitHub({ corruptRaw: true }).fetchImpl),
    ).rejects.toThrow(/readback_mismatch/);
  });

  it('fences: no write after the guard trips, no write near the deadline (G3)', async () => {
    let stop = false;
    const gh = fakeGitHub({
      onRequest: (m, u) => {
        if (m === 'GET' && u.includes('/contents/')) stop = true;
      },
    });
    const ctx: OpContext = {
      fetchImpl: gh.fetchImpl,
      now: () => 1_000_000,
      deadlineAt: Infinity,
      guard: () => {
        if (stop) throw fenced();
      },
    };
    await expect(publishFile(CFG, TOKEN, PATH, Buffer.from('x'), 'm', ctx)).rejects.toThrow(
      /fenced/,
    );
    expect(gh.calls.some((c) => c.method === 'PUT')).toBe(false);
    const gh2 = fakeGitHub();
    const late: OpContext = {
      ...ctx,
      fetchImpl: gh2.fetchImpl,
      guard: () => undefined,
      deadlineAt: 1_000_000 + DEADLINE_MARGIN_MS - 1,
    };
    await expect(publishFile(CFG, TOKEN, PATH, Buffer.from('x'), 'm', late)).rejects.toThrow(
      /deadline/,
    );
    expect(gh2.calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('bounded reads: a response larger than allowed is never buffered (G6)', async () => {
    const big = new Response(
      new ReadableStream({
        pull(c) {
          c.enqueue(new Uint8Array(64 * 1024));
        },
      }),
    );
    await expect(readBounded(big, 200_000)).rejects.toThrow(/too_large/);
    await expect(
      readBounded(new Response('x'.repeat(10), { headers: { 'content-length': '999999' } }), 100),
    ).rejects.toThrow(/too_large/);
  });
});

describe('runtime: credential storage, write probe, timestamps, generation fence', () => {
  it('no secure storage → nothing stored, nothing unsealed; one atomic file; token never in info()', async () => {
    const dir = tmp();
    const gh = fakeGitHub();
    const off = new PublicDrawsRuntime(dir, box(false), gh.fetchImpl, ['http://tsa.test']);
    await expect(off.configure('0zzyt0', 'QUANTUM-RACE-PUBLIC-DRAWS', TOKEN, 1)).rejects.toThrow(
      /credential storage/,
    );
    expect(readdirSync(dir)).toEqual([]);
    const b = box();
    const rt = new PublicDrawsRuntime(dir, b, gh.fetchImpl, ['http://tsa.test']);
    const info = await rt.configure('0zzyt0', 'QUANTUM-RACE-PUBLIC-DRAWS', TOKEN, 5);
    expect(info).toMatchObject({
      configured: true,
      fullName: FULL,
      verifiedAt: 5,
      writeProbe: 'ok',
      otherWritable: 0,
    });
    expect(JSON.stringify(info)).not.toContain(TOKEN);
    expect(readdirSync(dir)).toEqual(['public-draws.json']);
    expect(readFileSync(join(dir, 'public-draws.json'), 'utf8')).not.toContain(TOKEN);
    // The probe PUT used a wrong sha on the README and changed nothing.
    const probe = gh.calls.find((c) => c.method === 'PUT')!;
    expect(probe.sha).toBe('0'.repeat(40));
    expect(gh.files.get('README.md')!.bytes.toString()).toBe('# Public draws\n');
    // Reload from disk; then the OS store disappears → never unsealed.
    const again = new PublicDrawsRuntime(dir, b, gh.fetchImpl, ['http://tsa.test']);
    expect(again.info().configured).toBe(true);
    b.on = false;
    expect((await again.check(6)).lastError).toBe('secure_storage');
    await expect(again.publish(job(), () => undefined)).rejects.toThrow(/credential storage/);
    rt.clear();
    expect(readdirSync(dir)).toEqual([]);
  });

  it('refuses a token that cannot really write; reports a broad token; strict stored config', async () => {
    const dir = tmp();
    const no = new PublicDrawsRuntime(dir, box(), fakeGitHub({ probeForbidden: true }).fetchImpl);
    await expect(no.configure('0zzyt0', 'QUANTUM-RACE-PUBLIC-DRAWS', TOKEN, 1)).rejects.toThrow(
      /no_write/,
    );
    expect(readdirSync(dir)).toEqual([]);
    const broad = new PublicDrawsRuntime(dir, box(), fakeGitHub({ otherWritable: 3 }).fetchImpl);
    expect(
      (await broad.configure('0zzyt0', 'QUANTUM-RACE-PUBLIC-DRAWS', TOKEN, 1)).otherWritable,
    ).toBe(3);
    writeFileSync(
      join(dir, 'public-draws.json'),
      JSON.stringify({ v: 2, cfg: { owner: 'x' }, sealed: 'y' }),
    );
    expect(new PublicDrawsRuntime(dir, box(), fakeGitHub().fetchImpl).info().configured).toBe(
      false,
    );
  });

  it('migrates the first build (two files) into the single sealed file', () => {
    const dir = tmp();
    const b = box();
    writeFileSync(join(dir, 'public-draws.json'), JSON.stringify(CFG));
    writeFileSync(join(dir, 'public-draws.key'), b.seal(TOKEN));
    const rt = new PublicDrawsRuntime(dir, b, fakeGitHub().fetchImpl);
    expect(rt.info().configured).toBe(true);
    expect(existsSync(join(dir, 'public-draws.key'))).toBe(false);
  });

  it('publish: TSA timestamps bind the receipt; TSA down → refused when required (G1)', async () => {
    const rt = new PublicDrawsRuntime(tmp(), box(), fakeGitHub().fetchImpl, ['http://tsa.test']);
    await rt.configure('0zzyt0', 'QUANTUM-RACE-PUBLIC-DRAWS', TOKEN, 1);
    const r = await rt.publish(job(), () => undefined);
    expect(r.evidence.timestamps).toHaveLength(1);
    const v = verifyTimestampToken(
      Buffer.from(r.evidence.timestamps[0]!.token, 'base64'),
      receiptHash('qr-test', 'repo_manifest', r.evidence),
    );
    expect(v.genTimeMs).toBe(Date.UTC(2024, 1, 1));
    const down = new PublicDrawsRuntime(tmp(), box(), fakeGitHub({ tsaDown: true }).fetchImpl, [
      'http://tsa.test',
    ]);
    await down.configure('0zzyt0', 'QUANTUM-RACE-PUBLIC-DRAWS', TOKEN, 1);
    await expect(down.publish(job(), () => undefined)).rejects.toThrow(/timestamp/);
    const opt = await down.publish(
      job({
        path: 'draws/2024/02/qr-test/result.json',
        kind: 'repo_result',
        timestampsRequired: false,
      }),
      () => undefined,
    );
    expect(opt.evidence.timestamps).toEqual([]);
  });

  it('config change or caller fence mid-flight stops it; a draw never changes destination (G3)', async () => {
    const holder: { rt: PublicDrawsRuntime | null; clear: boolean } = { rt: null, clear: false };
    const gh = fakeGitHub({
      onRequest: (m, u) => {
        if (holder.clear && m === 'GET' && u.includes('/contents/draws')) holder.rt!.clear();
      },
    });
    const rt = new PublicDrawsRuntime(tmp(), box(), gh.fetchImpl, ['http://tsa.test']);
    holder.rt = rt;
    await rt.configure('0zzyt0', 'QUANTUM-RACE-PUBLIC-DRAWS', TOKEN, 1);
    holder.clear = true;
    await expect(rt.publish(job(), () => undefined)).rejects.toThrow(/fenced/);
    expect(gh.calls.some((c) => c.method === 'PUT' && c.url.includes('/draws/'))).toBe(false);
    holder.clear = false;
    await rt.configure('0zzyt0', 'QUANTUM-RACE-PUBLIC-DRAWS', TOKEN, 2);
    const state = { due: true };
    const p = rt.publish(job(), () => {
      if (!state.due) throw fenced();
    });
    state.due = false; // e.g. mode switch, account switch, draw cancelled
    await expect(p).rejects.toThrow(/fenced/);
    await expect(
      rt.publish(job({ pin: { repoId: 1, fullName: 'x/y', branch: 'main' } }), () => undefined),
    ).rejects.toThrow(/destination_changed/);
  });
});

/** A manifest of an open production season, published by the test publisher. */
async function manifestOf(db: Db, seasonId: number) {
  const c = getCommitment(db, seasonId)!;
  pinPublicationDestination(db, { seasonId, destination: DEST, actor: 'system', at: NOW + 5 });
  const repo = fakeRepo({ t: NOW + 10 });
  const path = `${drawFolder(c.drawId, c.cutoffUnixMs, 'Europe/Madrid')}/manifest.json`;
  const good = await repo.publishRepo!(
    {
      seasonId,
      drawId: c.drawId,
      kind: 'repo_manifest',
      path,
      bytes: Buffer.from(c.manifestJson),
      message: 'm',
      deadlineAt: CUTOFF,
      pin: null,
      timestampsRequired: true,
    },
    () => true,
  );
  const rec = (over: { url?: string; evidence?: unknown }) =>
    recordRepoPublication(db, {
      seasonId,
      kind: 'repo_manifest',
      url: over.url ?? good.url,
      evidence: (over.evidence === undefined ? good.evidence : over.evidence) as RepoEvidence,
      actor: 'system',
      at: NOW + 20,
    });
  return { c, good, rec };
}

const stamped = (
  drawId: string,
  kind: 'repo_manifest' | 'repo_snapshot',
  e: RepoEvidence,
  at: number,
) => ({
  ...e,
  timestamps: [
    {
      tsaUrl: 'http://tsa.test',
      token: testTimestamp(receiptHash(drawId, kind, e), { genTimeMs: at }).toString('base64'),
    },
  ],
});

describe('recorded evidence (G1, G2, G7)', () => {
  it('refuses wrong bytes, path, URLs, schema, times, and missing, late or foreign timestamps', async () => {
    const { db } = await memoryDb('production');
    const s = open(db);
    const { c, good, rec } = await manifestOf(db, s.id);
    const ev = good.evidence;
    expect(() => rec({ evidence: { ...ev, sha256: '0'.repeat(64) } })).toThrow(/differ/);
    expect(() => rec({ url: good.url.replace('manifest.json', 'result.json') })).toThrow(
      /not this draw file/,
    );
    expect(() => rec({ url: good.url.replace('0zzyt0', 'someone') })).toThrow(/not this draw file/);
    expect(() => rec({ evidence: { ...ev, rawUrl: ev.rawUrl + '?x' } })).toThrow(
      /not this draw file/,
    );
    expect(() => rec({ url: DEMO_REF, evidence: null })).toThrow(/invalid publication/);
    expect(() => rec({ evidence: { ...ev, extra: 1 } })).toThrow(/invalid publication evidence/);
    expect(() => rec({ evidence: { ...ev, ackAt: 1.5 } })).toThrow(/invalid publication evidence/);
    expect(() => rec({ evidence: { ...ev, providerAt: CUTOFF } })).toThrow(/too late/);
    expect(() => rec({ evidence: { ...ev, readBackAt: ev.ackAt - 1 } })).toThrow(/not in order/);
    expect(() => rec({ evidence: { ...ev, timestamps: [] } })).toThrow(/independent timestamp/);
    expect(() => rec({ evidence: stamped(c.drawId, 'repo_manifest', ev, CUTOFF) })).toThrow(
      /independent timestamp/,
    );
    // A token over another receipt (here: another repository id) never verifies.
    const foreign = stamped(c.drawId, 'repo_manifest', { ...ev, repoId: 1 }, NOW);
    expect(() => rec({ evidence: { ...foreign, repoId: 4242 } })).toThrow(/does not verify/);
    expect(() =>
      rec({
        evidence: {
          ...ev,
          timestamps: [
            {
              tsaUrl: 'http://tsa.test',
              token: Buffer.from('nope-nope-nope-nope').toString('base64'),
            },
          ],
        },
      }),
    ).toThrow(/does not verify/);
    expect(rec({}).kind).toBe('repo_manifest');
    expect(rec({}).url).toBe(good.url); // idempotent

    // Stored bytes must still match the committed hash (G7). Commitments are
    // append-only too; simulate an attacker who drops the trigger.
    db.$client.exec('DROP TRIGGER giveaway_commitments_no_update');
    db.$client
      .prepare("UPDATE giveaway_commitments SET manifest_json = manifest_json || ' '")
      .run();
    expect(() => assertPublicRecord(db, s.id)).toThrow(/stored hash|public record/);

    const demo = await memoryDb('demo');
    const d = open(demo.db);
    expect(() =>
      recordRepoPublication(demo.db, {
        seasonId: d.id,
        kind: 'repo_manifest',
        url: good.url,
        evidence: good.evidence,
        actor: 'system',
        at: NOW + 20,
      }),
    ).toThrow(/never publishes/);
  });

  it('the commitment re-verifies everything; a draw never splits destinations', async () => {
    const { db } = await memoryDb('production');
    const s = open(db);
    entries(db, s.id, [2, 1]);
    const clock = { t: NOW + 100 };
    const repo = fakeRepo(clock);
    await autopilotStep(deps(db, clock, repo));
    // Publications are append-only (DB triggers). Simulate an attacker with
    // the database file who drops the trigger and strips the timestamps: the
    // lock still happens, but the commitment re-verifies and refuses.
    db.$client.exec('DROP TRIGGER giveaway_publications_no_update');
    db.$client.exec('DROP TRIGGER giveaway_publications_no_delete');
    const row = db.$client
      .prepare(
        "SELECT id, evidence_json AS e FROM giveaway_publications WHERE kind = 'repo_manifest'",
      )
      .get() as { id: number; e: string };
    db.$client
      .prepare('UPDATE giveaway_publications SET evidence_json = ? WHERE id = ?')
      .run(JSON.stringify({ ...JSON.parse(row.e), timestamps: [] }), row.id);
    clock.t = CUTOFF + 10;
    await expect(autopilotStep(deps(db, clock, repo))).rejects.toThrow(/independent timestamp/);
    expect(getSeason(db, s.id).state).toBe('ENTRIES_LOCKED');
    expect(() => commitWithPublicEvidence(db, { seasonId: s.id, actor: 'x', at: clock.t })).toThrow(
      /independent timestamp/,
    );
    db.$client
      .prepare('UPDATE giveaway_publications SET evidence_json = ? WHERE id = ?')
      .run(row.e, row.id);
    // A snapshot "published" to another repository is refused at insertion.
    const c = getCommitment(db, s.id)!;
    const snap = repo.files.size
      ? await fakeRepo(clock).publishRepo!(
          {
            seasonId: s.id,
            drawId: c.drawId,
            kind: 'repo_snapshot',
            path: `${drawFolder(c.drawId, CUTOFF, 'Europe/Madrid')}/snapshot.txt`,
            bytes: Buffer.from(
              (
                db.$client.prepare('SELECT snapshot_text AS t FROM giveaway_snapshots').get() as {
                  t: string;
                }
              ).t,
            ),
            message: 'm',
            deadlineAt: RELEASE,
            pin: null,
            timestampsRequired: true,
          },
          () => true,
        )
      : null;
    if (getRepoPublications(db, s.id).some((p) => p.kind === 'repo_snapshot')) {
      // Already recorded by the pass above (published before the tamper check).
      db.$client.prepare("DELETE FROM giveaway_publications WHERE kind = 'repo_snapshot'").run();
    }
    const moved = stamped(c.drawId, 'repo_snapshot', { ...snap!.evidence, repoId: 99 }, clock.t);
    expect(() =>
      recordRepoPublication(db, {
        seasonId: s.id,
        kind: 'repo_snapshot',
        url: snap!.url,
        evidence: moved,
        actor: 'x',
        at: clock.t,
      }),
    ).toThrow(/destination changed/);
    await autopilotStep(deps(db, clock, repo));
    expect(getSeason(db, s.id).state).toBe('DRAW_COMMITTED');
    expect(() => assertPublicRecord(db, s.id)).not.toThrow();
    // The snapshot job carried the draw's pin and its deadline.
    expect(repo.jobs.filter((j) => j.kind === 'repo_snapshot').at(-1)).toMatchObject({
      deadlineAt: RELEASE,
      pin: { repoId: 4242, fullName: FULL, branch: 'main' },
    });
  });
});

describe('full production lifecycle with a public record', () => {
  it('manifest → snapshot → (draw) → nothing before the reveal → verification + result + receipts', async () => {
    const { db } = await memoryDb('production');
    const s = open(db);
    entries(db, s.id, [5, 3, 1]);
    const clock = { t: NOW + 100 };
    const repo = fakeRepo(clock);
    const posted: string[] = [];
    await autopilotStep(deps(db, clock, repo, posted));
    clock.t = CUTOFF + 10;
    await autopilotStep(deps(db, clock, repo, posted));
    expect(getSeason(db, s.id).state).toBe('DRAW_COMMITTED');
    const result = finalizeDraw(db, vault, {
      seasonId: s.id,
      beacon: beacon(),
      actor: 'owner',
      at: RELEASE + 5000,
    });
    clock.t = RELEASE + 6000;
    await autopilotStep(deps(db, clock, repo, posted));
    expect([...repo.files.keys()].some((p) => /verification|result|receipts/.test(p))).toBe(false);
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: RELEASE + 60_000 });
    clock.t = RELEASE + 61_000;
    await autopilotStep(deps(db, clock, repo, posted));
    const kinds = getRepoPublications(db, s.id)
      .map((p) => p.kind)
      .sort();
    expect(kinds).toEqual([
      'repo_manifest',
      'repo_receipts',
      'repo_result',
      'repo_snapshot',
      'repo_verification',
    ]);
    const file = (end: string) =>
      [...repo.files.entries()].find(([p]) => p.endsWith(end))![1].toString();
    expect(file('verification.json')).toBe(result.envelopeJson);
    expect(JSON.parse(file('result.json'))).toMatchObject({
      kind: 'QR-RESULT-V1',
      winner: result.winnerName,
    });
    // Receipts: anyone can check each timestamp offline against the receipt.
    const receipts = JSON.parse(file('receipts.json'));
    expect(receipts.kind).toBe('QR-PUB-RECEIPTS-V1');
    expect(receipts.files.map((f: { file: string }) => f.file)).toEqual([
      'manifest.json',
      'snapshot.txt',
    ]);
    for (const f of receipts.files) {
      const hash = createHash('sha256').update(f.receipt).digest();
      const v = verifyTimestampToken(Buffer.from(f.timestamps[0].token, 'base64'), hash);
      expect(v.latestMs).toBeLessThan(f.file === 'manifest.json' ? CUTOFF : RELEASE);
      expect(JSON.parse(f.receipt)).toMatchObject({ repoId: '4242', repository: FULL });
    }
    expect(receipts.manifestSha256).toBe(getCommitment(db, s.id)!.manifestHash);
    expect(posted.at(-1)).toMatch(new RegExp(`^chat_result .*${result.winnerName}$`));
    for (const [, b] of repo.files) {
      const text = b.toString();
      expect(text).not.toMatch(/userId|twitch_user_id|displayName|display_name|balance/i);
      for (let i = 0; i < 3; i++) expect(text).not.toContain(`"${700 + i}"`);
      expect(text).not.toContain('Pilot0');
    }
  });

  it('a public cancellation is published with its receipts', async () => {
    const { db } = await memoryDb('production');
    const s = open(db);
    entries(db, s.id, [2]);
    const clock = { t: NOW + 100 };
    const repo = fakeRepo(clock);
    await autopilotStep(deps(db, clock, repo));
    cancelDraw(db, vault, {
      seasonId: s.id,
      reason: 'operator',
      note: 'owner cancelled',
      actor: 'owner',
      at: NOW + 200,
    });
    clock.t = NOW + 300;
    await autopilotStep(deps(db, clock, repo));
    expect(getRepoPublications(db, s.id).map((p) => p.kind)).toEqual(
      expect.arrayContaining(['repo_cancellation', 'repo_receipts']),
    );
  });

  it('an older draw is not stranded when the next giveaway opens (G5)', async () => {
    const { db } = await memoryDb('production');
    const s = open(db);
    entries(db, s.id, [2, 1]);
    const clock = { t: NOW + 100 };
    const repo = fakeRepo(clock);
    await autopilotStep(deps(db, clock, repo));
    clock.t = CUTOFF + 10;
    await autopilotStep(deps(db, clock, repo));
    const result = finalizeDraw(db, vault, {
      seasonId: s.id,
      beacon: beacon(),
      actor: 'owner',
      at: RELEASE + 5000,
    });
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: RELEASE + 60_000 });
    // GitHub down at the reveal; then the next giveaway opens.
    repo.failWith('network');
    clock.t = RELEASE + 61_000;
    await autopilotStep(deps(db, clock, repo));
    const t2 = RELEASE + 86_400_000;
    const s2 = open(db, t2, {
      cutoffAt: t2 + 5 * 86_400_000,
      drawAt: t2 + 5 * 86_400_000 + 600_000,
    });
    expect(s2.id).not.toBe(s.id);
    repo.failWith(null);
    clock.t = t2 + 1000;
    for (let i = 0; i < 3; i++) await autopilotStep(deps(db, clock, repo));
    expect(getRepoPublications(db, s.id).map((p) => p.kind)).toEqual(
      expect.arrayContaining(['repo_verification', 'repo_result', 'repo_receipts']),
    );
    expect(getRepoPublications(db, s2.id).map((p) => p.kind)).toContain('repo_manifest');
  });

  it('a missed opening announcement never blocks the later ones; no link → no message (G4)', async () => {
    const { db } = await memoryDb('production');
    const s = open(db);
    entries(db, s.id, [2]);
    const clock = { t: NOW + 100 };
    const repo = fakeRepo(clock);
    const posted: string[] = [];
    const bot = { up: false };
    expect((await autopilotStep(deps(db, clock, repo, posted, bot))).note).toBe('waiting_bot');
    clock.t = CUTOFF + 10;
    await autopilotStep(deps(db, clock, repo, posted, bot));
    expect(getSeason(db, s.id).state).toBe('DRAW_COMMITTED');
    bot.up = true;
    await autopilotStep(deps(db, clock, repo, posted, bot));
    await autopilotStep(deps(db, clock, repo, posted, bot));
    expect(posted.map((p) => p.split(' ')[0])).toEqual(['chat_closed']);
    // A text that would lose its link is never sent.
    const { db: db2 } = await memoryDb('production');
    open(db2);
    const sent: string[] = [];
    const clock2 = { t: NOW + 100 };
    await autopilotStep({
      ...deps(db2, clock2, fakeRepo(clock2), sent),
      text: () => 'x'.repeat(501),
    });
    expect(sent).toEqual([]);
  });

  it('DEMO never calls the public repository nor the chat', async () => {
    const { db } = await memoryDb('demo');
    const s = open(db);
    entries(db, s.id, [2]);
    const clock = { t: NOW + 100 };
    const boom = async () => {
      throw new Error('must not be called in DEMO');
    };
    const d: AutopilotDeps = { ...deps(db, clock), publishRepo: boom, publish: boom };
    await autopilotStep(d);
    clock.t = CUTOFF + 10;
    await autopilotStep(d);
    expect(getSeason(db, s.id).state).toBe('DRAW_COMMITTED');
    expect(getRepoPublications(db, s.id).every((p) => p.url === DEMO_REF)).toBe(true);
  });
});

describe('review H2/H3/S3', () => {
  it('H2: the destination is pinned before the first attempt and never changes, even after a failed upload and a restart', async () => {
    const { db } = await memoryDb('production');
    const s = open(db);
    const clock = { t: NOW + 100 };
    const repo = fakeRepo(clock);
    repo.failWith('network'); // e.g. PUT acknowledged but the read-back timed out
    expect((await autopilotStep(deps(db, clock, repo))).note).toBe('publish_failed');
    expect(getPublicationDestination(db, s.id)).toEqual(DEST);
    expect(getRepoPublications(db, s.id)).toEqual([]);
    // "Restart" with a different repository configured: the job keeps the pin.
    repo.failWith(null);
    const other = { repoId: 777, fullName: 'someone/else', branch: 'main' };
    await autopilotStep({ ...deps(db, clock, repo), repoDestination: () => other });
    expect(repo.jobs.at(-1)!.pin).toEqual(DEST);
    expect(() =>
      pinPublicationDestination(db, {
        seasonId: s.id,
        destination: other,
        actor: 'x',
        at: clock.t,
      }),
    ).toThrow(/destination changed/);
    expect(() =>
      db.$client.prepare('UPDATE giveaway_publication_destinations SET repo_id = 1').run(),
    ).toThrow(/APPEND_ONLY/);
    // DEMO never pins.
    const demo = await memoryDb('demo');
    const d = open(demo.db);
    expect(() =>
      pinPublicationDestination(demo.db, {
        seasonId: d.id,
        destination: DEST,
        actor: 'x',
        at: NOW,
      }),
    ).toThrow(/never publishes/);
  });

  it('H3: more than 24 older draws behind a scheduled draft all get published; failures back off and are reported', async () => {
    const { db } = await memoryDb('production');
    const clock = { t: NOW };
    const repo = fakeRepo(clock);
    repo.failWith('network');
    const DAY = 86_400_000;
    const ids: number[] = [];
    for (let i = 0; i < 26; i++) {
      const at = NOW + i * DAY;
      clock.t = at;
      const s = open(db, at, { cutoffAt: at + 3 * DAY, drawAt: at + 3 * DAY + 600_000 });
      ids.push(s.id);
      cancelDraw(db, vault, {
        seasonId: s.id,
        reason: 'operator',
        note: 'test',
        actor: 'owner',
        at: at + 1000,
      });
    }
    // A scheduled giveaway (DRAFT, opens later) is now the newest one.
    clock.t = NOW + 30 * DAY;
    openSimpleGiveaway(
      db,
      vault,
      {
        name: 'Futuro',
        prize: { name: 'x', description: '', value: '', instructions: '' },
        opensAt: clock.t + 5 * DAY,
        cutoffAt: clock.t + 8 * DAY,
        drawAt: clock.t + 8 * DAY + 600_000,
        template: {},
        image: null,
      },
      clock.t,
    );
    const r1 = await autopilotStep(deps(db, clock, repo));
    expect(r1.backlog).toHaveLength(26);
    expect(r1.backlog![0]).toMatchObject({ kind: 'repo_cancellation', failure: 'network' });
    // Backing off: an immediate second pass does not hammer the failing destination.
    const calls = repo.jobs.length;
    await autopilotStep(deps(db, clock, repo));
    expect(repo.jobs.length).toBe(calls);
    // Destination back, retry window passed: everything goes out, oldest first.
    repo.failWith(null);
    clock.t += 31_000;
    await autopilotStep(deps(db, clock, repo));
    for (const id of ids) {
      expect(getRepoPublications(db, id).map((p) => p.kind)).toContain('repo_cancellation');
    }
    clock.t += 1000;
    const r3 = await autopilotStep(deps(db, clock, repo));
    expect(r3.backlog ?? []).toEqual([]);
  });

  it('S3: an announcement is bound to its draw and stage; a stale one is never recorded', async () => {
    const { db } = await memoryDb('production');
    const s = open(db);
    entries(db, s.id, [2]);
    const clock = { t: NOW + 100 };
    const repo = fakeRepo(clock);
    const posted: string[] = [];
    // The stage changes between preparation and dispatch → not sent.
    let flip = true;
    const d = deps(db, clock, repo, posted);
    await autopilotStep({
      ...d,
      publish: async (text, intent) => {
        if (flip) {
          flip = false;
          clock.t = CUTOFF + 1; // the cutoff passed meanwhile
        }
        return d.publish(text, intent);
      },
    });
    expect(posted).toEqual([]);
    expect(announcementEligible(db, s.id, 'chat_open', clock.t)).toBe(false);
    // A message for another draw, or after its stage, is kept only as an audit trace.
    const c = getCommitment(db, s.id)!;
    recordAnnouncement(db, {
      seasonId: s.id,
      drawId: 'qr-other',
      kind: 'chat_open',
      ref: 'twitch-chat:42:msg-1-abcdef',
      text: 'x',
      actor: 'system',
      at: NOW + 200,
    });
    recordAnnouncement(db, {
      seasonId: s.id,
      drawId: c.drawId,
      kind: 'chat_open',
      ref: 'twitch-chat:42:msg-2-abcdef',
      text: 'x',
      actor: 'system',
      at: CUTOFF + 5,
    });
    expect(
      db.$client
        .prepare("SELECT COUNT(*) AS n FROM giveaway_publications WHERE kind = 'chat_open'")
        .get(),
    ).toEqual({ n: 0 });
    expect(
      db.$client
        .prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'draw.announcement_stale'")
        .get(),
    ).toEqual({ n: 2 });
  });
});
