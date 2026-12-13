/**
 * QR-027 — STAR CITIZEN QUIZ! live play: chat `!unirse` / `A`–`D`, the OBS
 * public state (never the answer early) and the read-only quiz hub.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { parseCommand, parseQuizAnswer } from '@quantum-race/chat-commands';
import { LEVEL_IDS, type QuizQuestion } from '@quantum-race/quiz-engine';
import { QuizHub, SessionHub, startOverlayServer } from '@quantum-race/overlay-server';
import { handleChatCommand, handleQuizAnswer } from '../../apps/desktop/src/main/chat';
import {
  closeQuizQuestion,
  createQuiz,
  importQuizBank,
  loadQuiz,
  nextQuestion,
  quizDue,
  quizPublicState,
} from '../../apps/desktop/src/main/quiz';
import { memoryDb, T0 } from '../helpers/db.js';

const W = 20_000;
const tr = (k: string) => k;

function bank() {
  const questions: QuizQuestion[] = [];
  let n = 0;
  for (const level of LEVEL_IDS) {
    for (let i = 0; i < 4; i++) {
      n++;
      const correct = (['A', 'B', 'C', 'D'] as const)[n % 4]!;
      questions.push({
        id: `TST-${String(n).padStart(3, '0')}`,
        difficulty: level,
        category: 'TEST',
        question: `Synthetic question number ${n}?`,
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
    version: '1',
    questionCount: questions.length,
    levels: LEVEL_IDS.map((id) => ({ id, points: 100, questionCount: 4 })),
    questions,
  };
}

const chatter = (n: number, subscriber = false) => ({
  twitchUserId: String(200_000 + n),
  login: `viewer${n}`,
  displayName: `Viewer${n}`,
  subscriber,
});

function say(
  db: Parameters<typeof handleChatCommand>[0],
  n: number,
  text: string,
  id: string,
  at: number,
) {
  const command = parseCommand(text)!;
  return handleChatCommand(db, { messageId: id, chatter: chatter(n), command, sentAt: at, at }, tr);
}
function answer(
  db: Parameters<typeof handleQuizAnswer>[0],
  n: number,
  text: string,
  id: string,
  sentAt: number,
  at = sentAt,
) {
  const label = parseQuizAnswer(text)!;
  return handleQuizAnswer(db, { messageId: id, chatter: chatter(n), label, sentAt, at });
}

describe('QR-027 chat', () => {
  it('parses quiz answers strictly', () => {
    expect(['A', 'b', '!c', ' !D ', 'a'].map(parseQuizAnswer)).toEqual(['A', 'B', 'C', 'D', 'A']);
    expect(['ab', 'A B', '!e', 'hola A', '', '!aa'].map(parseQuizAnswer)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(parseCommand('!unirse')?.command).toBe('join');
    expect(parseCommand('!join')?.command).toBe('join');
  });

  it('!unirse joins the lobby once; A–D answers count once, only inside the window', async () => {
    const { db } = await memoryDb('production');
    importQuizBank(db, bank(), 'owner', T0);
    const id = createQuiz(db, 'owner', T0).session.id;
    // Not a command reply: joining is silent (the OBS source shows the fleet).
    for (const n of [1, 2, 3]) expect(say(db, n, '!unirse', `j${n}`, T0 + n)).toBeNull();
    expect(say(db, 1, '!join', 'j1b', T0 + 10)).toBeNull(); // already in
    expect(loadQuiz(db, id).game.players.size).toBe(3);

    const at = T0 + 1_000;
    nextQuestion(db, id, 'owner', at);
    expect(say(db, 4, '!unirse', 'late-join', at + 1)).toBeNull();
    expect(loadQuiz(db, id).game.players.size).toBe(3); // the lobby is closed

    const good = loadQuiz(db, id).game.current!.correctLabel;
    const bad = (['A', 'B', 'C', 'D'] as const).find((l) => l !== good)!;
    answer(db, 1, good.toLowerCase(), 'a1', at + 2_000);
    answer(db, 1, bad, 'a1-again', at + 3_000); // only the first answer counts
    answer(db, 1, good, 'a1', at + 2_000); // redelivered message: ignored
    answer(db, 2, `!${bad}`, 'a2', at + 4_000);
    // Sent after the window closed (processed even later): does not count.
    answer(db, 3, good, 'a3', at + W, at + W + 500);
    answer(db, 9, good, 'stranger', at + 5_000); // never joined
    const c = loadQuiz(db, id).game.current!;
    expect(c.answers.size).toBe(2);
    const first = [...loadQuiz(db, id).game.players.values()].find((p) => p.joinOrder === 0)!;
    expect(c.answers.get(first.userId)?.label).toBe(good);

    // Auto-close is due exactly at the end of the window.
    expect(quizDue(db, at + W - 1)).toBeNull();
    expect(quizDue(db, at + W)).toBe(id);
    const o = closeQuizQuestion(db, id, 'system', at + W);
    expect(o.eliminated).toHaveLength(2); // the wrong answer and the late one
  });

  it('does nothing in DEMO (chat never reaches a demo quiz)', async () => {
    const { db } = await memoryDb('demo');
    importQuizBank(db, bank(), 'owner', T0);
    createQuiz(db, 'owner', T0);
    expect(say(db, 1, '!unirse', 'd1', T0 + 1)).toBeNull();
    expect(answer(db, 1, 'A', 'd2', T0 + 2)).toBeNull();
    const rows = db.$client.prepare('SELECT COUNT(*) AS n FROM quiz_live_events').get() as {
      n: number;
    };
    expect(rows.n).toBe(0);
  });
});

describe('QR-027 OBS source', () => {
  it('never publishes the correct answer while the question is open', async () => {
    const { db } = await memoryDb('production');
    importQuizBank(db, bank(), 'owner', T0);
    const id = createQuiz(db, 'owner', T0).session.id;
    for (const n of [1, 2, 3]) say(db, n, '!unirse', `j${n}`, T0 + n);
    nextQuestion(db, id, 'owner', T0 + 1_000);
    const open = quizPublicState(loadQuiz(db, id));
    expect(open.phase).toBe('QUESTION');
    expect(open.question).toMatchObject({ correctLabel: null, explanation: null });
    // Nothing identifying in the public state.
    expect(JSON.stringify(open)).not.toMatch(/userId|twitch|20000[0-9]/);

    const hub = new QuizHub(() => T0);
    const seen: unknown[] = [];
    hub.subscribe((s) => seen.push(s));
    hub.update(open);
    expect(() =>
      hub.update({ ...open, question: { ...open.question!, correctLabel: 'A' } }),
    ).toThrow(/cannot be published/);

    closeQuizQuestion(db, id, 'system', T0 + 1_000 + W);
    const revealed = quizPublicState(loadQuiz(db, id));
    expect(revealed.question!.correctLabel).not.toBeNull();
    // Nobody answered: everyone failed, so nobody crashes (default rule).
    expect(revealed.crashed).toEqual([]);
    expect(revealed.alive).toBe(3);
  });
});

describe('QR-027 overlay server quiz scope', () => {
  const cleanup: Array<() => unknown> = [];
  afterEach(async () => {
    for (const c of cleanup.reverse()) await c();
    cleanup.length = 0;
  });
  const TOKENS = {
    race: 'r'.repeat(20) + 'race-token-0123456789-abcdef',
    hud: 'h'.repeat(20) + 'hud-token-0123456789-abcdefg',
    quiz: 'q'.repeat(20) + 'quiz-token-0123456789-abcdef',
  };

  it('the quiz key opens only the quiz scope and receives the public state', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qr027-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>overlay</title>');
    const quiz = new QuizHub(() => T0);
    const srv = await startOverlayServer({
      hub: new SessionHub(),
      quiz,
      tokens: TOKENS,
      staticDir: dir,
      port: 0,
    });
    cleanup.push(
      () => srv.close(),
      () => rmSync(dir, { recursive: true, force: true }),
    );
    const open = (token: string, scope: string) =>
      new Promise<{ ws: WebSocket; got: Array<Record<string, unknown>> }>((resolve, reject) => {
        const ws = new WebSocket(
          `ws://127.0.0.1:${srv.port}/ws?${new URLSearchParams({ token, scope })}`,
          { headers: { Origin: `http://127.0.0.1:${srv.port}` } },
        );
        const got: Array<Record<string, unknown>> = [];
        ws.on('message', (raw) => got.push(JSON.parse(raw.toString())));
        cleanup.push(() => ws.terminate());
        ws.on('open', () => resolve({ ws, got }));
        ws.on('unexpected-response', (_q, res) => reject(new Error(`HTTP ${res.statusCode}`)));
        ws.on('error', reject);
      });
    await expect(open(TOKENS.hud, 'quiz')).rejects.toThrow(/403/);
    await expect(open(TOKENS.quiz, 'race')).rejects.toThrow(/403/);
    const { got } = await open(TOKENS.quiz, 'quiz');
    quiz.update({
      session: 's1',
      mode: 'demo',
      phase: 'LOBBY',
      pilots: [{ n: 0, name: 'Pilot', alive: true, shields: 0, crashedAt: null, ship: 'falcon' }],
      hiddenPilots: 0,
      alive: 1,
      question: null,
      crashed: [],
      podium: [],
    });
    const end = Date.now() + 5_000;
    while (!got.some((m) => m.phase === 'LOBBY') && Date.now() < end) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(got.at(-1)).toMatchObject({ type: 'quiz', scope: 'quiz', phase: 'LOBBY' });
    // Sharing a key with another source is refused at start.
    await expect(
      startOverlayServer({
        hub: new SessionHub(),
        quiz: new QuizHub(),
        tokens: { ...TOKENS, quiz: TOKENS.hud },
        staticDir: dir,
        port: 0,
      }),
    ).rejects.toThrow(/quiz token must differ/);
  });
});
