import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bytes, calculate, digest, expectedRound, hex, verifyEnvelope } from './verify.js';
import vectors from './vectors.json';

const fixture = readFileSync(
  new URL('../../../tests/fixtures/draw-v1-real-demo-envelope.json', import.meta.url),
  'utf8',
);
const proof = () =>
  JSON.parse(fixture) as {
    schemaVersion: string;
    drawId: string;
    seed: string;
    commitment: string;
    snapshotHash: string;
    totalTickets: string;
    winnerName: string;
    index: string;
    counter: string;
    participants: { name: string; weight: string }[];
    beacon: { signature: string; randomness: string; round: string; chainHash: string };
  };

describe('independent draw verifier', () => {
  it.each(vectors)('reproduces $drawId', async (v) => {
    const actual = await calculate(
      v.drawId,
      v.weights.map((weight, i) => ({ name: `PILOT-${i + 1}`, weight })),
      bytes(BigInt(v.seed).toString(16).padStart(64, '0'), 32),
      123456n,
      bytes('a5'.repeat(32), 32),
    );
    expect(actual).toMatchObject({
      commitment: v.commitment,
      snapshotHash: v.snapshotHash,
      block: v.block,
      index: v.index,
      counter: '0',
      winnerName: v.winnerName,
    });
  });

  it('pins the first round strictly after the minimum release time', () => {
    const genesis = 1692803367000n;
    expect(expectedRound(genesis, genesis)).toBe(42n);
    expect(expectedRound(genesis, genesis + 120001n)).toBe(42n);
    expect(expectedRound(genesis, genesis + 123000n)).toBe(43n);
  });

  it('authenticates the real rehearsal proof independently', async () => {
    expect(await verifyEnvelope(fixture)).toMatchObject({
      math: 'valid',
      beacon: 'valid',
      publication: 'unconfirmed',
      winnerName: 'voidcutlass27',
      winnerWeight: '20',
      totalTickets: '309',
      index: '289',
      demo: true,
    });
  });

  it.each([
    'seed',
    'commitment',
    'snapshotHash',
    'winnerName',
    'index',
    'counter',
    'totalTickets',
  ] as const)('rejects a modified %s', async (field) => {
    const p = proof();
    p[field] = field === 'winnerName' ? 'fakewinner' : '1';
    expect((await verifyEnvelope(JSON.stringify(p))).math).toBe('invalid');
  });

  it('rejects duplicate keys, including escaped keys', async () => {
    const duplicate = fixture.replace(
      '"schemaVersion"',
      '"schemaVersion":"2","schemaVersi\\u006fn"',
    );
    expect((await verifyEnvelope(duplicate)).math).toBe('invalid');
  });

  it('rejects reordered and duplicate rows, invalid weights, and obsolete envelopes', async () => {
    const variants = [
      { ...proof(), participants: proof().participants.reverse() },
      { ...proof(), participants: [...proof().participants, proof().participants[0]] },
      { ...proof(), participants: [{ name: 'pilot', weight: '01' }] },
      { ...proof(), participants: [{ name: 'pilot', weight: '0' }] },
      { ...proof(), participants: [{ name: 'pilot', weight: 1 }] },
      { ...proof(), schemaVersion: '1' },
    ];
    for (const p of variants) {
      expect((await verifyEnvelope(JSON.stringify(p))).math).toBe('invalid');
    }
  });

  it('rejects a forged signature even with recalculated randomness and draw fields', async () => {
    const p = proof();
    p.beacon.signature = '00'.repeat(48);
    p.beacon.randomness = hex(await digest(bytes(p.beacon.signature, 48)));
    const r = await calculate(
      p.drawId,
      p.participants,
      bytes(p.seed, 32),
      BigInt(p.beacon.round),
      bytes(p.beacon.randomness, 32),
    );
    p.counter = r.counter;
    p.index = r.index;
    p.winnerName = r.winnerName;
    expect(await verifyEnvelope(JSON.stringify(p))).toMatchObject({
      math: 'valid',
      beacon: 'invalid',
      publication: 'unconfirmed',
    });
  });

  it('rejects a different round even when it contains a valid signature', async () => {
    const p = proof();
    p.beacon.round = String(BigInt(p.beacon.round) + 1n);
    expect((await verifyEnvelope(JSON.stringify(p))).math).toBe('invalid');
  });
});
