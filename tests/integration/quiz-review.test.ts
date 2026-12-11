/**
 * QR-028 cross-review (ChatGPT, 2026-12-08) Q1–Q4 and Q6: atomic podium
 * reward, main-owned results import intent, durable question cycles, SQL
 * insert guards, strict replay and delayed chat across boundaries.
 * Synthetic bank only.
 */
import { describe, expect, it } from 'vitest';
import { LEVEL_IDS, type QuizQuestion } from '@quantum-race/quiz-engine';
import { awardQuizPodium, getTicketBalance, getWalletBalance } from '@quantum-race/ticket-engine';
import { getActiveConfig, saveConfig, setEarningControl, type Db } from '@quantum-race/database';
import { QuizHub } from '@quantum-race/overlay-server';
import {
  abandonQuiz,
  answerQuiz,
  closeQuizQuestion,
  confirmQuizResults,
  createQuiz,
  importQuizBank,
  joinQuiz,
  loadQuiz,
  nextQuestion,
  prepareQuizResults,
  quizBankStatus,
  quizAudioEvents,
  quizPublicState,
  rewardExpectation,
  rewardQuiz,
  voidOpenQuestionAfterRestart,
} from '../../apps/desktop/src/main/quiz';
import { quizChatTime } from '../../apps/desktop/src/main/chat';
import { memoryDb, openDecemberSeason, T0, viewer } from '../helpers/db.js';

const W = 20_000;

function bank(count = 16, prefix = 'TST') {
  const per = count / LEVEL_IDS.length;
  const questions: QuizQuestion[] = [];
  let n = 0;
  for (const level of LEVEL_IDS) {
    for (let i = 0; i < per; i++) {
      n++;
      const correct = (['A', 'B', 'C', 'D'] as const)[n % 4]!;
      questions.push({
        id: `${prefix}-${String(n).padStart(3, '0')}`,
        difficulty: level,
        category: 'TEST',
        question: `Synthetic ${prefix} question ${n}?`,
        options: (['A', 'B', 'C', 'D'] as const).map((id) => ({ id, text: `Option ${id} ${n}` })),
        correctOptionId: correct,
        correctAnswer: `Option ${correct} ${n}`,
        explanation: 'Because.',
        points: 100,
        sources: [],
      });
    }
  }
  return {
    title: 'Synthetic',
    language: 'es-ES',
    version: prefix,
    questionCount: questions.length,
    levels: LEVEL_IDS.map((id) => ({ id, points: 100, questionCount: per })),
    questions,
  };
}

async function setup(players = 3) {
  const { db } = await memoryDb('demo');
  expect(importQuizBank(db, bank(), 'owner', T0).ok).toBe(true);
  const ids = Array.from({ length: players }, (_, i) => viewer(db, i + 1).id);
  return { db, ids };
}

const sql = (db: Db, q: string, ...args: unknown[]) => db.$client.prepare(q).run(...args);
const correctOf = (db: Db, id: string) => loadQuiz(db, id).game.current!.correctLabel;

/** A finished game: P0 answers right, the others stay silent and crash. */
function finishedQuiz(db: Db, ids: number[], at = T0) {
  const id = createQuiz(db, 'owner', at).session.id;
  ids.forEach((u, i) =>
    joinQuiz(db, id, { userId: u, displayName: `P${i}`, isSubscriber: false }, at + 1),
  );
  nextQuestion(db, id, 'owner', at + 1_000);
  answerQuiz(db, id, ids[0]!, correctOf(db, id), at + 2_000);
  closeQuizQuestion(db, id, 'owner', at + 1_000 + W);
  expect(loadQuiz(db, id).session.status).toBe('finished');
  return id;
}

const status = (db: Db, id: string) =>
  db.$client
    .prepare(
      'SELECT status, season_id AS s, reward_session_id AS r FROM quiz_live_sessions WHERE id = ?',
    )
    .get(id) as { status: string; s: number | null; r: number | null };

describe('Q1 podium reward is atomic', () => {
  it('refuses while ticket earning is paused, then awards and links in one step', async () => {
    const { db, ids } = await setup();
    const id = finishedQuiz(db, ids);
    setEarningControl(db, 'tickets', false, 'owner', T0 + 30_000);
    expect(() => rewardQuiz(db, id, 'owner', T0 + 31_000)).toThrow(/paused/);
    expect(status(db, id)).toMatchObject({ status: 'finished', s: null, r: null });
    setEarningControl(db, 'tickets', true, 'owner', T0 + 32_000);
    expect(rewardQuiz(db, id, 'owner', T0 + 33_000).status).toBe('applied');
    const st = status(db, id);
    expect(st).toMatchObject({ status: 'rewarded', s: null, r: null });
    expect(getWalletBalance(db, ids[0]!)).toBe(6);
    expect(db.$client.prepare('SELECT quiz_id FROM quiz_wallet_rewards').all()).toEqual([
      { quiz_id: `live:${id}` },
    ]);
  });

  it('after a crash between award and status, links the existing award without paying twice', async () => {
    const { db, ids } = await setup();
    const season = openDecemberSeason(db);
    const id = finishedQuiz(db, ids);
    const quiz = loadQuiz(db, id);
    // The award was written but the app died before the session was marked.
    awardQuizPodium(db, getActiveConfig(db, T0), {
      quizId: `live:${id}`,
      eventId: `quiz-live:${id}`,
      seasonId: season.id,
      completedAt: quiz.session.finishedAt!,
      results: quiz.game.podium(),
      at: T0 + 30_000,
    });
    expect(rewardQuiz(db, id, 'owner', T0 + 40_000).status).toBe('duplicate');
    expect(status(db, id).status).toBe('rewarded');
    expect(getTicketBalance(db, ids[0]!, season.id).tickets).toBe(6);
  });

  it('refuses a previous award with different results', async () => {
    const { db, ids } = await setup();
    const season = openDecemberSeason(db);
    const id = finishedQuiz(db, ids);
    awardQuizPodium(db, getActiveConfig(db, T0), {
      quizId: `live:${id}`,
      eventId: `quiz-live:${id}`,
      seasonId: season.id,
      completedAt: T0,
      results: [{ userId: ids[1]!, position: 1, score: 999 }],
      at: T0 + 30_000,
    });
    expect(() => rewardQuiz(db, id, 'owner', T0 + 40_000)).toThrow(/different results/);
    expect(status(db, id).status).toBe('finished');
  });
});

describe('Q2 results import intent', () => {
  async function fixture() {
    const { db, ids } = await setup(3);
    openDecemberSeason(db);
    const tw = (u: number) =>
      (
        db.$client.prepare('SELECT twitch_user_id AS t FROM users WHERE id = ?').get(u) as {
          t: string;
        }
      ).t;
    const json = (over: Record<string, unknown> = {}, rows?: unknown[]) =>
      JSON.stringify({
        quizId: 'ext-1',
        completedAt: new Date(T0).toISOString(),
        results: rows ?? [
          { twitchUserId: tw(ids[0]!), username: 'One', position: 1, score: 30 },
          { twitchUserId: tw(ids[1]!), username: 'Two', position: 2, score: 20 },
          { twitchUserId: tw(ids[2]!), username: 'Three', position: 3, score: 10 },
        ],
        ...over,
      });
    return { db, ids, tw, json };
  }

  it('refuses an altered payload, a rules change and a mode-independent replayed intent', async () => {
    const { db, json } = await fixture();
    const intent = prepareQuizResults(db, json(), 'json', undefined, T0 + 1);
    expect(intent.preview.ok).toBe(true);
    // The renderer cannot touch the intent, but a changed raw input must still fail.
    const altered = { ...intent, text: json({}, undefined).replace('"score":30', '"score":31') };
    expect(() => confirmQuizResults(db, altered, 'owner', T0 + 2)).toThrow(/out of date/);
    // Reward rules changed since the preview.
    const cfg = getActiveConfig(db, T0);
    saveConfig(
      db,
      { ...cfg, quiz: { ...cfg.quiz, podiumTickets: { first: 9, second: 4, third: 2 } } },
      'owner',
      T0 + 3,
    );
    expect(() => confirmQuizResults(db, intent, 'owner', T0 + 4)).toThrow(/out of date/);
    // Too old.
    const fresh = prepareQuizResults(db, json(), 'json', undefined, T0 + 5);
    expect(() => confirmQuizResults(db, fresh, 'owner', T0 + 5 + 31 * 60_000)).toThrow(
      /out of date/,
    );
  });

  it('flags malformed rows, podium gaps and bad times instead of coercing them', async () => {
    const { db, ids, tw, json } = await fixture();
    const rows = [
      { twitchUserId: null, username: 'X', position: 1, score: 1 },
      { twitchUserId: tw(ids[1]!), username: '', position: 2, score: 1 },
      { twitchUserId: tw(ids[2]!), username: 'Z', position: null, score: 1 },
      { twitchUserId: tw(ids[0]!), username: 'W', position: 4, score: -1 },
    ];
    const p = prepareQuizResults(db, json({}, rows), 'json', undefined, T0).preview;
    expect(p.rows.map((r) => r.problem)).toEqual([
      'invalid_twitch_id',
      'invalid_name',
      'invalid_position',
      'invalid_score',
    ]);
    expect(p.ok).toBe(false);
    const gap = prepareQuizResults(
      db,
      json({}, [
        { twitchUserId: tw(ids[0]!), username: 'A', position: 1, score: 3 },
        { twitchUserId: tw(ids[1]!), username: 'B', position: 3, score: 2 },
      ]),
      'json',
      undefined,
      T0,
    ).preview;
    expect(gap.problems).toContain('podium_gap');
    const future = prepareQuizResults(
      db,
      json({ completedAt: new Date(T0 + 3_600_000).toISOString() }),
      'json',
      undefined,
      T0,
    ).preview;
    expect(future.problems).toContain('future_time');
    expect(() => prepareQuizResults(db, json({ quizId: null }), 'json', undefined, T0)).toThrow(
      /quiz id/,
    );
    expect(() =>
      prepareQuizResults(db, json({ completedAt: 'yesterday' }), 'json', undefined, T0),
    ).toThrow(/completion time/);
    expect(() => prepareQuizResults(db, '[]', 'json', undefined, T0)).toThrow(/object/);
  });

  it('accepts the same results twice as a duplicate but refuses different ones', async () => {
    const { db, ids, tw, json } = await fixture();
    const a = prepareQuizResults(db, json(), 'json', undefined, T0 + 1);
    expect(confirmQuizResults(db, a, 'owner', T0 + 2).status).toBe('applied');
    const same = prepareQuizResults(db, json(), 'json', undefined, T0 + 3);
    expect(confirmQuizResults(db, same, 'owner', T0 + 4).status).toBe('duplicate');
    const other = prepareQuizResults(
      db,
      json({}, [
        { twitchUserId: tw(ids[1]!), username: 'Two', position: 1, score: 30 },
        { twitchUserId: tw(ids[0]!), username: 'One', position: 2, score: 20 },
        { twitchUserId: tw(ids[2]!), username: 'Three', position: 3, score: 10 },
      ]),
      'json',
      undefined,
      T0 + 5,
    );
    expect(() => confirmQuizResults(db, other, 'owner', T0 + 6)).toThrow(/different results/);
  });
});

describe('Q3 durable question cycles', () => {
  /** Mark questions as played by a lobby session (the usage table only). */
  function play(db: Db, ids: string[], at: number) {
    const sid = createQuiz(db, 'owner', at).session.id;
    for (const q of ids) {
      sql(
        db,
        'INSERT INTO quiz_question_usage (question_id, session_id, used_at) VALUES (?, ?, ?)',
        q,
        sid,
        at,
      );
    }
    abandonQuiz(db, sid, 'owner', 'test cycle', at + 1);
    return sid;
  }
  const poolOf = (db: Db, sid: string) =>
    (
      JSON.parse(
        (
          db.$client
            .prepare('SELECT pool_json AS p FROM quiz_live_sessions WHERE id = ?')
            .get(sid) as {
            p: string;
          }
        ).p,
      ) as Array<{ id: string }>
    ).map((q) => q.id);
  const cycleOf = (db: Db, sid: string) => loadQuiz(db, sid).session.cycle;

  it('keeps each cycle until every question was played, across two cycles and a re-import', async () => {
    const { db } = await setup();
    const all = bank().questions.map((q) => q.id);
    const s1 = play(db, all, T0); // cycle 1 uses everything
    expect(cycleOf(db, s1)).toBe(1);
    const s2 = play(db, all.slice(0, 10), T0 + 10); // exhausted → cycle 2, all 16
    expect(cycleOf(db, s2)).toBe(2);
    expect(poolOf(db, s2)).toEqual([...all].sort());
    // Cycle 2 continues with the 6 not played yet (the old code reused all 16).
    const s3 = createQuiz(db, 'owner', T0 + 20).session.id;
    expect(cycleOf(db, s3)).toBe(2);
    expect(poolOf(db, s3)).toEqual(all.slice(10).sort());
    expect(quizBankStatus(db).unused).toBe(6);
    abandonQuiz(db, s3, 'owner', 'test cycle', T0 + 21);
    // A re-import adding questions: the new ones join the current cycle.
    const v2 = bank(16, 'TST');
    const extra = bank(4, 'NEW').questions;
    v2.questions.push(...extra);
    v2.questionCount = v2.questions.length;
    v2.levels = LEVEL_IDS.map((id) => ({
      id,
      points: 100,
      questionCount: v2.questions.filter((q) => q.difficulty === id).length,
    }));
    expect(importQuizBank(db, v2, 'owner', T0 + 30).ok).toBe(true);
    const s4 = createQuiz(db, 'owner', T0 + 40).session.id;
    expect(cycleOf(db, s4)).toBe(2);
    expect(poolOf(db, s4)).toEqual([...all.slice(10), ...extra.map((q) => q.id)].sort());
  });
});

describe('Q4 database guards and strict replay', () => {
  it('refuses INSERT OR REPLACE, a second live quiz and incoherent states', async () => {
    const { db, ids } = await setup();
    const id = createQuiz(db, 'owner', T0).session.id;
    joinQuiz(db, id, { userId: ids[0]!, displayName: 'P0', isSubscriber: false }, T0 + 1);
    const ev = db.$client.prepare('SELECT id FROM quiz_live_events LIMIT 1').get() as {
      id: number;
    };
    expect(() =>
      sql(
        db,
        "INSERT OR REPLACE INTO quiz_live_events (id, session_id, seq, type, payload_json, at) VALUES (?, ?, 2, 'abandon', '{}', ?)",
        ev.id,
        id,
        T0 + 2,
      ),
    ).toThrow(/replaced/);
    expect(() =>
      sql(
        db,
        "INSERT OR REPLACE INTO quiz_live_sessions (id, mode, seed, rules_json, pool_json, status, created_at, updated_at) VALUES (?, 'demo', 1, '{}', '[]', 'lobby', ?, ?)",
        id,
        T0,
        T0,
      ),
    ).toThrow(/invalid new quiz session/);
    expect(() =>
      sql(
        db,
        "INSERT INTO quiz_live_sessions (id, mode, seed, rules_json, pool_json, status, created_at, updated_at) VALUES ('other', 'demo', 1, '{}', '[]', 'lobby', ?, ?)",
        T0,
        T0,
      ),
    ).toThrow(/invalid new quiz session/);
    expect(() =>
      sql(
        db,
        "INSERT OR REPLACE INTO quiz_questions (id, difficulty, category, question_json, content_hash, active, bank_title, bank_version, imported_at) VALUES ('TST-001', 'FACIL', 'X', '{}', 'h', 1, 't', 'v', 0)",
      ),
    ).toThrow(/replaced/);
    expect(() => sql(db, "UPDATE quiz_live_sessions SET id = 'x' WHERE id = ?", id)).toThrow(
      /incoherent/,
    );
    expect(() => sql(db, 'UPDATE quiz_live_sessions SET cycle = 5 WHERE id = ?', id)).toThrow(
      /incoherent/,
    );
    // "finished" needs the finish event; "abandoned" while live needs the abandon event.
    sql(db, "UPDATE quiz_live_sessions SET status = 'running' WHERE id = ?", id);
    expect(() =>
      sql(
        db,
        "UPDATE quiz_live_sessions SET status = 'finished', finished_at = ? WHERE id = ?",
        T0,
        id,
      ),
    ).toThrow(/incoherent/);
    expect(() =>
      sql(db, "UPDATE quiz_live_sessions SET status = 'abandoned' WHERE id = ?", id),
    ).toThrow(/incoherent/);
  });

  it('refuses usage rows that would replace history', async () => {
    const { db, ids } = await setup();
    const id = createQuiz(db, 'owner', T0).session.id;
    ids.forEach((u, i) =>
      joinQuiz(db, id, { userId: u, displayName: `P${i}`, isSubscriber: false }, T0 + 1),
    );
    nextQuestion(db, id, 'owner', T0 + 1_000);
    const u = db.$client.prepare('SELECT id, question_id AS q FROM quiz_question_usage').get() as {
      id: number;
      q: string;
    };
    expect(() =>
      sql(
        db,
        'INSERT OR REPLACE INTO quiz_question_usage (id, question_id, session_id, used_at) VALUES (?, ?, ?, ?)',
        u.id,
        u.q,
        id,
        T0,
      ),
    ).toThrow(/APPEND_ONLY/);
    expect(() =>
      sql(
        db,
        'INSERT OR REPLACE INTO quiz_question_usage (question_id, session_id, used_at) VALUES (?, ?, ?)',
        u.q,
        id,
        T0,
      ),
    ).toThrow(/APPEND_ONLY/);
  });

  it('fails closed on a payload with the wrong types', async () => {
    const { db } = await setup();
    const id = createQuiz(db, 'owner', T0).session.id;
    sql(
      db,
      "INSERT INTO quiz_live_events (session_id, seq, type, payload_json, at) VALUES (?, 1, 'join', ?, ?)",
      id,
      JSON.stringify({ userId: '1', name: 'X', sub: false }),
      T0 + 1,
    );
    expect(() => loadQuiz(db, id)).toThrow(/diverged/);
  });
});

describe('Q6 boundaries and transport', () => {
  it('a delayed chat message never crosses a question or quiz boundary', async () => {
    const { db, ids } = await setup(4);
    const id = createQuiz(db, 'owner', T0 + 1_000).session.id;
    // Sent before this quiz existed.
    expect(
      joinQuiz(db, id, { userId: ids[3]!, displayName: 'Late', isSubscriber: false }, T0),
    ).toBe('closed');
    ids
      .slice(0, 3)
      .forEach((u, i) =>
        joinQuiz(db, id, { userId: u, displayName: `P${i}`, isSubscriber: false }, T0 + 1_001),
      );
    nextQuestion(db, id, 'owner', T0 + 2_000);
    const c1 = correctOf(db, id);
    for (const u of ids.slice(0, 3)) answerQuiz(db, id, u, c1, T0 + 3_000);
    closeQuizQuestion(db, id, 'owner', T0 + 2_000 + W);
    nextQuestion(db, id, 'owner', T0 + 30_000);
    // Sent during question 1 but delivered now: not an answer to question 2.
    expect(answerQuiz(db, id, ids[0]!, 'A', T0 + 5_000)).toBe('closed');
    // First accepted answer only.
    expect(answerQuiz(db, id, ids[1]!, 'A', T0 + 31_000)).toBe('accepted');
    expect(answerQuiz(db, id, ids[1]!, 'B', T0 + 31_001)).toBe('duplicate');
  });

  it('the public state has no ids, answers or future letters; a reconnect gets the same state', async () => {
    const { db, ids } = await setup();
    const id = createQuiz(db, 'owner', T0).session.id;
    ids.forEach((u, i) =>
      joinQuiz(db, id, { userId: u, displayName: `P${i}`, isSubscriber: false }, T0 + 1),
    );
    nextQuestion(db, id, 'owner', T0 + 1_000);
    answerQuiz(db, id, ids[0]!, correctOf(db, id), T0 + 2_000);
    const pub = quizPublicState(loadQuiz(db, id));
    const text = JSON.stringify(pub);
    expect(pub.question?.correctLabel).toBeNull();
    expect(text).not.toMatch(/userId|seed|pool|explanation":"Because/);
    for (const u of ids) expect(text).not.toContain(`"${u}"`);
    let now = T0 + 2_000;
    const hub = new QuizHub(() => now);
    hub.update(pub);
    const seen: unknown[] = [];
    const off = hub.subscribe((s) => seen.push(s));
    off();
    expect(seen).toHaveLength(1);
    expect(hub.current()).toEqual(seen[0]);
    expect(hub.current().session).toBe(id);
    // Reconnect later: only the transport clock should advance.
    now += 1;
    const reconnect: unknown[] = [];
    const disconnect = hub.subscribe((s) => reconnect.push(s));
    disconnect();
    expect(reconnect).toEqual([{ ...hub.current(), serverNow: T0 + 2_001 }]);
    expect(hub.current()).toEqual({
      ...(seen[0] as ReturnType<QuizHub['current']>),
      serverNow: now,
    });
  });

  it('demo and production databases never show each other’s quiz', async () => {
    const demo = await setup();
    const { db: prod } = await memoryDb('production');
    createQuiz(demo.db, 'owner', T0);
    expect(() => loadQuiz(prod, loadQuiz(demo.db, createQuizId(demo.db)).session.id)).toThrow(
      /not found/,
    );
  });
});

function createQuizId(db: Db): string {
  return (db.$client.prepare('SELECT id FROM quiz_live_sessions LIMIT 1').get() as { id: string })
    .id;
}

describe('QR-027 re-review L1–L4', () => {
  it('L1: the confirmation names the exact session and binds season, rules and podium', async () => {
    const { db, ids } = await setup();
    openDecemberSeason(db);
    const old = finishedQuiz(db, ids, T0);
    const latest = finishedQuiz(db, ids.slice().reverse(), T0 + 100_000);
    const eOld = rewardExpectation(db, old, T0 + 200_000);
    const eNew = rewardExpectation(db, latest, T0 + 200_000);
    expect(eOld.id).toBe(old);
    expect(eOld.podium[0]!.name).toBe('P0');
    expect(eNew.id).toBe(latest);
    expect(eNew.key).not.toBe(eOld.key);
    // A confirmation for one session never rewards another.
    expect(() => rewardQuiz(db, latest, 'owner', T0 + 200_001, eOld)).toThrow(/changed/);
    // Rules changed after the dialog → refused.
    const cfg = getActiveConfig(db, T0);
    saveConfig(
      db,
      { ...cfg, quiz: { ...cfg.quiz, podiumTickets: { first: 7, second: 4, third: 2 } } },
      'owner',
      T0 + 200_002,
    );
    expect(() => rewardQuiz(db, old, 'owner', T0 + 200_003, eOld)).toThrow(/changed/);
    // Earning paused after the dialog → refused, nothing marked.
    const e2 = rewardExpectation(db, old, T0 + 200_004);
    setEarningControl(db, 'tickets', false, 'owner', T0 + 200_005);
    expect(() => rewardQuiz(db, old, 'owner', T0 + 200_006, e2)).toThrow(/paused/);
    setEarningControl(db, 'tickets', true, 'owner', T0 + 200_007);
    expect(rewardQuiz(db, old, 'owner', T0 + 200_008, e2).status).toBe('applied');
    // Only a finished quiz can be confirmed.
    expect(() => rewardExpectation(db, old, T0 + 200_009)).toThrow(/not finished/);
  });

  it('L2: chat send time on the app clock; ambiguous timing fails closed', () => {
    // 300 ms on the way: sent 300 ms before it reached the app clock.
    expect(quizChatTime({ sentAt: 1_000, at: 1_300, appAt: 50_000 })).toBe(49_700);
    // Small negative skew tolerated (treated as no delay).
    expect(quizChatTime({ sentAt: 1_500, at: 1_300, appAt: 50_000 })).toBe(50_000);
    // PC clock jumped (or absurd delay): refused.
    expect(quizChatTime({ sentAt: 1_000, at: 1_000 + 3_600_000, appAt: 50_000 })).toBeNull();
    expect(quizChatTime({ sentAt: 10_000, at: 1_000, appAt: 50_000 })).toBeNull();
    expect(quizChatTime({ sentAt: Number.NaN, at: 1_000, appAt: 50_000 })).toBeNull();
  });

  it('L3: the hub refuses an explanation or a malformed state while a question is open', () => {
    const hub = new QuizHub(() => 123);
    const base = {
      session: 's',
      mode: 'demo' as const,
      phase: 'QUESTION' as const,
      pilots: [
        { n: 1, name: 'A', alive: true, shields: 0, crashedAt: null, ship: 'falcon' as const },
      ],
      hiddenPilots: 0,
      alive: 1,
      question: {
        number: 1,
        level: 'FACIL',
        category: 'X',
        text: 'Q?',
        options: (['A', 'B', 'C', 'D'] as const).map((label) => ({ label, text: label })),
        openedAt: 1,
        closesAt: 2,
        answered: 0,
        correctLabel: null,
        explanation: null,
        voided: false,
      },
      crashed: [],
      podium: [],
    };
    hub.update(base);
    expect(hub.clock()).toBe(123);
    expect(() => hub.update({ ...base, question: { ...base.question, explanation: 'x' } })).toThrow(
      /correct answer/,
    );
    expect(() =>
      hub.update({ ...base, pilots: [{ ...base.pilots[0]!, name: 'x'.repeat(40) }] }),
    ).toThrow(/invalid/);
    expect(() => hub.update({ ...base, phase: 'NOPE' as never })).toThrow(/invalid/);
    // Strict projection: extra keys, missing options and incoherent phases are refused.
    expect(() => hub.update({ ...base, extra: 1 } as never)).toThrow(/invalid/);
    expect(() =>
      hub.update({
        ...base,
        question: { ...base.question, options: base.question.options.slice(1) },
      }),
    ).toThrow(/invalid/);
    expect(() => hub.update({ ...base, phase: 'LOBBY' })).toThrow(/invalid/);
    expect(() => hub.update({ ...base, podium: [{ position: 1, name: 'A', score: 1 }] })).toThrow(
      /invalid/,
    );
  });

  it('L4: audio cues of the current segment only; no ticks after close/void/abandon', async () => {
    const { db, ids } = await setup(4);
    const id = createQuiz(db, 'owner', T0).session.id;
    ids.forEach((u, i) =>
      joinQuiz(db, id, { userId: u, displayName: `P${i}`, isSubscriber: false }, T0 + 1),
    );
    nextQuestion(db, id, 'owner', T0 + 1_000);
    const c = correctOf(db, id);
    for (const u of ids.slice(0, 2)) answerQuiz(db, id, u, c, T0 + 2_000);
    closeQuizQuestion(db, id, 'owner', T0 + 1_000 + W);
    const cues = (now: number) => quizAudioEvents(loadQuiz(db, id), now).map((e) => e.cue);
    expect(cues(T0 + 1_000 + W)).toEqual([
      'quiz.question',
      'quiz.question_shown',
      'quiz.answer_locked',
      'quiz.ship_eliminated',
      'quiz.round_survivors',
    ]);
    // Question 2 is closed early by an abandon: only the end remains.
    nextQuestion(db, id, 'owner', T0 + 30_000);
    expect(cues(T0 + 30_000 + W - 1_500).filter((x) => x === 'quiz.countdown_tick')).toHaveLength(
      4,
    );
    abandonQuiz(db, id, 'owner', 'end of stream', T0 + 30_000 + W - 3_000);
    expect(cues(T0 + 60_000)).toEqual(['quiz.end']);
  });
});

describe('QR-027 follow-up (visuals review)', () => {
  it('L2: a question left open at start-up is voided, also with the clock behind', async () => {
    const { db, ids } = await setup();
    const id = createQuiz(db, 'owner', T0).session.id;
    ids.forEach((u, i) =>
      joinQuiz(db, id, { userId: u, displayName: `P${i}`, isSubscriber: false }, T0 + 1),
    );
    nextQuestion(db, id, 'owner', T0 + 1_000);
    expect(voidOpenQuestionAfterRestart(db, T0 - 3_600_000)).toBe(id); // PC clock went back
    const q = loadQuiz(db, id);
    expect(q.game.phase).toBe('REVEAL');
    expect(q.game.outcomes.at(-1)?.voidedByHost).toBe(true);
    expect(q.game.alivePlayers()).toHaveLength(3);
    expect(voidOpenQuestionAfterRestart(db, T0 + 2_000)).toBeNull();
  });

  it('L4: the end keeps the final close cues before the podium; abandon after the end → end', async () => {
    const { db, ids } = await setup();
    const id = finishedQuiz(db, ids);
    const cues = () => quizAudioEvents(loadQuiz(db, id), T0 + 60_000).map((e) => e.cue);
    expect(cues()).toEqual(['quiz.answer_locked', 'quiz.ship_eliminated', 'quiz.podium']);
    abandonQuiz(db, id, 'owner', 'not rewarded', T0 + 50_000);
    expect(cues()).toEqual(['quiz.end']);
  });
});
