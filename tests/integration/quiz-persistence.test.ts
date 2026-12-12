/**
 * QR-028 — STAR CITIZEN QUIZ! persistence: bank import, used-question history,
 * crash recovery by replay, podium rewards, external results import.
 * Synthetic bank only: real banks (with answers) are never committed.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  activateProductionWallet,
  previewWalletTransition,
} from '../../apps/desktop/src/main/wallet-transition.js';
import { describe, expect, it } from 'vitest';
import { LEVEL_IDS, type QuizQuestion } from '@quantum-race/quiz-engine';
import {
  openSimpleGiveaway,
  cancelOrPostponeActive,
} from '../../apps/desktop/src/main/simple-giveaway';
import { getWalletBalance } from '@quantum-race/ticket-engine';
import { verifyAuditChain } from '@quantum-race/database';
import {
  abandonQuiz,
  activeQuizId,
  answerQuiz,
  closeQuizQuestion,
  confirmQuizResults,
  createQuiz,
  importQuizBank,
  joinQuiz,
  loadQuiz,
  nextQuestion,
  parseQuizResults,
  prepareQuizResults,
  previewQuizResults,
  quizAudioEvents,
  quizBankStatus,
  quizView,
  rewardQuiz,
  adminQuiz,
  currentQuiz,
  voidQuizQuestion,
} from '../../apps/desktop/src/main/quiz';
import { memoryDb, T0, viewer } from '../helpers/db.js';

const POINTS = { FACIL: 100, MEDIA: 200, DIFICIL: 350, MUY_DIFICIL: 500 } as const;
const W = 20_000;

function bank(perLevel = 4, version = '1', tweak?: (q: QuizQuestion) => QuizQuestion) {
  const questions: QuizQuestion[] = [];
  let n = 0;
  for (const level of LEVEL_IDS) {
    for (let i = 0; i < perLevel; i++) {
      n++;
      const correct = (['A', 'B', 'C', 'D'] as const)[n % 4]!;
      const q: QuizQuestion = {
        id: `TST-${String(n).padStart(3, '0')}`,
        difficulty: level,
        category: 'TEST',
        question: `Synthetic question number ${n}?`,
        options: (['A', 'B', 'C', 'D'] as const).map((id) => ({ id, text: `Option ${id} ${n}` })),
        correctOptionId: correct,
        correctAnswer: `Option ${correct} ${n}`,
        explanation: 'Because.',
        points: POINTS[level],
        sources: [],
      };
      questions.push(tweak ? tweak(q) : q);
    }
  }
  return {
    title: 'Synthetic',
    language: 'es-ES',
    version,
    questionCount: questions.length,
    levels: LEVEL_IDS.map((id) => ({ id, points: POINTS[id], questionCount: perLevel })),
    questions,
  };
}

async function setup(players = 4, mode: 'demo' | 'production' = 'demo') {
  const { db } = await memoryDb(mode);
  expect(importQuizBank(db, bank(), 'owner', T0).ok).toBe(true);
  const ids = Array.from({ length: players }, (_, i) => viewer(db, i + 1).id);
  return { db, ids };
}

/** The correct letter, read from the engine (tests only — never shown early). */
const correctOf = (db: Parameters<typeof loadQuiz>[0], id: string) =>
  loadQuiz(db, id).game.current!.correctLabel;
const wrongOf = (db: Parameters<typeof loadQuiz>[0], id: string) =>
  (['A', 'B', 'C', 'D'] as const).find((l) => l !== correctOf(db, id))!;

describe('QR-028 question bank', () => {
  it('imports, refuses a bank with errors, re-imports keeping ids and deactivating missing ones', async () => {
    const { db } = await memoryDb('demo');
    const bad = bank();
    bad.questions[1]!.id = bad.questions[0]!.id; // duplicate id → error
    const refused = importQuizBank(db, bad, 'owner', T0);
    expect(refused.ok).toBe(false);
    expect(quizBankStatus(db).active).toBe(0);

    const first = importQuizBank(db, bank(), 'owner', T0);
    expect(first).toMatchObject({ ok: true, added: 16, updated: 0, active: 16 });
    // v2: one question changed, the last one removed.
    const v2 = bank(4, '2', (q) =>
      q.id === 'TST-001' ? { ...q, question: 'Synthetic question one, reworded?' } : q,
    );
    v2.questions.pop();
    v2.questionCount = v2.questions.length;
    v2.levels[3]!.questionCount = 3;
    const second = importQuizBank(db, v2, 'owner', T0 + 1);
    expect(second).toMatchObject({
      ok: true,
      added: 0,
      updated: 1,
      unchanged: 14,
      deactivated: 1,
      active: 15,
    });
    expect(quizBankStatus(db)).toMatchObject({ active: 15, unused: 15, bank: { version: '2' } });
    // The audit log records counts only, never questions or answers.
    const audit = db.$client
      .prepare("SELECT payload_json AS p FROM audit_logs WHERE action = 'quiz.bank_imported'")
      .all() as Array<{ p: string }>;
    expect(audit.map((a) => a.p).join()).not.toMatch(/Option|Synthetic/);
    // Imported questions are never deleted.
    expect(() => db.$client.prepare('DELETE FROM quiz_questions').run()).toThrow(/APPEND_ONLY/);
  });
});

describe('QR-028 live session', () => {
  it.each(['demo', 'production'] as const)(
    '%s plays a game, hides the answer until the close, crashes ships, finishes and rewards once',
    async (mode) => {
      const { db, ids } = await setup(4, mode);
      if (mode === 'production') {
        const dir = mkdtempSync(join(tmpdir(), 'wallet-quiz-'));
        try {
          const p = previewWalletTransition(db, T0);
          if (p.state !== 'ready') throw new Error(p.state);
          await activateProductionWallet(db, dir, p.digest, () => T0);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }
      // Standalone quiz rewards need no open giveaway.
      const q = createQuiz(db, 'owner', T0);
      expect(activeQuizId(db)).toBe(q.session.id);
      const id = q.session.id;
      for (const [i, u] of ids.entries()) {
        expect(
          joinQuiz(
            db,
            id,
            { userId: u, displayName: `P${i + 1}`, isSubscriber: false },
            T0 + 10 + i,
          ),
        ).toBe('joined');
      }
      expect(
        joinQuiz(db, id, { userId: ids[0]!, displayName: 'P1', isSubscriber: false }, T0 + 20),
      ).toBe('already');

      // Q1: players 1–3 right, 4 wrong.
      let at = T0 + 1_000;
      nextQuestion(db, id, 'owner', at);
      let view = quizView(loadQuiz(db, id));
      expect(view.question).toMatchObject({ number: 1, correctLabel: null, explanation: null });
      const good = correctOf(db, id);
      const bad = wrongOf(db, id);
      for (const u of ids.slice(0, 3))
        expect(answerQuiz(db, id, u, good, at + 2_000)).toBe('accepted');
      expect(answerQuiz(db, id, ids[3]!, `!${bad.toLowerCase()}`, at + 3_000)).toBe('accepted');
      expect(answerQuiz(db, id, ids[3]!, good, at + 4_000)).toBe('duplicate'); // only the first counts
      expect(() => closeQuizQuestion(db, id, 'owner', at + W - 1)).toThrow(/still open/);
      const o1 = closeQuizQuestion(db, id, 'owner', at + W);
      expect(o1.eliminated).toEqual([ids[3]]);
      view = quizView(loadQuiz(db, id));
      expect(view.question!.correctLabel).toBe(good);
      expect(view.alive).toBe(3);

      // Keep playing: player 1 always right, the others always wrong → P1 wins.
      while (loadQuiz(db, id).game.phase !== 'FINISHED') {
        at += W + 5_000;
        nextQuestion(db, id, 'owner', at);
        const c = correctOf(db, id);
        const w = wrongOf(db, id);
        for (const u of ids.slice(0, 3)) {
          if (loadQuiz(db, id).game.players.get(u)!.alive) {
            answerQuiz(db, id, u, u === ids[0] ? c : w, at + 1_000);
          }
        }
        closeQuizQuestion(db, id, 'owner', at + W);
      }
      const done = loadQuiz(db, id);
      expect(done.session.status).toBe('finished');
      expect(currentQuiz(db, at + W + 700000)).toBeNull();
      expect(adminQuiz(db, at + W + 700000)?.session.id).toBe(id);
      // P2 and P3 fall on the same question with the same score: join order decides.
      expect(quizView(done).podium.map((p) => p.userId)).toEqual([ids[0], ids[1], ids[2]]);

      // Podium tickets 6/4/2 from the server config, once.
      const r = rewardQuiz(db, id, 'owner', at + W + 1);
      expect(r.status).toBe('applied');
      expect(ids.slice(0, 3).map((u) => getWalletBalance(db, u))).toEqual([6, 4, 2]);
      expect(() => rewardQuiz(db, id, 'owner', at + W + 2)).toThrow(/has not finished/);
      expect(loadQuiz(db, id).session.status).toBe('rewarded');
      expect(verifyAuditChain(db).ok).toBe(true);
    },
  );

  it('an open giveaway can be cancelled in the middle of a quiz question without interrupting answers', async () => {
    const { db, ids } = await setup(3);
    const vault = {
      seal: (s: Buffer) => s.toString('hex'),
      unseal: (x: string) => Buffer.from(x, 'hex'),
    };
    const s = openSimpleGiveaway(
      db,
      vault,
      {
        name: 'Game isolation',
        prize: { name: 'Demo', description: '', value: '', instructions: '' },
        opensAt: T0 + 1,
        cutoffAt: T0 + 3600000,
        drawAt: T0 + 7200000,
        template: {},
        image: null,
      },
      T0 + 1,
    );
    const id = createQuiz(db, 'owner', T0 + 2).session.id;
    ids.forEach((userId, i) =>
      joinQuiz(db, id, { userId, displayName: 'Test' + i, isSubscriber: false }, T0 + 10 + i),
    );
    nextQuestion(db, id, 'owner', T0 + 100);
    const answer = correctOf(db, id);
    expect(answerQuiz(db, id, ids[0]!, answer, T0 + 1000)).toBe('accepted');
    cancelOrPostponeActive(db, vault, s.id, 'cancel only draw', null, T0 + 1500);
    expect(activeQuizId(db)).toBe(id);
    expect(answerQuiz(db, id, ids[1]!, answer, T0 + 2000)).toBe('accepted');
    expect(quizView(loadQuiz(db, id)).question?.answered).toBe(2);
    closeQuizQuestion(db, id, 'owner', T0 + 100 + W);
    expect(verifyAuditChain(db).ok).toBe(true);
  });

  it('recovers the exact game after a restart by replaying its events', async () => {
    const { db, ids } = await setup(3);
    const id = createQuiz(db, 'owner', T0).session.id;
    ids.forEach((u, i) =>
      joinQuiz(db, id, { userId: u, displayName: `P${i}`, isSubscriber: false }, T0 + 1),
    );
    nextQuestion(db, id, 'owner', T0 + 100);
    const c = correctOf(db, id);
    answerQuiz(db, id, ids[0]!, c, T0 + 900);
    answerQuiz(db, id, ids[1]!, c, T0 + 500); // arrives out of order: kept with its own time
    const before = quizView(loadQuiz(db, id));
    // "Restart": a fresh load rebuilds the same state from the stored events.
    const after = quizView(loadQuiz(db, id));
    expect(after).toEqual(before);
    expect(after.question!.answered).toBe(2);
    expect(activeQuizId(db)).toBe(id);
    // A second quiz cannot start while this one is live.
    expect(() => createQuiz(db, 'owner', T0 + 200)).toThrow(/already being played/);
    // Stored events are append-only and in order.
    expect(() => db.$client.prepare('UPDATE quiz_live_events SET at = 0').run()).toThrow(
      /APPEND_ONLY/,
    );
    expect(() =>
      db.$client
        .prepare(
          "INSERT INTO quiz_live_events (session_id, seq, type, payload_json, at) VALUES (?, 99, 'close', '{}', 1)",
        )
        .run(id),
    ).toThrow(/appended in order/);
    // The seed, rules and pool are frozen.
    expect(() => db.$client.prepare('UPDATE quiz_live_sessions SET seed = seed + 1').run()).toThrow(
      /frozen/,
    );
  });

  it('voids a question (audited), avoids repeats across sessions and starts a new cycle when exhausted', async () => {
    const { db, ids } = await setup(3);
    const a = createQuiz(db, 'owner', T0).session.id;
    ids.forEach((u, i) =>
      joinQuiz(db, a, { userId: u, displayName: `P${i}`, isSubscriber: false }, T0 + 1),
    );
    nextQuestion(db, a, 'owner', T0 + 100);
    const first = loadQuiz(db, a).game.current!.question.id;
    expect(() => voidQuizQuestion(db, a, 'owner', '', T0 + 200)).toThrow(/reason/);
    const v = voidQuizQuestion(db, a, 'owner', 'typo in the question', T0 + 200);
    expect(v).toMatchObject({ voidedByHost: true, eliminated: [] });
    expect(loadQuiz(db, a).game.alivePlayers()).toHaveLength(3);
    abandonQuiz(db, a, 'owner', 'end of stream', T0 + 300);
    expect(activeQuizId(db)).toBeNull();
    // The next quiz never starts with a question already played.
    const b = createQuiz(db, 'owner', T0 + 400);
    const pool = JSON.parse(
      (
        db.$client
          .prepare('SELECT pool_json AS p FROM quiz_live_sessions WHERE id = ?')
          .get(b.session.id) as { p: string }
      ).p,
    ) as Array<{ id: string }>;
    expect(pool.map((q) => q.id)).not.toContain(first);
    expect(pool).toHaveLength(15);
    expect(quizBankStatus(db).unused).toBe(15);
  });

  it('emits QR-044 audio cues only when their time has come, never revealing early', async () => {
    const { db, ids } = await setup(3);
    const id = createQuiz(db, 'owner', T0).session.id;
    ids.forEach((u, i) =>
      joinQuiz(db, id, { userId: u, displayName: `P${i}`, isSubscriber: false }, T0 + 1),
    );
    nextQuestion(db, id, 'owner', T0 + 1_000);
    const quiz = loadQuiz(db, id);
    const cues = (now: number) => quizAudioEvents(loadQuiz(db, id), now).map((e) => e.cue);
    expect(cues(T0 + 999)).toEqual(['quiz.welcome']);
    expect(cues(T0 + 1_000)).toEqual(['quiz.question', 'quiz.question_shown']);
    // One tick per second for the last 5 s, each with its own id.
    const ticks = (now: number) =>
      quizAudioEvents(loadQuiz(db, id), now).filter((e) => e.cue === 'quiz.countdown_tick');
    expect(ticks(T0 + 1_000 + W - 5_001)).toHaveLength(0);
    expect(ticks(T0 + 1_000 + W - 5_000)).toHaveLength(1);
    expect(ticks(T0 + 1_000 + W - 1).map((e) => e.at)).toEqual(
      [5, 4, 3, 2, 1].map((n) => T0 + 1_000 + W - n * 1_000),
    );
    expect(cues(T0 + 1_000 + W - 1)).not.toContain('quiz.answer_locked');
    const c = correctOf(db, id);
    answerQuiz(db, id, ids[0]!, c, T0 + 2_000);
    answerQuiz(db, id, ids[1]!, c, T0 + 2_000);
    closeQuizQuestion(db, id, 'owner', T0 + 1_000 + W);
    const after = quizAudioEvents(loadQuiz(db, id), T0 + 1_000 + W);
    expect(after.map((e) => e.cue)).toEqual(
      expect.arrayContaining([
        'quiz.answer_locked',
        'quiz.ship_eliminated',
        'quiz.round_survivors',
      ]),
    );
    // Cues never carry player ids or answers.
    expect(JSON.stringify(after)).not.toMatch(new RegExp(`"(${c}|${ids.join('|')})"`));
    // A voided question stops its countdown at the void.
    nextQuestion(db, id, 'owner', T0 + 30_000);
    voidQuizQuestion(db, id, 'owner', 'typo in the question', T0 + 31_000);
    const late = quizAudioEvents(loadQuiz(db, id), T0 + 60_000).filter(
      (e) => e.cue === 'quiz.countdown_tick' && e.at > T0 + 30_000,
    );
    expect(late).toHaveLength(0);
    // Stable ids and one generation per session.
    expect(new Set(after.map((e) => e.id)).size).toBe(after.length);
    expect(after.every((e) => e.generation === quiz.session.id)).toBe(true);
  });
});

describe('QR-028 external results import', () => {
  it('previews, refuses problems and awards once with server amounts', async () => {
    const { db, ids } = await setup(3);
    // Standalone quiz rewards need no open giveaway.
    const twitch = (u: number) =>
      (
        db.$client.prepare('SELECT twitch_user_id AS t FROM users WHERE id = ?').get(u) as {
          t: string;
        }
      ).t;
    const json = JSON.stringify({
      eventId: 'quiz-result-0001',
      quizId: 'quiz-2026-001',
      completedAt: new Date(T0).toISOString(),
      results: [
        {
          twitchUserId: twitch(ids[0]!),
          username: 'PilotOne',
          position: 1,
          score: 950,
          tickets: 999,
        },
        { twitchUserId: twitch(ids[1]!), username: 'PilotTwo', position: 2, score: 820 },
        { twitchUserId: twitch(ids[2]!), username: 'PilotThree', position: 3, score: 740 },
      ],
    });
    expect(parseQuizResults(json, 'json').results).toHaveLength(3);
    const intent = prepareQuizResults(db, json, 'json', undefined, T0 + 1);
    const preview = intent.preview;
    expect(preview.ok).toBe(true);
    expect(preview.rows.map((r) => r.tickets)).toEqual([6, 4, 2]); // never the file's 999
    expect(confirmQuizResults(db, intent, 'owner', T0 + 2).status).toBe('applied');
    expect(getWalletBalance(db, ids[0]!)).toBe(6);
    const again = prepareQuizResults(db, json, 'json', undefined, T0 + 3);
    expect(confirmQuizResults(db, again, 'owner', T0 + 3).status).toBe('duplicate');

    // CSV with an unknown viewer and a duplicated position.
    const csv =
      'twitchUserId,username,position,score\n999999,Ghost,1,10\n' + `${twitch(ids[0]!)},P1,1,5\n`;
    const p2 = prepareQuizResults(db, csv, 'csv', { quizId: 'q2', completedAt: T0 }, T0 + 4);
    expect(p2.preview.ok).toBe(false);
    expect(p2.preview.rows.map((r) => r.problem)).toEqual(['unknown_viewer', 'duplicate_position']);
    void previewQuizResults;
    expect(() => confirmQuizResults(db, p2, 'owner', T0 + 5)).toThrow(/preview/);
  });
});
