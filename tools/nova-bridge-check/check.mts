/**
 * Developer check against a REAL NOVA AI bridge (QR-018).
 *
 *   NOVA_KEY=<pairing key> [NOVA_PORT=2957] pnpm nova:check [--race] [--lang en] [--personality sports]
 *
 * 1. Asks NOVA for its status (protocol 1).
 * 2. Sends one test line.
 * 3. With --race: plays a 30-second DEMO race in real time through the shared
 *    session and the commentator, exactly as the app does, so NOVA narrates it.
 *
 * Only a human listening to NOVA can confirm the voice works end to end.
 */
import {
  DEFAULT_NOVA_SETTINGS,
  NovaBridgeClient,
  RaceCommentator,
  type Lang,
  type Personality,
} from '@quantum-race/nova-connector';
import { SessionHub, monotonicNow } from '@quantum-race/overlay-server';
import { demoPilots } from '@quantum-race/simulator';

const key = process.env.NOVA_KEY ?? '';
const port = Number(process.env.NOVA_PORT ?? 2957);
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
if (key.length < 32) {
  console.error('Set NOVA_KEY to the pairing key copied from NOVA (Ajustes › QUIZ!).');
  process.exit(2);
}

const client = new NovaBridgeClient(port, key);
const status = await client.status();
console.log('status:', status);
if (!status.ok) process.exit(1);
console.log(
  'test line:',
  await client.say({
    id: `qr:check:${Date.now()}`,
    kind: 'prueba',
    text: 'Prueba de voz de QUANTUM RACE.',
  }),
);

if (process.argv.includes('--race')) {
  const hub = new SessionHub();
  const commentator = new RaceCommentator(
    client,
    {
      ...DEFAULT_NOVA_SETTINGS,
      enabled: true,
      lang: (arg('lang') as Lang) ?? 'es',
      personality: (arg('personality') as Personality) ?? 'epic',
      commentDemo: true,
    },
    monotonicNow,
  );
  hub.subscribe('hud', (m) => commentator.handle(m));
  const participants = demoPilots(7, 12);
  const winner = participants.find((p) => p.weight === 1) ?? participants[0]!;
  hub.load(
    { participants, winnerName: winner.name, seed: 1234, durationMs: 30_000 },
    { kind: 'demo', drawId: null, seasonName: null, prize: null, replay: false },
  );
  hub.play();
  const started = Date.now();
  const timer = setInterval(() => {
    hub.tick();
    void commentator.tick();
  }, 100);
  await new Promise((r) => setTimeout(r, 40_000));
  clearInterval(timer);
  console.log(
    `race done in ${Math.round((Date.now() - started) / 1000)} s; commentator:`,
    commentator.status,
  );
}
