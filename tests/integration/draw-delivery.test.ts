/**
 * QR-009: states after the official result (RACING → WINNER_REVEALED →
 * PRIZE_PENDING → COMPLETED), crash recovery and prize delivery basics.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import beacons from '../fixtures/quicknet-beacons.json';
import * as svc from '../../apps/desktop/src/main/services';
import {
  QUICKNET,
  confirmPublications,
  finalizeDraw,
  getOfficialResult,
  alternatesFromEnvelope,
  getPrizeClaim,
  getPrizeContacts,
  turnDeadlineOf,
  committedRules,
  getCommitment,
  lockWithSnapshot,
  precommitDraw,
  revealWinner,
  roundReleaseUnixMs,
  verifyBeacon,
  type SeedVault,
} from '@quantum-race/giveaway-engine';
import { createSeason, getSeason, openSeason, redeemTickets } from '@quantum-race/ticket-engine';
import { recordQp } from '@quantum-race/quantum-economy';
import { getActiveConfig, type Db } from '@quantum-race/database';
import { memoryDb, viewer } from '../helpers/db.js';

const ROUND = 5_000_000n;
const RELEASE = Number(roundReleaseUnixMs(ROUND));
const SCHEDULED = RELEASE - 1;
const CUTOFF = SCHEDULED - 3_600_000;
const OPENS = CUTOFF - 10 * 86_400_000;
const DURING = CUTOFF - 86_400_000;
const AFTER = RELEASE + 60_000;

const vault: SeedVault = {
  seal: (s) => `test:${s.toString('hex')}`,
  unseal: (x) => Buffer.from(x.slice(5), 'hex'),
};
const real = beacons.rounds.find((r) => BigInt(r.round) === ROUND)!;

async function finalized() {
  const { db } = await memoryDb();
  const config = getActiveConfig(db, OPENS);
  const s = createSeason(db, {
    name: 'Feb 2024',
    opensAt: OPENS,
    closesAt: CUTOFF,
    drawAt: SCHEDULED,
    timezone: 'Europe/Madrid',
    prizeSummary: 'Aurora MR',
    actor: 't',
    at: OPENS,
  });
  openSeason(db, s.id, 'owner', OPENS);
  [3, 1, 2].forEach((n, i) => {
    const v = viewer(db, i + 1);
    recordQp(db, {
      eventId: `f${i}`,
      userId: v.id,
      kind: 'giveaway',
      amount: n * 1000,
      source: 'demo',
      ruleVersion: config.version,
      actor: 't',
      at: DURING,
    });
    redeemTickets(db, config, {
      eventId: `r${i}`,
      userId: v.id,
      seasonId: s.id,
      count: n,
      actor: 'chat',
      at: DURING,
    });
  });
  precommitDraw(db, vault, { seasonId: s.id, actor: 'owner', at: DURING });
  lockWithSnapshot(db, { seasonId: s.id, actor: 'owner', at: CUTOFF });
  confirmPublications(db, {
    seasonId: s.id,
    manifestUrl: 'https://github.com/0zzyt0/QUANTUM-RACE/blob/main/draws/m.json',
    snapshotUrl: 'https://discord.com/channels/x/y',
    actor: 'owner',
    at: CUTOFF + 60_000,
  });
  const beacon = verifyBeacon(
    {
      chainHash: QUICKNET.chainHash,
      round: String(real.round),
      randomness: real.randomness,
      signature: real.signature,
    },
    ROUND,
  );
  const result = finalizeDraw(db, vault, {
    seasonId: s.id,
    beacon,
    actor: 'owner',
    at: RELEASE + 5_000,
  });
  return { db, seasonId: s.id, result };
}

const DAY = 86_400_000;

/** Owner prize action as the screen sends it (review A1): expected state + one id. */
function prize(
  db: Db,
  p: Omit<Parameters<typeof svc.giveawayOps.prize>[1], 'expect' | 'opId'>,
  at: number,
  opId: string = randomUUID(),
  expect?: { drawId: string; rank: number; revision: number },
) {
  const c = getPrizeClaim(db, p.seasonId);
  return svc.giveawayOps.prize(
    db,
    {
      ...p,
      expect: expect ?? {
        drawId: c?.drawId ?? '',
        rank: c?.currentRank ?? 1,
        revision: c?.revision ?? 0,
      },
      opId,
    },
    at,
  );
}

describe('QR-009 after the official result', () => {
  it('first broadcast → RACING; the race reveal → PRIZE_PENDING with a claim for the stored winner', async () => {
    const { db, seasonId, result } = await finalized();
    expect(svc.markRaceStarted(db, result.drawId, 'official', AFTER)).toBe(true);
    expect(getSeason(db, seasonId).state).toBe('RACING');
    expect(svc.markRaceStarted(db, result.drawId, 'official', AFTER + 1)).toBe(false); // replay
    expect(getSeason(db, seasonId).state).toBe('RACING');

    expect(svc.revealFromRace(db, result.drawId, AFTER + 100_000)).toBe(true);
    expect(getSeason(db, seasonId).state).toBe('PRIZE_PENDING');
    const claim = getPrizeClaim(db, seasonId)!;
    expect(claim).toMatchObject({
      status: 'pending',
      winnerUserId: result.winnerUserId,
      prize: 'Aurora MR',
      drawId: result.drawId,
      claimDeadlineAt: AFTER + 100_000 + 7 * 86_400_000, // owner: 7 days in total
    });
    // A replayed race reveals again: nothing changes.
    expect(svc.revealFromRace(db, result.drawId, AFTER + 200_000)).toBe(false);
    expect(getPrizeClaim(db, seasonId)!.createdAt).toBe(AFTER + 100_000);
    // The official result is untouched.
    expect(getOfficialResult(db, seasonId)!.winnerName).toBe(result.winnerName);
  });

  it('recovery: the owner confirms a reveal straight from DRAW_FINALIZED (crash, no race)', async () => {
    const { db, seasonId } = await finalized();
    const st = svc.giveawayOps.revealWinner(db, seasonId, AFTER);
    expect(st.season!.state).toBe('PRIZE_PENDING');
    expect(st.prize).toMatchObject({ status: 'pending', prize: 'Aurora MR' });
    const states = (
      db.$client
        .prepare(
          "SELECT action FROM audit_logs WHERE target_type = 'season' AND action IN ('season.racing','season.winner_revealed','season.prize_pending') ORDER BY id",
        )
        .all() as Array<{ action: string }>
    ).map((r) => r.action);
    expect(states).toEqual(['season.racing', 'season.winner_revealed', 'season.prize_pending']);
  });

  it('delivery: contacted → delivered completes the season; nothing changes afterwards', async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    prize(db, { seasonId, action: 'contacted', note: 'DM sent', medium: 'discord' }, AFTER + 1);
    expect(getPrizeClaim(db, seasonId)).toMatchObject({
      status: 'contacted',
      contactedAt: AFTER + 1,
    });
    const before = getPrizeClaim(db, seasonId)!;
    const deliveredOp = randomUUID();
    const st = prize(db, { seasonId, action: 'delivered', note: '' }, AFTER + 2, deliveredOp);
    expect(st.season!.state).toBe('COMPLETED');
    expect(st.prize).toMatchObject({ status: 'delivered', closedAt: AFTER + 2, note: 'DM sent' });
    // Idempotent retry of the SAME action (same id, the state it saw); no other change.
    expect(() =>
      prize(db, { seasonId, action: 'delivered', note: '' }, AFTER + 3, deliveredOp, {
        drawId: before.drawId,
        rank: before.currentRank,
        revision: before.revision,
      }),
    ).not.toThrow();
    expect(getPrizeClaim(db, seasonId)!.revision).toBe(before.revision + 1);
    expect(() =>
      prize(db, { seasonId, action: 'declined', note: 'oops', reason: 'refused' }, AFTER + 4),
    ).toThrow(/already delivered/);
    // The database refuses changes behind the services.
    expect(() => db.$client.prepare("UPDATE prize_claims SET status = 'pending'").run()).toThrow();
    expect(() => db.$client.prepare('UPDATE prize_claims SET winner_user_id = 999').run()).toThrow(
      /IMMUTABLE/,
    );
    expect(() => db.$client.prepare('DELETE FROM prize_claims').run()).toThrow(/APPEND_ONLY/);
  });

  it('owner 2026-12-07: unclaimed → reserve 1 → reserve 2 → a new draw is due', async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    const claim = getPrizeClaim(db, seasonId)!;
    // The chain is the published QR-ALT-V1 order from the same draw.
    const alts = alternatesFromEnvelope(result.envelope, 2);
    expect(claim.candidates).toEqual([
      { rank: 1, userId: result.winnerUserId, name: result.winnerName },
      ...alts.map((a) => ({ rank: a.rank, userId: expect.any(Number), name: a.name })),
    ]);
    expect(new Set(claim.candidates.map((x) => x.name)).size).toBe(3);
    expect(() => prize(db, { seasonId, action: 'declined', note: '' }, AFTER + 1)).toThrow();
    prize(db, { seasonId, action: 'contacted', note: '', medium: 'discord' }, AFTER + 1);
    // Owner 2026-12-08 (A2): the winner has 3 days to answer.
    let st = prize(
      db,
      { seasonId, action: 'declined', note: 'no answer', reason: 'no_response' },
      AFTER + 3 * DAY + 1,
    );
    expect(st.prize).toMatchObject({ status: 'pending', currentRank: 2, contactedAt: null });
    st = prize(
      db,
      { seasonId, action: 'declined', note: 'not eligible', reason: 'ineligible' },
      AFTER + 3 * DAY + 2,
    );
    expect(st.prize).toMatchObject({ status: 'pending', currentRank: 3 });
    const end = AFTER + 5 * DAY + 3; // reserve 2: 2 days from the start of the turn
    st = prize(db, { seasonId, action: 'declined', note: 'no answer', reason: 'no_response' }, end);
    expect(st.prize).toMatchObject({ status: 'forfeited', currentRank: 3, closedAt: end });
    expect(st.prize!.contacts).toEqual([{ rank: 1, medium: 'discord', at: AFTER + 1 }]);
    // No silent redraw: the season waits for the new draw (ADR-0016), result untouched.
    expect(getSeason(db, seasonId).state).toBe('PRIZE_PENDING');
    expect(getOfficialResult(db, seasonId)!.winnerName).toBe(result.winnerName);
    expect(() => prize(db, { seasonId, action: 'delivered', note: '' }, end + 1)).toThrow(
      /already forfeited/,
    );
    const actions = (
      db.$client
        .prepare("SELECT action FROM audit_logs WHERE action LIKE 'prize.%' ORDER BY id")
        .all() as Array<{ action: string }>
    ).map((r) => r.action);
    expect(actions).toEqual([
      'prize.contacted',
      'prize.passed_on',
      'prize.passed_on',
      'prize.unclaimed',
    ]);
  });

  it('a reserve can receive the prize; the turn never goes back', async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    prize(db, { seasonId, action: 'declined', note: 'refused', reason: 'refused' }, AFTER + 1);
    const st = prize(db, { seasonId, action: 'delivered', note: '' }, AFTER + 2);
    expect(st.season!.state).toBe('COMPLETED');
    expect(st.prize).toMatchObject({ status: 'delivered', currentRank: 2 });
    const audit = db.$client
      .prepare("SELECT payload_json AS p FROM audit_logs WHERE action = 'season.completed'")
      .get() as { p: string };
    expect(JSON.parse(audit.p)).toMatchObject({ rank: 2 });
    expect(() =>
      db.$client.prepare("UPDATE prize_claims SET current_rank = 1, status = 'pending'").run(),
    ).toThrow();
    expect(() =>
      db.$client.prepare("UPDATE prize_claims SET candidates_json = '[]'").run(),
    ).toThrow();
  });

  it('a reveal for a draw that is not in this database does nothing', async () => {
    const { db, seasonId } = await finalized();
    expect(svc.revealFromRace(db, 'qr-2024-02-s9-demo', AFTER)).toBe(false);
    expect(getSeason(db, seasonId).state).toBe('DRAW_FINALIZED');
    expect(() =>
      prize(db, { seasonId, action: 'contacted', note: '', medium: 'discord' }, AFTER),
    ).toThrow(/no prize claim/);
  });

  it('owner 2026-12-08 (A2): 3 days for the winner, 2 for each reserve, from the start of their turn', async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    const claim = getPrizeClaim(db, seasonId)!;
    expect(claim.claimDeadlineAt).toBe(AFTER + 7 * DAY);
    expect(turnDeadlineOf(db, claim)).toEqual({ at: AFTER + 3 * DAY, perPerson: true });
    expect(() => prize(db, { seasonId, action: 'contacted', note: '' }, AFTER + 1)).toThrow(
      /how the candidate was contacted/,
    );
    // "No answer" and "period ended" wait for this person's own deadline …
    for (const reason of ['no_response', 'expired'] as const) {
      expect(() =>
        prize(db, { seasonId, action: 'declined', note: '', reason }, AFTER + 3 * DAY),
      ).toThrow(/still has time/);
    }
    // … refusal and ineligibility do not (here: the winner refuses on day 1).
    let st = prize(db, { seasonId, action: 'declined', note: '', reason: 'refused' }, AFTER + DAY);
    expect(st.prize).toMatchObject({ currentRank: 2, turnDeadlineAt: AFTER + 3 * DAY });
    expect(() =>
      prize(db, { seasonId, action: 'declined', note: '', reason: 'no_response' }, AFTER + 3 * DAY),
    ).toThrow(/still has time/);
    st = prize(
      db,
      { seasonId, action: 'declined', note: '', reason: 'expired' },
      AFTER + 3 * DAY + 1,
    );
    expect(st.prize).toMatchObject({ currentRank: 3, turnDeadlineAt: AFTER + 5 * DAY + 1 });
    const audit = db.$client
      .prepare(
        "SELECT payload_json AS p FROM audit_logs WHERE action = 'prize.passed_on' ORDER BY id",
      )
      .all() as Array<{ p: string }>;
    expect(JSON.parse(audit[1]!.p)).toMatchObject({ reason: 'expired', rank: 2 });
    expect(audit[1]!.p).not.toContain('note');
    // The rules are the ones published in the manifest before the draw.
    const rules = committedRules(getCommitment(db, seasonId)!.manifestJson)!;
    expect(rules).toMatchObject({ version: '4', candidateDays: '3,2,2', claimDays: '7' });
  });

  it('review R3: claims cannot be replaced, forged or attached to another winner', async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    const c = db.$client;
    expect(() =>
      c
        .prepare(
          `INSERT OR REPLACE INTO prize_claims (season_id, draw_id, winner_user_id, status, claim_deadline_at, candidates_json, current_rank, created_at, updated_at)
           VALUES (?, ?, ?, 'pending', ?, ?, 1, ?, ?)`,
        )
        .run(
          seasonId,
          result.drawId,
          result.winnerUserId,
          AFTER + 99_000_000,
          JSON.stringify([{ rank: 1, userId: result.winnerUserId, name: result.winnerName }]),
          AFTER,
          AFTER,
        ),
    ).toThrow(/never be replaced|must match its finalized draw|prize chain must match the draw/);
    expect(() => c.prepare("UPDATE prize_claims SET status = 'delivered'").run()).toThrow(
      /incoherent|advance its revision/,
    );
    expect(() =>
      c.prepare("UPDATE prize_claims SET status = 'contacted', contacted_at = NULL").run(),
    ).toThrow(/incoherent|advance its revision/);
    expect(() => c.prepare('DELETE FROM prize_contacts').run()).not.toThrow(); // nothing yet
    prize(db, { seasonId, action: 'contacted', note: '', medium: 'email' }, AFTER + 1);
    expect(() => c.prepare('DELETE FROM prize_contacts').run()).toThrow(/APPEND_ONLY/);
    expect(() => c.prepare("UPDATE prize_contacts SET medium = 'other'").run()).toThrow(
      /APPEND_ONLY/,
    );
  });

  it('review R2: an older unfinished prize stays reachable when the next season opens', async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    const next = createSeason(db, {
      name: 'Mar 2024',
      opensAt: AFTER + 86_400_000,
      closesAt: AFTER + 20 * 86_400_000,
      drawAt: AFTER + 21 * 86_400_000,
      timezone: 'Europe/Madrid',
      actor: 't',
      at: AFTER,
    });
    openSeason(db, next.id, 'owner', AFTER + 86_400_000);
    const st = svc.giveawayStatus(db, AFTER + 86_400_001);
    expect(st.season!.id).toBe(next.id); // the open season is shown by default…
    expect(st.unfinished).toEqual([{ seasonId, name: 'Feb 2024', state: 'PRIZE_PENDING' }]);
    // …and the older prize can be opened and handled explicitly.
    const old = svc.giveawayStatus(db, AFTER + 86_400_001, seasonId);
    expect(old.prize).toMatchObject({ status: 'pending' });
    prize(db, { seasonId, action: 'delivered', note: '' }, AFTER + 86_400_002);
    expect(getSeason(db, seasonId).state).toBe('COMPLETED');
    expect(svc.giveawayStatus(db, AFTER + 86_400_003).unfinished).toEqual([]);
  });

  it('review A1: duplicate and stale prize commands never act twice or on the wrong candidate', async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    const seen = getPrizeClaim(db, seasonId)!;
    const exp = { drawId: seen.drawId, rank: seen.currentRank, revision: seen.revision };
    // Contact retried with the same id: one contact; a separate contact is still possible.
    const contactOp = randomUUID();
    prize(
      db,
      { seasonId, action: 'contacted', note: '', medium: 'discord' },
      AFTER + 1,
      contactOp,
      exp,
    );
    prize(
      db,
      { seasonId, action: 'contacted', note: '', medium: 'discord' },
      AFTER + 1,
      contactOp,
      exp,
    );
    expect(getPrizeContacts(db, seen.id)).toHaveLength(1);
    // Duplicate decline (same id, e.g. a retry after a lost answer): advances ONCE.
    const afterContact = getPrizeClaim(db, seasonId)!;
    const declineExp = { drawId: seen.drawId, rank: 1, revision: afterContact.revision };
    const declineOp = randomUUID();
    const d1 = prize(
      db,
      { seasonId, action: 'declined', note: '', reason: 'refused' },
      AFTER + 2,
      declineOp,
      declineExp,
    );
    const d2 = prize(
      db,
      { seasonId, action: 'declined', note: '', reason: 'refused' },
      AFTER + 3,
      declineOp,
      declineExp,
    );
    expect(d1.prize!.currentRank).toBe(2);
    expect(d2.prize!.currentRank).toBe(2);
    // A stale command (prepared while it was rank 1's turn) is refused for rank 2.
    expect(() =>
      prize(db, { seasonId, action: 'delivered', note: '' }, AFTER + 4, randomUUID(), declineExp),
    ).toThrow(/changed meanwhile/);
    // The same id with a changed payload (other reason) is refused too.
    expect(() =>
      prize(
        db,
        { seasonId, action: 'declined', note: '', reason: 'ineligible' },
        AFTER + 3,
        declineOp,
        declineExp,
      ),
    ).toThrow(/another action/);
    // Any claim change behind the services must advance the revision.
    expect(() => db.$client.prepare("UPDATE prize_claims SET note = 'x'").run()).toThrow(
      /advance its revision/,
    );
    // Reusing an id for another action is refused.
    expect(() =>
      prize(db, { seasonId, action: 'delivered', note: '' }, AFTER + 4, declineOp),
    ).toThrow(/another action/);
    expect(getPrizeClaim(db, seasonId)!.status).toBe('pending');
    // The database guards it too: the revision only moves forward by one, operations are append-only.
    expect(() =>
      db.$client.prepare('UPDATE prize_claims SET revision = revision + 5').run(),
    ).toThrow(/forward by one/);
    expect(() => db.$client.prepare('DELETE FROM prize_operations').run()).toThrow(/APPEND_ONLY/);
    expect(() =>
      db.$client
        .prepare(
          "INSERT OR REPLACE INTO prize_operations (op_id, claim_id, action, rank, revision_after, at) VALUES (?, 1, 'x', 1, 9, 1)",
        )
        .run(declineOp),
    ).toThrow(/APPEND_ONLY/);
    const contactId = (
      db.$client.prepare('SELECT id FROM prize_contacts LIMIT 1').get() as { id: number }
    ).id;
    expect(() =>
      db.$client
        .prepare(
          "INSERT OR REPLACE INTO prize_contacts (id, claim_id, rank, medium, contacted_at, created_at) VALUES (?, ?, 1, 'email', 1, 1)",
        )
        .run(contactId, seen.id),
    ).toThrow(/APPEND_ONLY/);
  });
  it('QR-048 (J2): each person keeps their FULL window, even when the previous turn ended late', async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    // The winner never answers; the owner passes it on 3 days after their deadline.
    const late = AFTER + 6 * DAY;
    let st = prize(db, { seasonId, action: 'declined', note: '', reason: 'no_response' }, late);
    // Reserve 1 still gets 2 whole days from the start of their turn …
    expect(st.prize).toMatchObject({ currentRank: 2, turnDeadlineAt: late + 2 * DAY });
    // … even though that ends after the nominal 7-day total.
    expect(late + 2 * DAY).toBeGreaterThan(getPrizeClaim(db, seasonId)!.claimDeadlineAt);
    // Boundary: at the exact deadline they still have time; one ms later they do not.
    expect(() =>
      prize(db, { seasonId, action: 'declined', note: '', reason: 'expired' }, late + 2 * DAY),
    ).toThrow(/still has time/);
    st = prize(
      db,
      { seasonId, action: 'declined', note: '', reason: 'expired' },
      late + 2 * DAY + 1,
    );
    expect(st.prize).toMatchObject({ currentRank: 3, turnDeadlineAt: late + 4 * DAY + 1 });
  });

  it("QR-048 (J2): «Ha reclamado» stops that person's clock; delivery can come later", async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    // Claiming is only possible inside the person's own window (boundary included).
    const st = prize(db, { seasonId, action: 'claimed', note: '' }, AFTER + 3 * DAY);
    expect(st.prize).toMatchObject({
      status: 'claimed',
      claimedAt: AFTER + 3 * DAY,
      currentRank: 1,
    });
    // After their window: no "no answer" / "period ended", no second claim or contact.
    for (const reason of ['no_response', 'expired'] as const) {
      expect(() =>
        prize(db, { seasonId, action: 'declined', note: '', reason }, AFTER + 30 * DAY),
      ).toThrow(/already claimed/);
    }
    expect(() => prize(db, { seasonId, action: 'claimed', note: '' }, AFTER + 4 * DAY)).toThrow(
      /already claimed/,
    );
    expect(() =>
      prize(db, { seasonId, action: 'contacted', note: '', medium: 'discord' }, AFTER + 4 * DAY),
    ).toThrow(/already claimed/);
    // Delivered weeks later: completes.
    const done = prize(db, { seasonId, action: 'delivered', note: '' }, AFTER + 30 * DAY);
    expect(done.prize!.status).toBe('delivered');
    expect(getSeason(db, seasonId).state).toBe('COMPLETED');
    const audit = db.$client
      .prepare("SELECT 1 FROM audit_logs WHERE action = 'prize.claimed'")
      .all();
    expect(audit).toHaveLength(1);
  });

  it('QR-048 (J2): a late claim is refused; a claimed person who then refuses passes it on', async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    expect(() => prize(db, { seasonId, action: 'claimed', note: '' }, AFTER + 3 * DAY + 1)).toThrow(
      /window has ended/,
    );
    prize(db, { seasonId, action: 'claimed', note: '' }, AFTER + DAY);
    const st = prize(
      db,
      { seasonId, action: 'declined', note: '', reason: 'refused' },
      AFTER + 10 * DAY,
    );
    // The next person starts a fresh, full window; the claim mark does not carry over.
    expect(st.prize).toMatchObject({
      status: 'pending',
      claimedAt: null,
      currentRank: 2,
      turnDeadlineAt: AFTER + 12 * DAY,
    });
    // The database keeps status and claim time coherent.
    expect(() =>
      db.$client
        .prepare(
          "UPDATE prize_claims SET status = 'claimed', claimed_at = NULL, revision = revision + 1",
        )
        .run(),
    ).toThrow();
  });

  it('QR-048 (J3): an operation id recorded without a payload digest is never replayed', async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    const c = getPrizeClaim(db, seasonId)!;
    const legacy = randomUUID();
    db.$client
      .prepare(
        "INSERT INTO prize_operations (op_id, claim_id, action, rank, revision_after, at, intent_sha256) VALUES (?, ?, 'delivered', 1, 1, ?, NULL)",
      )
      .run(legacy, c.id, AFTER);
    expect(() => prize(db, { seasonId, action: 'delivered', note: '' }, AFTER + 1, legacy)).toThrow(
      /predates payload checks/,
    );
    expect(getPrizeClaim(db, seasonId)!.status).toBe('pending');
  });

  it('QR-048: the clock can never go back behind the last prize change', async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    prize(db, { seasonId, action: 'contacted', note: '', medium: 'email' }, AFTER + DAY);
    expect(() =>
      prize(db, { seasonId, action: 'declined', note: '', reason: 'refused' }, AFTER + 1),
    ).toThrow(/clock is behind/);
  });
  it('QR-050 (K2): database guards for claim time, next turn and early forfeiture', async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    const c = db.$client;
    const bump = (set: string) =>
      c.prepare(`UPDATE prize_claims SET ${set}, revision = revision + 1`).run();
    // Time never goes back.
    expect(() => bump(`updated_at = ${AFTER - 1}`)).toThrow(/cannot go back/);
    // A claim time outside its turn, or after the change recording it, is refused.
    expect(() =>
      bump(`status = 'claimed', claimed_at = ${AFTER - 1}, updated_at = ${AFTER + 10}`),
    ).toThrow(/inside its turn/);
    expect(() =>
      bump(`status = 'claimed', claimed_at = ${AFTER + 20}, updated_at = ${AFTER + 10}`),
    ).toThrow(/inside its turn/);
    prize(db, { seasonId, action: 'claimed', note: '' }, AFTER + DAY);
    // Once recorded, the claim time of this turn never changes.
    expect(() => bump(`claimed_at = ${AFTER + DAY + 5}, updated_at = ${AFTER + DAY + 5}`)).toThrow(
      /recorded once/,
    );
    // The next turn starts now, fresh: no carried claim, no past start time.
    expect(() =>
      bump(
        `status = 'pending', current_rank = 2, claimed_at = NULL, turn_started_at = ${AFTER}, updated_at = ${AFTER + DAY + 9}`,
      ),
    ).toThrow(/starts fresh/);
    // Forfeiting while the chain still has people in it is refused.
    expect(() =>
      bump(`status = 'forfeited', closed_at = ${AFTER + DAY + 9}, updated_at = ${AFTER + DAY + 9}`),
    ).toThrow(/still has people/);
    // The app's own path still works.
    const st = prize(
      db,
      { seasonId, action: 'declined', note: '', reason: 'refused' },
      AFTER + 2 * DAY,
    );
    expect(st.prize).toMatchObject({ currentRank: 2, status: 'pending', claimedAt: null });
  });

  it('QR-050 (K2): a prize chain that differs from the official draw is refused', async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    const c = db.$client;
    const claim = getPrizeClaim(db, seasonId)!;
    expect(claim.candidates).toHaveLength(3);
    // Simulate a tampered chain (the identity trigger normally forbids it).
    const swapped = [claim.candidates[0], claim.candidates[2], claim.candidates[1]].map((x, i) => ({
      ...x!,
      rank: i + 1,
    }));
    c.exec('DROP TRIGGER prize_claims_identity_immutable');
    c.prepare('UPDATE prize_claims SET candidates_json = ?').run(JSON.stringify(swapped));
    expect(() =>
      prize(db, { seasonId, action: 'contacted', note: '', medium: 'email' }, AFTER + 1),
    ).toThrow(/does not match the official draw/);
  });
  it('QR-051 (A4 residual): the chain is checked on creation; an empty chain only for legacy draws', async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    const c = db.$client;
    const claim = getPrizeClaim(db, seasonId)!;
    // Re-create the claim as if it were new (the no-replace and match triggers
    // are dropped here so only the chain checks decide).
    c.exec('DROP TRIGGER prize_claims_no_delete');
    c.exec('DROP TRIGGER prize_claims_no_replace');
    c.exec('DROP TRIGGER prize_claims_match_draw');
    c.prepare('DELETE FROM prize_claims').run();
    const insert = (chain: unknown[]) =>
      c
        .prepare(
          `INSERT INTO prize_claims (season_id, draw_id, winner_user_id, prize, status, claim_deadline_at, candidates_json, current_rank, turn_started_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'pending', ?, ?, 1, ?, ?, ?)`,
        )
        .run(
          seasonId,
          result.drawId,
          result.winnerUserId,
          claim.prize,
          claim.claimDeadlineAt,
          JSON.stringify(chain),
          claim.createdAt,
          claim.createdAt,
          claim.createdAt,
        );
    const [w, r1, r2] = claim.candidates;
    expect(() => insert([])).toThrow(/prize chain is missing/); // reserves were published
    expect(() => insert([w])).toThrow(/must match the draw/); // too short
    expect(() => insert([w, r1, { ...r2!, userId: 999_999 }])).toThrow(/must match the draw/); // outsider
    expect(() => insert([w, r1, { ...r1!, rank: 3 }])).toThrow(/must match the draw/); // twice
    expect(() => insert([w, { ...r2!, rank: 3 }, { ...r1!, rank: 2 }])).toThrow(
      /must match the draw/,
    ); // ranks
    insert([w, r1, r2]);
    expect(getPrizeClaim(db, seasonId)!.candidates).toHaveLength(3);
    // The service refuses an emptied chain when reserves were published.
    c.exec('DROP TRIGGER prize_claims_identity_immutable');
    c.prepare("UPDATE prize_claims SET candidates_json = '[]'").run();
    expect(() =>
      prize(db, { seasonId, action: 'contacted', note: '', medium: 'email' }, AFTER + 1),
    ).toThrow(/prize chain is missing/);
  });
  it('QR-052 (owner 2026-12-08): a timely answer can be recorded after the deadline, with both times', async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    const deadline = AFTER + 3 * DAY;
    const later = deadline + DAY; // the owner records it a day after the deadline
    // Without the answer time it is refused (as before).
    expect(() => prize(db, { seasonId, action: 'claimed', note: 'discord' }, later)).toThrow(
      /record when they answered/,
    );
    // The answer time must be inside the turn, not in the future, with a note.
    expect(() =>
      prize(db, { seasonId, action: 'claimed', note: 'discord', respondedAt: deadline + 1 }, later),
    ).toThrow(/after their deadline/);
    expect(() =>
      prize(db, { seasonId, action: 'claimed', note: 'discord', respondedAt: AFTER - 1 }, later),
    ).toThrow(/before their turn started/);
    expect(() =>
      prize(db, { seasonId, action: 'claimed', note: 'discord', respondedAt: later + 1 }, later),
    ).toThrow(/cannot be in the future/);
    expect(() =>
      prize(db, { seasonId, action: 'claimed', note: '', respondedAt: deadline - 5 }, later),
    ).toThrow(/how and where the person answered/);
    // Accepted at the exact deadline, recorded a day later; retry with the same id changes nothing.
    const op = randomUUID();
    const st = prize(
      db,
      { seasonId, action: 'claimed', note: 'replied on Discord', respondedAt: deadline },
      later,
      op,
    );
    expect(st.prize).toMatchObject({ status: 'claimed', claimedAt: deadline, currentRank: 1 });
    const again = prize(
      db,
      { seasonId, action: 'claimed', note: 'replied on Discord', respondedAt: deadline },
      later,
      op,
      { drawId: result.drawId, rank: 1, revision: 0 },
    );
    expect(again.prize!.revision).toBe(st.prize!.revision);
    const audit = db.$client
      .prepare("SELECT payload_json AS p FROM audit_logs WHERE action = 'prize.claimed'")
      .all() as Array<{ p: string }>;
    expect(audit).toHaveLength(1);
    expect(JSON.parse(audit[0]!.p)).toMatchObject({
      respondedAt: deadline,
      recordedAt: later,
      late: true,
    });
    expect(audit[0]!.p).not.toContain('Discord'); // the note stays private
  });

  it('QR-052: a late record never undoes a turn that already passed on', async () => {
    const { db, seasonId, result } = await finalized();
    revealWinner(db, { drawId: result.drawId, actor: 'system', at: AFTER });
    const seen = getPrizeClaim(db, seasonId)!;
    const asSeen = { drawId: seen.drawId, rank: 1, revision: seen.revision };
    // The winner's window ends and the prize passes to reserve 1.
    prize(
      db,
      { seasonId, action: 'declined', note: '', reason: 'no_response' },
      AFTER + 3 * DAY + 1,
    );
    // A late record prepared for the winner is refused: it is reserve 1's turn now.
    expect(() =>
      prize(
        db,
        { seasonId, action: 'claimed', note: 'replied on time', respondedAt: AFTER + DAY },
        AFTER + 3 * DAY + 2,
        randomUUID(),
        asSeen,
      ),
    ).toThrow(/changed meanwhile/);
    // And for reserve 1 an answer time before their own turn is refused.
    expect(() =>
      prize(
        db,
        { seasonId, action: 'claimed', note: 'replied', respondedAt: AFTER + DAY },
        AFTER + 3 * DAY + 2,
      ),
    ).toThrow(/before their turn started/);
    expect(getPrizeClaim(db, seasonId)).toMatchObject({ currentRank: 2, status: 'pending' });
  });
});
