/** QR-005 core: ADR-0005 v1 conformance (pure functions, no database). */
import { describe, expect, it } from 'vitest';
import vectors from '../fixtures/draw-v1-vectors.json';
import beacons from '../fixtures/quicknet-beacons.json';
import {
  QUICKNET,
  buildSnapshot,
  deriveBlock,
  draw,
  fetchVerifiedBeacon,
  firstRoundAfter,
  roundReleaseUnixMs,
  rowForIndex,
  sha256,
  targetRound,
  uniformIndex,
  verifyBeacon,
  type FetchLike,
} from '@quantum-race/giveaway-engine';

const seedBytes = (n: string) => Buffer.from(BigInt(n).toString(16).padStart(64, '0'), 'hex');
const G = BigInt(QUICKNET.genesisUnixMs);

describe('shared ADR-0005 vectors (generated independently by ChatGPT in Python)', () => {
  it.each(vectors.vectors)('$drawId', (v) => {
    const seed = seedBytes(v.seedInteger);
    expect(sha256(seed).toString('hex')).toBe(v.commitment);
    const snap = buildSnapshot(
      v.drawId,
      v.weights.map((w, i) => ({ name: `PILOT-${i + 1}`, weight: BigInt(w) })),
    );
    expect(snap.hash.toString('hex')).toBe(v.snapshotHash);
    const inputs = {
      seed,
      chainHash: Buffer.from(vectors.chainHash, 'hex'),
      round: BigInt(vectors.round),
      snapshotHash: snap.hash,
      randomness: Buffer.from(vectors.randomness, 'hex'),
    };
    const r = draw(inputs, snap.rows, snap.total);
    expect(r.block.toString('hex')).toBe(v.block);
    expect(r.counter.toString()).toBe(v.counter);
    expect(r.index.toString()).toBe(v.index);
    expect(r.winner.name).toBe(v.winnerName);
  });

  it('snapshot bytes match the ADR example for vector-03', () => {
    const snap = buildSnapshot('vector-03', [
      { name: 'PILOT-1', weight: 1n },
      { name: 'PILOT-2', weight: 1n },
    ]);
    expect(snap.bytes.toString('utf8')).toBe('QR-SNAPSHOT-V1\nvector-03\nPILOT-1\t1\nPILOT-2\t1\n');
  });
});

describe('rejection sampling and interval lookup (ADR injectable-block cases)', () => {
  const ff = Buffer.alloc(32, 0xff);
  it('N=3: ff…ff is rejected, next block 00…02 → index 2 at counter 1', () => {
    const two = Buffer.alloc(32);
    two[31] = 2;
    expect(uniformIndex(3n, (c) => (c === 0n ? ff : two))).toEqual({ index: 2n, counter: 1n });
  });
  it('N=3: ff…fe is accepted at counter 0 → index 2', () => {
    const fe = Buffer.alloc(32, 0xff);
    fe[31] = 0xfe;
    expect(uniformIndex(3n, () => fe)).toEqual({ index: 2n, counter: 0n });
  });
  it('N=1: ff…ff is accepted → index 0', () => {
    expect(uniformIndex(1n, () => ff)).toEqual({ index: 0n, counter: 0n });
  });
  it('weights 1,3,6 map indices to [lower, upper) intervals', () => {
    const rows = buildSnapshot('x', [
      { name: 'PILOT-1', weight: 1n },
      { name: 'PILOT-2', weight: 3n },
      { name: 'PILOT-3', weight: 6n },
    ]).rows;
    expect([0n, 1n, 3n, 4n, 9n].map((i) => rowForIndex(rows, i).name)).toEqual([
      'PILOT-1',
      'PILOT-2',
      'PILOT-2',
      'PILOT-3',
      'PILOT-3',
    ]);
    expect(() => rowForIndex(rows, 10n)).toThrow();
  });
  it('a one-ticket pilot owns exactly one index', () => {
    const rows = buildSnapshot('x', [
      { name: 'A', weight: 999n },
      { name: 'B', weight: 1n },
    ]).rows;
    expect(rowForIndex(rows, 998n).name).toBe('A');
    expect(rowForIndex(rows, 999n).name).toBe('B');
  });
});

describe('snapshot canonicalization', () => {
  it('is independent of source order and sorts by ASCII bytes', () => {
    const a = buildSnapshot('d', [
      { name: 'ORION-B', weight: 2n },
      { name: 'NOVA-1', weight: 1n },
      { name: 'ORION-A', weight: 3n },
    ]);
    const b = buildSnapshot('d', [
      { name: 'ORION-A', weight: 3n },
      { name: 'ORION-B', weight: 2n },
      { name: 'NOVA-1', weight: 1n },
    ]);
    expect(a.hash.equals(b.hash)).toBe(true);
    expect(a.rows.map((r) => r.name)).toEqual(['NOVA-1', 'ORION-A', 'ORION-B']);
  });
  it.each([
    ['empty', []],
    ['zero weight', [{ name: 'A', weight: 0n }]],
    ['negative weight', [{ name: 'A', weight: -1n }]],
    [
      'duplicate name',
      [
        { name: 'A', weight: 1n },
        { name: 'A', weight: 2n },
      ],
    ],
    ['name with a space', [{ name: 'a b', weight: 1n }]],
    ['name with a tab', [{ name: 'a\tb', weight: 1n }]],
    ['non-ASCII name', [{ name: 'ñandú', weight: 1n }]],
    [
      'total over 2^63-1',
      [
        { name: 'A', weight: 9223372036854775807n },
        { name: 'B', weight: 1n },
      ],
    ],
  ])('rejects %s', (_n, rows) => {
    expect(() => buildSnapshot('d', rows as Array<{ name: string; weight: bigint }>)).toThrow();
  });
  it('rejects invalid draw ids', () => {
    expect(() => buildSnapshot('Bad_ID', [{ name: 'A', weight: 1n }])).toThrow();
  });
});

describe('beacon round rule (quicknet, 3 s period)', () => {
  it('matches the ADR examples', () => {
    expect(firstRoundAfter(G + 120_000n)).toBe(42n);
    expect(firstRoundAfter(G + 119_999n)).toBe(41n);
    expect(roundReleaseUnixMs(1n)).toBe(G);
  });
  it('target = first round strictly after max(cutoff + 120 s, scheduled draw)', () => {
    const cutoff = Number(G) + 1_000_000;
    expect(targetRound(cutoff, cutoff)).toBe(firstRoundAfter(BigInt(cutoff + 120_000)));
    expect(targetRound(cutoff, cutoff + 3_600_000)).toBe(
      firstRoundAfter(BigInt(cutoff + 3_600_000)),
    );
    const r = targetRound(cutoff, cutoff);
    expect(roundReleaseUnixMs(r)).toBeGreaterThan(BigInt(cutoff + 120_000));
    expect(roundReleaseUnixMs(r - 1n)).toBeLessThanOrEqual(BigInt(cutoff + 120_000));
  });
  it('refuses times before genesis', () => {
    expect(() => firstRoundAfter(G - 1n)).toThrow();
  });
});

describe('beacon verification (real signed quicknet rounds)', () => {
  const info = beacons.chainInfo;
  it('pinned constants match the official chain info', () => {
    expect(info.hash).toBe(QUICKNET.chainHash);
    expect(info.public_key).toBe(QUICKNET.publicKey);
    expect(info.genesis_time * 1000).toBe(QUICKNET.genesisUnixMs);
    expect(info.period * 1000).toBe(QUICKNET.periodMs);
    expect(info.schemeID).toBe(QUICKNET.scheme);
  });

  it.each(beacons.rounds)('round $round verifies', (b) => {
    const v = verifyBeacon(
      {
        chainHash: QUICKNET.chainHash,
        round: String(b.round),
        randomness: b.randomness,
        signature: b.signature,
      },
      BigInt(b.round),
    );
    expect(v.randomness.toString('hex')).toBe(b.randomness);
  });

  const r = beacons.rounds[0]!;
  const good = {
    chainHash: QUICKNET.chainHash,
    round: String(r.round),
    randomness: r.randomness,
    signature: r.signature,
  };
  it.each([
    ['another round', { ...good, round: String(r.round + 1) }, BigInt(r.round + 1)],
    ['round different from the committed one', good, BigInt(r.round + 1)],
    ['forged randomness', { ...good, randomness: 'ff'.repeat(32) }, BigInt(r.round)],
    [
      'flipped signature bit',
      { ...good, signature: `${r.signature.slice(0, -1)}${r.signature.endsWith('0') ? '1' : '0'}` },
      BigInt(r.round),
    ],
    ['other chain', { ...good, chainHash: '00'.repeat(32) }, BigInt(r.round)],
  ])('rejects %s', (_n, proof, expected) => {
    expect(() => verifyBeacon(proof, expected)).toThrow();
  });

  it('fetch: uses the SAME round from the next relay when one relay lies; never another round', async () => {
    const urls: string[] = [];
    const fake: FetchLike = async (url) => {
      urls.push(url);
      const lying = urls.length === 1;
      return {
        ok: true,
        json: async () => ({
          round: r.round,
          randomness: lying ? 'ff'.repeat(32) : r.randomness,
          signature: r.signature,
        }),
      };
    };
    const v = await fetchVerifiedBeacon(BigInt(r.round), fake);
    expect(v.round).toBe(BigInt(r.round));
    expect(urls).toHaveLength(2);
    expect(urls.every((u) => u.endsWith(`/public/${r.round}`))).toBe(true);
  });

  it('fetch: fails closed when no relay returns a valid beacon', async () => {
    const fake: FetchLike = async () => ({
      ok: true,
      json: async () => ({ round: r.round, randomness: r.randomness, signature: 'ab'.repeat(48) }),
    });
    await expect(fetchVerifiedBeacon(BigInt(r.round), fake)).rejects.toThrow(/no relay/);
  });
});

describe('determinism', () => {
  it('the same inputs always give the same block and winner', () => {
    const snap = buildSnapshot('d', [
      { name: 'A', weight: 5n },
      { name: 'B', weight: 7n },
    ]);
    const inputs = {
      seed: Buffer.alloc(32, 1),
      chainHash: Buffer.from(QUICKNET.chainHash, 'hex'),
      round: 99n,
      snapshotHash: snap.hash,
      randomness: Buffer.alloc(32, 2),
    };
    expect(deriveBlock(inputs, 0n).equals(deriveBlock(inputs, 0n))).toBe(true);
    expect(draw(inputs, snap.rows, snap.total)).toEqual(draw(inputs, snap.rows, snap.total));
  });
});

describe('real rehearsal envelope (live quicknet round, demo data)', () => {
  it('self-checks and its beacon BLS signature verifies', async () => {
    const { default: env } = await import('../fixtures/draw-v1-real-demo-envelope.json');
    const { selfCheckEnvelope } = await import('@quantum-race/giveaway-engine');
    expect(() => selfCheckEnvelope(env as never)).not.toThrow();
    expect(() => verifyBeacon(env.beacon, BigInt(env.beacon.round))).not.toThrow();
    const tampered = {
      ...env,
      winnerName: env.participants.find((p) => p.name !== env.winnerName)!.name,
    };
    expect(() => selfCheckEnvelope(tampered as never)).toThrow(/winner/);
  });
});
