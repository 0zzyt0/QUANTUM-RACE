import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NOVA_SETTINGS,
  RaceCommentator,
  fill,
  phraseFor,
  speakableName,
  COMMENT_EVENTS,
  PERSONALITIES,
  type NovaClient,
  type NovaLine,
  type NovaSettings,
  type SayOutcome,
} from '@quantum-race/nova-connector';

class FakeNova implements NovaClient {
  said: NovaLine[] = [];
  silenced = 0;
  next: SayOutcome[] = [];
  async status() {
    return { ok: true, outcome: 'queued' as const, version: '2.1.8' };
  }
  async say(line: NovaLine) {
    const o = this.next.shift() ?? 'queued';
    if (o === 'queued') this.said.push(line);
    return o;
  }
  async silence() {
    this.silenced++;
    return 'queued' as const;
  }
}

const META = { kind: 'official' as const, replay: false, run: 1 };

function rig(over: Partial<NovaSettings> = {}) {
  let now = 1_000_000;
  const nova = new FakeNova();
  const c = new RaceCommentator(
    nova,
    { ...DEFAULT_NOVA_SETTINGS, enabled: true, frequency: 'high', ...over },
    () => now,
  );
  c.handle({
    type: 'session',
    sessionId: 's1',
    version: 1,
    status: 'playing',
    meta: META,
  } as never);
  let i = 0;
  const ev = (
    type: string,
    extra: Record<string, unknown> = {},
    meta: Record<string, unknown> = META,
  ) =>
    c.handle({
      type: 'event',
      v: 1,
      sessionId: 's1',
      meta,
      event: { id: `qr:s1:1:${i++}`, t: i * 100, releasedAt: now, type, ...extra },
    } as never);
  const run = async (ms: number) => {
    for (let k = 0; k < ms; k += 200) {
      now += 200;
      await c.tick();
    }
  };
  return { c, nova, ev, run, advance: (ms: number) => (now += ms) };
}

describe('QR-018 commentator: what NOVA hears', () => {
  it('speaks released events as owner-styled lines and ignores duplicates', async () => {
    const { nova, c, run } = rig();
    const msg = {
      type: 'event',
      v: 1,
      sessionId: 's1',
      meta: META,
      event: { id: 'qr:s1:1:7', t: 1, releasedAt: 1, type: 'overtake', displayName: 'StarPilot' },
    };
    c.handle(msg);
    c.handle(msg);
    await run(10_000);
    expect(nova.said).toHaveLength(1);
    expect(nova.said[0]).toMatchObject({ id: 'qr:s1:1:7', kind: 'overtake' });
    expect(nova.said[0]!.text).toContain('StarPilot');
  });

  it('only the briefing phase and the «3» of the countdown are commented', async () => {
    const { nova, ev, run } = rig();
    ev('phase', { phase: 'briefing' });
    ev('phase', { phase: 'asteroids' });
    await run(5_000);
    for (const n of [5, 4, 3, 2, 1]) ev('countdown', { n });
    await run(5_000);
    expect(nova.said.map((l) => l.kind)).toEqual(['briefing', 'countdown']);
  });

  it('respects the broadcast delay and drops lines that went stale', async () => {
    const { nova, ev, run } = rig({ delayMs: 3_000 });
    ev('quantum_boost', { displayName: 'A' });
    await run(2_800);
    expect(nova.said).toHaveLength(0);
    await run(600);
    expect(nova.said).toHaveLength(1);
    const late = rig({ delayMs: 0 });
    late.nova.next = ['offline'];
    late.ev('shield_damage', { displayName: 'B' });
    late.advance(10_000); // NOVA was busy/unreachable: the moment has passed
    await late.run(400);
    expect(late.nova.said).toHaveLength(0);
  });

  it('keeps a bounded, prioritised queue and never exceeds NOVA rate limits', async () => {
    const { nova, ev, run, c } = rig();
    for (let k = 0; k < 40; k++) ev('quantum_boost', { displayName: `P${k}` });
    expect(c.pending().length).toBeLessThanOrEqual(6);
    ev('storm_critical', { n: 12 });
    expect(c.pending().some((p) => p.event === 'storm_critical')).toBe(true);
    expect(c.pending().length).toBeLessThanOrEqual(6);
    nova.said = [];
    for (let k = 0; k < 200; k++) ev('overtake', { displayName: `Q${k}` });
    await run(60_000);
    expect(nova.said.length).toBeLessThanOrEqual(20);
  });

  it('lines are spoken in race order, not by priority', async () => {
    const { nova, ev, run } = rig();
    ev('finalists', { n: 5 });
    ev('final_jump');
    await run(10_000);
    expect(nova.said.map((l) => l.kind)).toEqual(['finalists', 'final_jump']);
  });

  it('the winner outranks and clears obsolete chatter, and can interrupt NOVA', async () => {
    const { nova, ev, run, c } = rig({ interruptForWinner: true });
    ev('overtake', { displayName: 'A' });
    await run(400);
    ev('shield_damage', { displayName: 'B' });
    ev('engine_failure', { displayName: 'C' });
    ev('winner_revealed', { displayName: 'Winner_1', tickets: 1, total: 94 });
    expect(c.pending().map((p) => p.event)).toEqual(['winner_revealed']);
    // QR-038: «callar» goes out right before the winner line, not on arrival.
    expect(nova.silenced).toBe(0);
    ev('impossible_jump', { displayName: 'Winner_1' });
    await run(400);
    expect(nova.silenced).toBe(1); // one interruption per reveal, not one per line
    await run(4_000);
    const kinds = nova.said.map((l) => l.kind);
    expect(kinds.indexOf('winner_revealed')).toBeLessThan(kinds.indexOf('impossible_jump'));
    expect(nova.said.find((l) => l.kind === 'winner_revealed')!.text).toContain('Winner_1');
  });

  it('it can only name a winner from a released winner event', async () => {
    const { nova, ev, run } = rig({ personality: 'professional' });
    for (const t of ['launch', 'quantum_boost', 'overtake', 'finalists', 'final_jump'])
      ev(t, { displayName: 'Leader', n: 5 });
    await run(30_000);
    expect(nova.said.some((l) => /ganador|gana|winner/i.test(l.text))).toBe(false);
    ev('winner_revealed', { displayName: 'Leader', tickets: 3, total: 10 });
    await run(400);
    expect(nova.said.at(-1)!.text).toMatch(/ganador es Leader/);
  });

  it('pause, seek, restart and unload drop queued lines; pause silences NOVA', async () => {
    const { nova, ev, run, c } = rig({ frequency: 'low', interruptForWinner: true });
    ev('storm_critical', { n: 9 });
    await run(400);
    ev('finalists', { n: 5 });
    ev('launch', { n: 50 });
    c.handle({
      type: 'session',
      sessionId: 's1',
      version: 2,
      status: 'paused',
      meta: META,
    } as never);
    expect(c.pending()).toHaveLength(0);
    expect(nova.silenced).toBe(1);
    c.handle({
      type: 'session',
      sessionId: 's1',
      version: 3,
      status: 'playing',
      meta: META,
    } as never);
    ev('finalists', { n: 5 });
    c.handle({
      type: 'session',
      sessionId: 's1',
      version: 4,
      status: 'playing',
      meta: META,
    } as never); // seek
    expect(c.pending()).toHaveLength(0);
    ev('finalists', { n: 4 });
    c.handle({
      type: 'session',
      sessionId: 's1',
      version: 5,
      status: 'playing',
      meta: { ...META, run: 2 },
    } as never);
    expect(c.pending()).toHaveLength(0);
  });

  it('demo and replay commentary are switched independently; mute and disable say nothing', async () => {
    const demoOff = rig({ commentDemo: false });
    demoOff.ev('launch', { n: 3 }, { kind: 'demo', replay: false, run: 1 });
    demoOff.ev('launch', { n: 3 }, { kind: 'rehearsal', replay: false, run: 1 });
    demoOff.ev('launch', { n: 3 }, { kind: 'official', replay: true, run: 1 });
    await demoOff.run(10_000);
    expect(demoOff.nova.said).toHaveLength(0);
    const replayOn = rig({ commentReplay: true, commentDemo: false });
    replayOn.ev('launch', { n: 3 }, { kind: 'official', replay: true, run: 2 });
    await replayOn.run(1_000);
    expect(replayOn.nova.said).toHaveLength(1);
    for (const over of [{ muted: true }, { enabled: false }]) {
      const r = rig(over);
      r.ev('winner_revealed', { displayName: 'X', tickets: 1, total: 2 });
      await r.run(1_000);
      expect(r.nova.said).toHaveLength(0);
    }
  });

  it('retries a rate-limited line with the same id, and reports a wrong key', async () => {
    const { nova, ev, run, c } = rig();
    nova.next = ['rate_limited'];
    ev('winner_revealed', { displayName: 'W', tickets: 2, total: 9 });
    await run(5_000); // the bucket refills at 18/min before NOVA is asked again
    expect(nova.said).toHaveLength(1);
    expect(nova.said[0]!.id).toBe('qr:s1:1:0');
    // An ordinary line that cannot be retried in time is dropped, not said late.
    nova.next = ['rate_limited'];
    ev('finalists', { n: 5 });
    await run(8_000);
    expect(nova.said).toHaveLength(1);
    nova.next = ['unauthorized'];
    ev('impossible_jump', { displayName: 'W' });
    await run(5_000);
    expect(c.status.connection).toBe('unauthorized');
  });
});

describe('QR-038 hardening', () => {
  it('by default never cuts NOVA (no «callar» on pause or winner)', async () => {
    const { nova, ev, run, c } = rig();
    ev('overtake', { displayName: 'A' });
    await run(400);
    ev('winner_revealed', { displayName: 'W', tickets: 1, total: 9 });
    await run(400);
    c.handle({
      type: 'session',
      sessionId: 's1',
      version: 2,
      status: 'paused',
      meta: META,
    } as never);
    expect(nova.silenced).toBe(0);
    expect(nova.said.map((l) => l.kind)).toEqual(['overtake', 'winner_revealed']);
  });

  it('the opt-in «callar» honours the broadcast delay and precedes the winner line', async () => {
    const order: string[] = [];
    const { nova, ev, run } = rig({ interruptForWinner: true, delayMs: 3_000 });
    const say = nova.say.bind(nova);
    nova.say = async (l) => (order.push(`say:${l.kind}`), say(l));
    nova.silence = async () => (order.push('callar'), 'queued' as const);
    ev('overtake', { displayName: 'A' });
    await run(3_200);
    ev('winner_revealed', { displayName: 'W', tickets: 1, total: 9 });
    await run(2_800);
    expect(order).toEqual(['say:overtake']); // nothing cut before the delayed moment
    await run(400);
    expect(order).toEqual(['say:overtake', 'callar', 'say:winner_revealed']);
  });

  it('owner «Callar» and mute drop everything pending, the winner line included', async () => {
    const a = rig({ delayMs: 5_000 });
    a.ev('winner_revealed', { displayName: 'W', tickets: 1, total: 9 });
    await a.c.callSilence();
    expect(a.c.pending()).toHaveLength(0);
    await a.run(10_000);
    expect(a.nova.said).toHaveLength(0);
    const b = rig({ delayMs: 5_000 });
    b.ev('winner_revealed', { displayName: 'W', tickets: 1, total: 9 });
    b.c.updateSettings({ ...DEFAULT_NOVA_SETTINGS, enabled: true, muted: true });
    expect(b.c.pending()).toHaveLength(0);
  });

  it('a late reply from before a reset cannot resurrect the ended queue', async () => {
    const { nova, ev, c } = rig();
    let release!: (o: SayOutcome) => void;
    nova.say = () => new Promise<SayOutcome>((r) => (release = r));
    ev('winner_revealed', { displayName: 'W', tickets: 1, total: 9 });
    const sending = c.tick(); // in flight
    c.handle({
      type: 'session',
      sessionId: 's1',
      version: 2,
      status: 'playing',
      meta: { ...META, run: 2 },
    } as never); // restart: new run
    release('rate_limited'); // NOVA answers «retry later» for the OLD run
    await sending;
    expect(c.pending()).toHaveLength(0);
  });
});

describe('QR-018 phrases: names are text, never instructions', () => {
  it('cleans names and cannot be tricked into new placeholders', () => {
    expect(speakableName('Bad‮Name\u0007')).toBe('Bad Name');
    expect(speakableName('{winner}<script>')).toBe('winnerscript');
    expect(speakableName('x'.repeat(80))).toHaveLength(25);
    expect(fill('Hola {name} ({n})', { name: '{n}{chance}', n: 4 }, 'es')).toBe('Hola nchance (4)');
    expect(fill('{tickets}/{total} = {chance}', { tickets: 1, total: 426 }, 'es')).toBe(
      '1/426 = 0,23 %',
    );
  });

  it('every personality has a line for every event in both languages', () => {
    for (const lang of ['es', 'en'] as const)
      for (const p of PERSONALITIES)
        for (const e of COMMENT_EVENTS) {
          const line = phraseFor(e, lang, p, 'seed');
          expect(line.length, `${lang}/${p}/${e}`).toBeGreaterThan(5);
          expect(line.length).toBeLessThanOrEqual(300);
        }
    expect(phraseFor('overtake', 'es', 'custom', 's', { overtake: '¡{name} al frente!' })).toBe(
      '¡{name} al frente!',
    );
  });
});
