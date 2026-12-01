/**
 * End-to-end rehearsal of the official draw protocol (ADR-0005 v1) on an isolated
 * DEMO database, in REAL time, with a LIVE drand quicknet beacon.
 *
 *   pnpm rehearse:draw [dataDir]        (takes ~4 minutes)
 *
 * Never touches a production database (the simulator and quick season assert demo).
 */
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { openDatabase, getActiveConfig } from '@quantum-race/database';
import {
  createSeason,
  openSeason,
  getOpenSeason,
  cancelSeason,
  getSeason,
} from '@quantum-race/ticket-engine';
import { seedDemoFleet } from '@quantum-race/simulator';
import {
  confirmPublications,
  fetchVerifiedBeacon,
  finalizeDraw,
  lockWithSnapshot,
  precommitDraw,
  roundReleaseUnixMs,
  selfCheckEnvelope,
  type SeedVault,
} from '@quantum-race/giveaway-engine';

const dir = process.argv[2] ?? join(process.cwd(), '.rehearsal');
mkdirSync(dir, { recursive: true });
const vault: SeedVault = {
  seal: (s) => `demo-plain:${s.toString('hex')}`,
  unseal: (x) => Buffer.from(x.replace('demo-plain:', ''), 'hex'),
};
const sleepUntil = async (t: number, label: string) => {
  while (Date.now() < t) {
    process.stdout.write(`\r  waiting for ${label}: ${Math.ceil((t - Date.now()) / 1000)} s   `);
    await new Promise((r) => setTimeout(r, 1000));
  }
  process.stdout.write('\n');
};

const { db, close } = await openDatabase({
  filename: join(dir, 'quantum-race.demo.sqlite'),
  environment: 'demo',
});
const now = Date.now();
const open = getOpenSeason(db);
if (open) cancelSeason(db, open.id, 'rehearsal', 'replaced by a rehearsal season', now);
const s = createSeason(db, {
  name: 'DEMO — rehearsal',
  opensAt: now - 3_600_000,
  closesAt: now + 30_000,
  drawAt: now + 30_000,
  timezone: getActiveConfig(db).timezone,
  prizeSummary: 'DEMO prize',
  actor: 'rehearsal',
  at: now,
});
openSeason(db, s.id, 'rehearsal', now);
const fleet = seedDemoFleet(db, {
  size: 50,
  distribution: 'realistic',
  seed: now % 2_147_483_647,
  at: now,
});
console.log(`1. season #${s.id} open, ${fleet.viewers} pilots, ${fleet.tickets} tickets`);

const c = precommitDraw(db, vault, { seasonId: s.id, actor: 'rehearsal', at: Date.now() });
const release = Number(roundReleaseUnixMs(c.round));
console.log(
  `2. committed ${c.drawId}: ${c.commitment} → quicknet round ${c.round} at ${new Date(release).toISOString()}`,
);

await sleepUntil(getSeason(db, s.id).closesAt, 'entry cutoff');
const snap = lockWithSnapshot(db, { seasonId: s.id, actor: 'rehearsal', at: Date.now() });
console.log(
  `3. locked: snapshot ${snap.snapshotHash} (${snap.participants} pilots, ${snap.total} tickets)`,
);

confirmPublications(db, {
  seasonId: s.id,
  manifestUrl: 'https://example.invalid/rehearsal/manifest.json',
  snapshotUrl: 'https://example.invalid/rehearsal/snapshot.txt',
  actor: 'rehearsal',
  at: Date.now(),
});
console.log('4. publications confirmed → DRAW_COMMITTED');

await sleepUntil(release + 1_500, `drand round ${c.round}`);
const beacon = await fetchVerifiedBeacon(c.round);
console.log(
  `5. beacon round ${beacon.round} BLS-verified, randomness ${beacon.randomness.toString('hex')}`,
);
const result = finalizeDraw(db, vault, {
  seasonId: s.id,
  beacon,
  actor: 'rehearsal',
  at: Date.now(),
});
selfCheckEnvelope(result.envelope);
const again = finalizeDraw(db, vault, {
  seasonId: s.id,
  beacon,
  actor: 'rehearsal',
  at: Date.now(),
});
writeFileSync(join(dir, `${result.drawId}.verification.json`), result.envelopeJson);
console.log(
  `6. WINNER ${result.winnerAlias} (${result.winnerWeight}/${result.totalTickets} tickets), index ${result.index}, counter ${result.counter}`,
);
console.log(
  `   replay returns the same winner: ${again.winnerAlias === result.winnerAlias && again.replayed}`,
);
console.log(`   verification file: ${join(dir, `${result.drawId}.verification.json`)}`);
close();
