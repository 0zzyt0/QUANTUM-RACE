/**
 * QR-045: public verification repository — publisher (fake GitHub), recorded
 * evidence checks, post-reveal and cancellation records, privacy, DEMO isolation.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import beacons from '../fixtures/quicknet-beacons.json';
import {
  DEMO_REF,
  QUICKNET,
  cancelDraw,
  drawFolder,
  finalizeDraw,
  getCommitment,
  getRepoPublications,
  recordRepoPublication,
  revealWinner,
  roundReleaseUnixMs,
  verifyBeacon,
  type SeedVault,
} from '@quantum-race/giveaway-engine';
import { getSeason, redeemTickets } from '@quantum-race/ticket-engine';
import { recordQp, upsertViewer } from '@quantum-race/quantum-economy';
import { getActiveConfig, type Db } from '@quantum-race/database';
import {
  PublicDrawsRuntime,
  publishFile,
  verifyDestination,
  type PublicRepoConfig,
} from '../../apps/desktop/src/main/public-draws';
import {
  autopilotStep,
  openSimpleGiveaway,
  type AutopilotDeps,
} from '../../apps/desktop/src/main/simple-giveaway';
import { memoryDb } from '../helpers/db.js';
import { fakeGitHub, fakeRepo } from '../helpers/repo.js';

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

function open(db: Db) {
  return openSimpleGiveaway(
    db,
    vault,
    {
      name: 'Sorteo',
      prize: { name: 'Aurora MR', description: '', value: '', instructions: '' },
      opensAt: NOW,
      cutoffAt: CUTOFF,
      drawAt: DRAW,
      template: {},
      image: null,
    },
    NOW,
  );
}

function entries(db: Db, seasonId: number, tickets: number[]) {
  const config = getActiveConfig(db, NOW);
  tickets.forEach((n, i) => {
    const v = upsertViewer(
      db,
      {
        twitchUserId: String(700 + i),
        login: `pilot${i}`,
        displayName: `Pilot${i}`,
        isFollower: false,
      },
      NOW,
    );
    recordQp(db, {
      eventId: `q${i}`,
      userId: v.id,
      kind: 'giveaway',
      amount: n * 1000,
      source: 'demo',
      ruleVersion: 1,
      actor: 't',
      at: NOW + 1,
    });
    redeemTickets(db, config, {
      eventId: `r${i}`,
      userId: v.id,
      seasonId,
      count: n,
      actor: 'chat',
      at: NOW + 1,
    });
  });
}

function deps(
  db: Db,
  clock: { t: number },
  repo = fakeRepo(clock),
  posted: string[] = [],
): AutopilotDeps {
  return {
    run: async (work) => work(db),
    publishRepo: repo.publishRepo,
    publish: async (text) => {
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
  fullName: '0zzyt0/QUANTUM-RACE-PUBLIC-DRAWS',
  branch: 'main',
  verifiedAt: 0,
};
const PATH = 'draws/2024/02/qr-test/manifest.json';

describe('QR-045 publisher against a fake GitHub', () => {
  it('verifies the destination: fine-grained token, public, writable, same identity', async () => {
    const gh = fakeGitHub();
    await expect(
      verifyDestination('0zzyt0', 'QUANTUM-RACE-PUBLIC-DRAWS', TOKEN, gh.fetchImpl),
    ).resolves.toMatchObject({
      repoId: 4242,
      branch: 'main',
    });
    await expect(
      verifyDestination(
        '0zzyt0',
        'QUANTUM-RACE-PUBLIC-DRAWS',
        'ghp_' + 'A'.repeat(36),
        gh.fetchImpl,
      ),
    ).rejects.toThrow(/token_format/);
    await expect(verifyDestination('0zzyt0', 'other', TOKEN, gh.fetchImpl)).rejects.toThrow(
      /not_found/,
    );
    for (const [opts, reason] of [
      [{ private: true }, 'private'],
      [{ archived: true }, 'archived'],
      [{ push: false }, 'no_write'],
    ] as const) {
      await expect(
        verifyDestination('0zzyt0', 'QUANTUM-RACE-PUBLIC-DRAWS', TOKEN, fakeGitHub(opts).fetchImpl),
      ).rejects.toThrow(reason);
    }
    await expect(
      verifyDestination(
        '0zzyt0',
        'QUANTUM-RACE-PUBLIC-DRAWS',
        TOKEN,
        fakeGitHub({ id: 9 }).fetchImpl,
        4242,
      ),
    ).rejects.toThrow(/identity_changed/);
    await expect(
      verifyDestination(
        '0zzyt0',
        'QUANTUM-RACE-PUBLIC-DRAWS',
        TOKEN,
        fakeGitHub({ offline: true }).fetchImpl,
      ),
    ).rejects.toThrow(/network/);
  });

  it('create-only upload, public read-back, idempotent retry, conflict refused; token never anonymous', async () => {
    const gh = fakeGitHub();
    const bytes = Buffer.from('{"a":1}');
    const a = await publishFile(CFG, TOKEN, PATH, bytes, 'm', gh.fetchImpl, () => 1000);
    expect(a.url).toMatch(
      /^https:\/\/github\.com\/0zzyt0\/QUANTUM-RACE-PUBLIC-DRAWS\/blob\/[0-9a-f]{40}\/draws\/2024\/02\/qr-test\/manifest\.json$/,
    );
    expect(a.evidence).toMatchObject({ path: PATH, ackAt: 1000, readBackAt: 1000 });
    // Same bytes again (e.g. after a timeout): same commit, nothing rewritten.
    const b = await publishFile(CFG, TOKEN, PATH, bytes, 'm', gh.fetchImpl, () => 2000);
    expect(b.evidence.commitSha).toBe(a.evidence.commitSha);
    expect(gh.calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
    await expect(
      publishFile(CFG, TOKEN, PATH, Buffer.from('{"a":2}'), 'm', gh.fetchImpl),
    ).rejects.toThrow(/conflict/);
    // The read-back is anonymous; every API call carries the token, raw ones never do.
    expect(gh.calls.filter((c) => c.url.startsWith('https://raw.')).every((c) => !c.auth)).toBe(
      true,
    );
    await expect(
      publishFile(CFG, TOKEN, '../../etc/passwd', bytes, 'm', gh.fetchImpl),
    ).rejects.toThrow(/provider/);
  });

  it('a public read-back that differs is never accepted', async () => {
    const gh = fakeGitHub({ corruptRaw: true });
    await expect(
      publishFile(CFG, TOKEN, PATH, Buffer.from('x'), 'm', gh.fetchImpl),
    ).rejects.toThrow(/readback_mismatch/);
  });

  it('runtime: no secure storage → nothing stored; token sealed and never in info()', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qr044-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const gh = fakeGitHub();
    const off = new PublicDrawsRuntime(
      dir,
      { available: () => false, seal: (x) => x, unseal: (x) => x },
      gh.fetchImpl,
    );
    await expect(off.configure('0zzyt0', 'QUANTUM-RACE-PUBLIC-DRAWS', TOKEN, 1)).rejects.toThrow(
      /credential storage/,
    );
    expect(readdirSync(dir)).toEqual([]);
    const rt = new PublicDrawsRuntime(
      dir,
      {
        available: () => true,
        seal: (x) => Buffer.from(x).reverse().toString('base64'),
        unseal: (x) => Buffer.from(x, 'base64').reverse().toString(),
      },
      gh.fetchImpl,
    );
    const info = await rt.configure('0zzyt0', 'QUANTUM-RACE-PUBLIC-DRAWS', TOKEN, 5);
    expect(info).toMatchObject({
      configured: true,
      fullName: '0zzyt0/QUANTUM-RACE-PUBLIC-DRAWS',
      verifiedAt: 5,
    });
    expect(JSON.stringify(info)).not.toContain(TOKEN);
    for (const f of readdirSync(dir))
      expect(readFileSync(join(dir, f), 'utf8')).not.toContain(TOKEN);
    await rt.publish(PATH, Buffer.from('{}'), 'm');
    rt.clear();
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe('QR-045 recorded evidence', () => {
  it('refuses wrong bytes, wrong path, wrong URL, late or out-of-order times; DEMO never publishes', async () => {
    const { db } = await memoryDb('production');
    const s = open(db);
    const c = getCommitment(db, s.id)!;
    const clock = { t: NOW + 10 };
    const repo = fakeRepo(clock);
    const folder = drawFolder(c.drawId, c.cutoffUnixMs, 'Europe/Madrid');
    const good = await repo.publishRepo!(
      `${folder}/manifest.json`,
      Buffer.from(c.manifestJson),
      'm',
    );
    const rec = (over: Partial<Parameters<typeof recordRepoPublication>[1]>) =>
      recordRepoPublication(db, {
        seasonId: s.id,
        kind: 'repo_manifest',
        url: good.url,
        evidence: good.evidence,
        actor: 'system',
        at: NOW + 20,
        ...over,
      });
    expect(() => rec({ evidence: { ...good.evidence, sha256: '0'.repeat(64) } })).toThrow(/differ/);
    expect(() => rec({ url: good.url.replace('manifest.json', 'result.json') })).toThrow(
      /not this draw file/,
    );
    expect(() => rec({ url: 'https://evil.example/x', evidence: good.evidence })).toThrow(
      /invalid publication/,
    );
    expect(() => rec({ url: DEMO_REF, evidence: null })).toThrow(/invalid publication/);
    expect(() => rec({ evidence: { ...good.evidence, providerAt: CUTOFF } })).toThrow(/too late/);
    expect(() =>
      rec({ evidence: { ...good.evidence, ackAt: c.createdAt - 1, readBackAt: c.createdAt - 1 } }),
    ).toThrow(/before the record/);
    expect(() =>
      rec({ evidence: { ...good.evidence, readBackAt: good.evidence.ackAt - 1 } }),
    ).toThrow(/not in order/);
    expect(rec({}).kind).toBe('repo_manifest');
    expect(rec({ url: good.url }).url).toBe(good.url); // idempotent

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
});

describe('QR-045 full production lifecycle with a public record', () => {
  it('manifest → snapshot → (draw) → nothing before the reveal → verification + result → announcement', async () => {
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
    // Draw (the app gates this in production; the engine path is exercised here).
    const result = finalizeDraw(db, vault, {
      seasonId: s.id,
      beacon: beacon(),
      actor: 'owner',
      at: RELEASE + 5000,
    });
    clock.t = RELEASE + 6000;
    await autopilotStep(deps(db, clock, repo, posted));
    // No seed, winner or reserves public before the race reveal.
    expect([...repo.files.keys()].some((p) => /verification|result/.test(p))).toBe(false);
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: RELEASE + 60_000 });
    clock.t = RELEASE + 61_000;
    await autopilotStep(deps(db, clock, repo, posted));
    const kinds = getRepoPublications(db, s.id)
      .map((p) => p.kind)
      .sort();
    expect(kinds).toEqual(['repo_manifest', 'repo_result', 'repo_snapshot', 'repo_verification']);
    const verification = [...repo.files.entries()]
      .find(([p]) => p.endsWith('verification.json'))![1]
      .toString();
    expect(verification).toBe(result.envelopeJson);
    const res = JSON.parse(
      [...repo.files.entries()].find(([p]) => p.endsWith('result.json'))![1].toString(),
    );
    expect(res).toMatchObject({
      kind: 'QR-RESULT-V1',
      winner: result.winnerName,
      reservesAlgorithm: 'QR-ALT-V1',
    });
    expect(res.reserves).toHaveLength(2);
    expect(posted.at(-1)).toMatch(new RegExp(`^chat_result .*${result.winnerName}$`));
    // Only public fields: no internal/Twitch IDs, display names or QP balances.
    for (const [, b] of repo.files) {
      const text = b.toString();
      expect(text).not.toMatch(/userId|twitch_user_id|displayName|display_name|balance/i);
      for (let i = 0; i < 3; i++) expect(text).not.toContain(String(700 + i));
      expect(text).not.toContain(`Pilot${0}`);
    }
  });

  it('a public cancellation is published as cancellation.json', async () => {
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
    expect(getRepoPublications(db, s.id).map((p) => p.kind)).toContain('repo_cancellation');
    expect([...repo.files.keys()].some((p) => p.endsWith('/cancellation.json'))).toBe(true);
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
