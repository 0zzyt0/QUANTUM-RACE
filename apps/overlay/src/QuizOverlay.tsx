/**
 * QR-027: STAR CITIZEN QUIZ! OBS browser source (1920×1080, transparent).
 *
 * Read-only: paints the sanitized public quiz state sent by the desktop (own
 * key, own scope). The fleet flies through an asteroid belt at the bottom;
 * ships that miss a question crash into an asteroid when the answer is
 * revealed. The correct letter only exists in the state once the desktop has
 * closed the question. Disconnected or stale → transparent.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { QuizPublicState } from '@quantum-race/shared';
import type { OverlayParams } from './params';
import { useViewport } from './scale';
import rock1 from './assets/quiz/asteroid-1.png';
import rock2 from './assets/quiz/asteroid-2.png';
import rock3 from './assets/quiz/asteroid-3.png';
import rock4 from './assets/quiz/asteroid-4.png';
import rock5 from './assets/quiz/asteroid-5.png';
import rock6 from './assets/quiz/asteroid-6.png';
import boom from './assets/quiz/explosion.png';
import nebula1 from './assets/quiz/nebula-1.png';
import nebula2 from './assets/quiz/nebula-2.png';
import nebula3 from './assets/quiz/nebula-3.png';
import planetRinged from './assets/quiz/planet-ringed.png';
import planetRed from './assets/quiz/planet-red.png';
import planetIce from './assets/quiz/planet-ice.png';
import './quiz.css';

const PING_MS = 5_000;
const SILENCE_MS = 12_000;
const STALE_MS = 3_000;
const SHOWN_NAMES = 40;

/** Key of a reveal (whose crash animation plays once). */
const revealKey = (s: QuizPublicState) =>
  (s.phase === 'REVEAL' || s.phase === 'FINISHED') && s.crashed.length > 0
    ? `${s.session}:${s.question?.number ?? 0}`
    : null;

/** Re-review L3: accept only a well-formed quiz snapshot. */
function isQuizState(m: unknown): m is QuizPublicState {
  const s = m as Partial<QuizPublicState> | null;
  return (
    !!s &&
    s.type === 'quiz' &&
    s.scope === 'quiz' &&
    s.v === 1 &&
    typeof s.seq === 'number' &&
    typeof s.serverNow === 'number' &&
    Array.isArray(s.pilots) &&
    Array.isArray(s.crashed) &&
    Array.isArray(s.podium)
  );
}

/**
 * Read-only feed. Re-review L3: every callback is fenced to its own connection
 * (a token change or unmount detaches it and clears the state at once); the
 * hub clock is followed with a monotonic offset (`performance.now`), so a PC
 * clock change cannot move the countdown; a reveal that was already on screen
 * when (re)connecting is not animated again.
 */
function useQuizFeed(token: string) {
  const [state, setState] = useState<QuizPublicState | null>(null);
  const [skip, setSkip] = useState<string | null>(null);
  const offset = useRef<number | null>(null);
  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry = 500;
    let timer: number | undefined;
    let ping: number | undefined;
    let stale: number | undefined;
    let lastHeard = performance.now();
    let stopped = false;
    let epoch: string | null = null;
    let lastSeq = -1;
    setState(null);
    setSkip(null);
    offset.current = null;
    const blankLater = () => {
      if (stale === undefined)
        stale = window.setTimeout(() => {
          if (!stopped) setState(null);
        }, STALE_MS);
    };
    const reconnect = () => {
      window.clearInterval(ping);
      if (stopped) return;
      blankLater();
      timer = window.setTimeout(open, retry);
      retry = Math.min(5000, retry * 2);
    };
    const open = () => {
      if (stopped) return;
      const sock = new WebSocket(
        `ws://${location.host}/ws?scope=quiz&token=${encodeURIComponent(token)}`,
      );
      ws = sock;
      const mine = () => !stopped && ws === sock;
      let fresh = true;
      sock.onopen = () => {
        if (!mine()) return;
        retry = 500;
        lastHeard = performance.now();
        ping = window.setInterval(() => {
          if (!mine()) return;
          if (performance.now() - lastHeard > SILENCE_MS) {
            sock.onclose = null;
            sock.onmessage = null;
            sock.close();
            reconnect();
            return;
          }
          sock.send(JSON.stringify({ type: 'ping' }));
        }, PING_MS);
      };
      sock.onmessage = (m) => {
        if (!mine()) return;
        lastHeard = performance.now();
        let msg: unknown;
        try {
          msg = JSON.parse(String(m.data));
        } catch {
          return;
        }
        const pong = msg as { type?: unknown; serverNow?: unknown } | null;
        // The clock offset only comes from a validated snapshot or a pong.
        if (pong?.type === 'pong' && Number.isFinite(pong.serverNow)) {
          offset.current = (pong.serverNow as number) - performance.now();
          return;
        }
        if (!isQuizState(msg) || !Number.isFinite(msg.serverNow)) return;
        offset.current = msg.serverNow - performance.now();
        if (!fresh && msg.epoch === epoch && msg.seq <= lastSeq) return;
        if (fresh) setSkip(revealKey(msg)); // already on screen: no replayed battle
        fresh = false;
        epoch = msg.epoch;
        lastSeq = msg.seq;
        window.clearTimeout(stale);
        stale = undefined;
        setState(msg);
      };
      sock.onclose = () => {
        if (!mine()) return;
        reconnect();
      };
    };
    open();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.clearTimeout(stale);
      window.clearInterval(ping);
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.close();
      }
      ws = null;
      offset.current = null;
    };
  }, [token]);
  return { state, offset, skip };
}

/** Deterministic pseudo-random in [0, 1) from an integer (ship layout, asteroid shapes). */
const rnd = (n: number) => {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};
const hue = (n: number) => Math.round((n * 137.508) % 360);

const ROCKS = [rock1, rock2, rock3, rock4, rock5, rock6];
/** Raiders drawn at most; beyond that, ships just explode (performance). */
const MAX_RAIDERS = 40;

/** Shared gradients for every ship (one copy per SVG). */
export function Defs() {
  return (
    <defs>
      <linearGradient id="qzHull" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f2f7fc" />
        <stop offset="0.45" stopColor="#a9b9ca" />
        <stop offset="1" stopColor="#3c4958" />
      </linearGradient>
      <linearGradient id="qzHullDark" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#7d8da0" />
        <stop offset="1" stopColor="#25303d" />
      </linearGradient>
      <linearGradient id="qzGlass" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#b8f4ff" />
        <stop offset="0.5" stopColor="#00a6d6" />
        <stop offset="1" stopColor="#042a40" />
      </linearGradient>
      <radialGradient id="qzGlow">
        <stop offset="0" stopColor="#ffffff" />
        <stop offset="0.35" stopColor="#7ef0ff" />
        <stop offset="1" stopColor="#00d9ff" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="qzTrail" x1="1" y1="0" x2="0" y2="0">
        <stop offset="0" stopColor="#00d9ff" stopOpacity="0.55" />
        <stop offset="1" stopColor="#00d9ff" stopOpacity="0" />
      </linearGradient>
      <linearGradient id="qzRaiderHull" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#4a3440" />
        <stop offset="0.5" stopColor="#24161d" />
        <stop offset="1" stopColor="#0d070a" />
      </linearGradient>
      <radialGradient id="qzRedGlow">
        <stop offset="0" stopColor="#fff0f0" />
        <stop offset="0.35" stopColor="#ff5a6e" />
        <stop offset="1" stopColor="#ff334f" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
}

/** A pilot's ship: metal hull, wings in the pilot's colour, glass canopy, twin engines. */
export function ShipArt({ n }: { n: number }) {
  const h = hue(n);
  return (
    <g transform="scale(1.35)">
      <path d="M-22 -5.5 L-95 -1.5 L-95 1.5 L-22 5.5 Z" fill="url(#qzTrail)" className="qz-trail" />
      <ellipse cx="-25" cy="-3.6" rx="7" ry="3.2" fill="url(#qzGlow)" className="qz-flame" />
      <ellipse cx="-25" cy="3.6" rx="7" ry="3.2" fill="url(#qzGlow)" className="qz-flame" />
      <path d="M3 -5 L-11 -21 L-20 -22 L-17 -5 Z" fill={`hsl(${h} 80% 55%)`} />
      <path d="M1 -5 L-11 -19.5 L-13.5 -19.5 L-4 -5 Z" fill="rgba(255,255,255,0.35)" />
      <path d="M3 5 L-11 21 L-20 22 L-17 5 Z" fill={`hsl(${h} 70% 38%)`} />
      <rect x="-24" y="-7" width="13" height="6.4" rx="2.2" fill="url(#qzHullDark)" />
      <rect x="-24" y="0.6" width="13" height="6.4" rx="2.2" fill="url(#qzHullDark)" />
      <path
        d="M36 0 C28 -2.6 16 -6.6 2 -7.6 L-15 -6.6 L-20 -3 L-20 3 L-15 6.6 L2 7.6 C16 6.6 28 2.6 36 0 Z"
        fill="url(#qzHull)"
        stroke="#0b1626"
        strokeWidth="0.6"
      />
      <path d="M31 -0.6 L5 -3.9 L-15 -3.9 L-15 -2.4 L5 -2.4 Z" fill={`hsl(${h} 85% 60%)`} />
      <path
        d="M9 -7 L9 7 M-5 -7.4 L-5 7.4 M20 -4 L20 4"
        stroke="rgba(5,11,20,0.45)"
        strokeWidth="0.5"
      />
      <path d="M25 -1 C21 -4.6 13 -5.4 8 -4.4 L9.5 -0.8 Z" fill="url(#qzGlass)" />
      <path
        d="M22 -2.6 C19 -4 15 -4.4 12 -4"
        stroke="rgba(255,255,255,0.7)"
        strokeWidth="0.6"
        fill="none"
      />
      <circle cx="-19" cy="-21.4" r="0.9" fill="#ff334f" className="qz-blink" />
    </g>
  );
}

/** The hostile raider (original design): dark claws, red veins and core, pointing left. */
function RaiderArt() {
  return (
    <g transform="scale(1.7)">
      <ellipse cx="31" cy="0" rx="11" ry="5" fill="url(#qzRedGlow)" className="qz-flame" />
      <path d="M17 -5 L23 -13 L21 -4 Z M17 5 L23 13 L21 4 Z" fill="#1a0f14" />
      <path
        d="M19 -4 C9 -15 -8 -21 -31 -19 C-15 -15 -5 -9 1 -3 Z"
        fill="url(#qzRaiderHull)"
        stroke="#ff334f"
        strokeOpacity="0.55"
        strokeWidth="0.6"
      />
      <path
        d="M19 4 C9 15 -8 21 -31 19 C-15 15 -5 9 1 3 Z"
        fill="url(#qzRaiderHull)"
        stroke="#ff334f"
        strokeOpacity="0.55"
        strokeWidth="0.6"
      />
      <path d="M27 0 L15 -6.5 L-22 -1.8 L-35 0 L-22 1.8 L15 6.5 Z" fill="url(#qzRaiderHull)" />
      <path
        d="M14 -4.5 L-19 -1.2 M14 4.5 L-19 1.2 M8 -12 L-14 -16 M8 12 L-14 16"
        stroke="#ff334f"
        strokeWidth="0.7"
        opacity="0.9"
        className="qz-veins"
      />
      <circle cx="7" cy="0" r="6" fill="url(#qzRedGlow)" opacity="0.8" />
      <circle cx="7" cy="0" r="2.4" fill="#ff8090" />
    </g>
  );
}

const DEBRIS = [0, 45, 90, 135, 180, 225, 270, 315];

/**
 * A ship that failed: a raider arrives, both exchange fire, the pilot's shield
 * fails and the ship explodes; the raider leaves. Pure CSS timeline
 * (quiz.css `qz-*` battle keyframes), staggered by `delay`.
 */
function Battle({
  n,
  x,
  name,
  delay,
  raider,
}: {
  n: number;
  x: number;
  name: string | null;
  delay: number;
  raider: boolean;
}) {
  const style = {
    ['--qz-d' as string]: `${delay}s`,
    ['--qz-fx' as string]: `${2150 - x}px`,
  };
  return (
    <g className="qz-battle" style={style}>
      {raider && (
        <>
          <line x1="62" y1="-114" x2="8" y2="-8" className="qz-laser qz-laser-red qz-shot-1" />
          <line x1="66" y1="-112" x2="14" y2="-2" className="qz-laser qz-laser-red qz-shot-3" />
          <line x1="62" y1="-114" x2="4" y2="0" className="qz-laser qz-laser-red qz-shot-5" />
          <line x1="40" y1="-10" x2="98" y2="-136" className="qz-laser qz-laser-blue qz-shot-2" />
          <line x1="44" y1="-6" x2="112" y2="-140" className="qz-laser qz-laser-blue qz-shot-4" />
          <g className="qz-raider">
            <RaiderArt />
          </g>
        </>
      )}
      <circle r="44" className="qz-shield" />
      <g className="qz-doomed">
        <g className="qz-ship-body" style={{ ['--qz-delay' as string]: `${(n % 7) * 0.4}s` }}>
          <ShipArt n={n} />
        </g>
        {name && (
          <text x="0" y="40" textAnchor="middle" className="qz-name">
            {name}
          </text>
        )}
      </g>
      <circle r="46" className="qz-flash" />
      <circle r="20" className="qz-shock" />
      <image href={boom} x="-80" y="-80" width="160" height="160" className="qz-boom-img" />
      {DEBRIS.map((a) => (
        <path
          key={a}
          d="M0 -3 L6 0 L0 3 L-2 0 Z"
          className="qz-debris"
          fill={a % 90 === 0 ? '#ffd166' : '#a9b9ca'}
          style={{
            ['--qz-dx' as string]: `${Math.cos((a * Math.PI) / 180) * (70 + rnd(n + a) * 60)}px`,
            ['--qz-dy' as string]: `${Math.sin((a * Math.PI) / 180) * (70 + rnd(n + a + 1) * 60)}px`,
            ['--qz-rot' as string]: `${200 + rnd(n * a) * 400}deg`,
          }}
        />
      ))}
    </g>
  );
}

function Ship({ n, name }: { n: number; name: string | null }) {
  return (
    <>
      <g className="qz-ship-body" style={{ ['--qz-delay' as string]: `${(n % 7) * 0.4}s` }}>
        <ShipArt n={n} />
      </g>
      {name && (
        <text x="0" y="40" textAnchor="middle" className="qz-name">
          {name}
        </text>
      )}
    </>
  );
}

/** Rotating PNG rocks drifting right → left across the lower half (three depth layers). */
function Asteroids({ front }: { front: boolean }) {
  const rocks = useMemo(
    () =>
      Array.from({ length: front ? 5 : 30 }, (_, i) => {
        const k = i + (front ? 500 : 0);
        const layer = front ? 2 : i % 3 === 0 ? 0 : 1;
        const size =
          layer === 0 ? 26 + rnd(k) * 30 : layer === 1 ? 46 + rnd(k) * 60 : 120 + rnd(k) * 70;
        const dur = (layer === 0 ? 90 : layer === 1 ? 55 : 26) * (0.8 + rnd(k + 3) * 0.4);
        return {
          i: k,
          src: ROCKS[Math.floor(rnd(k + 9) * ROCKS.length)]!,
          size,
          y: front ? 1000 + rnd(k + 5) * 90 : 600 + rnd(k + 5) * 460,
          dy: (rnd(k + 11) - 0.5) * 80,
          dur,
          delay: -rnd(k + 13) * dur,
          spin: (12 + rnd(k + 17) * 40) * (rnd(k + 19) > 0.5 ? 1 : -1),
          layer,
        };
      }),
    [front],
  );
  return (
    <g>
      {rocks.map((r) => (
        <g
          key={r.i}
          className={`qz-drift qz-layer-${r.layer}`}
          style={{
            ['--qz-y' as string]: `${r.y}px`,
            ['--qz-y2' as string]: `${r.y + r.dy}px`,
            animationDuration: `${r.dur}s`,
            animationDelay: `${r.delay}s`,
          }}
        >
          <image
            href={r.src}
            x={-r.size / 2}
            y={-r.size / 2}
            width={r.size}
            height={r.size}
            className="qz-spin"
            style={{
              animationDuration: `${Math.abs(r.spin)}s`,
              animationDirection: r.spin < 0 ? 'reverse' : 'normal',
            }}
          />
        </g>
      ))}
    </g>
  );
}

/**
 * Starfield on a canvas: three depths of stars rushing past (the fleet flies
 * to the right), with motion streaks on the near ones. Static when reduced.
 */
function Starfield({ moving }: { moving: boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const W = 1920;
    const H = 1080;
    const stars = Array.from({ length: 460 }, (_, i) => ({
      x: rnd(i * 3 + 1) * W,
      y: rnd(i * 3 + 2) * H,
      z: 0.15 + rnd(i * 3 + 3) ** 2 * 0.85,
      tw: rnd(i + 7) * Math.PI * 2,
      tint: rnd(i + 11),
    }));
    let raf = 0;
    let last = performance.now();
    const draw = (t: number) => {
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      ctx.clearRect(0, 0, W, H);
      for (const s of stars) {
        const speed = 25 + 900 * s.z * s.z;
        if (moving) {
          s.x -= speed * dt;
          if (s.x < -60) {
            s.x = W + rnd(s.y + t) * 60;
            s.y = rnd(s.x * 7 + t) * H;
          }
        }
        const a = (0.35 + 0.65 * s.z) * (0.8 + 0.2 * Math.sin(t / 400 + s.tw));
        const col =
          s.tint > 0.85
            ? `rgba(255,214,170,${a})`
            : s.tint > 0.7
              ? `rgba(170,210,255,${a})`
              : `rgba(235,244,255,${a})`;
        const len = moving ? speed * 0.035 : 0;
        if (len > 3) {
          ctx.strokeStyle = col;
          ctx.lineWidth = 0.6 + s.z * 1.8;
          ctx.beginPath();
          ctx.moveTo(s.x, s.y);
          ctx.lineTo(s.x + len, s.y);
          ctx.stroke();
        } else {
          ctx.fillStyle = col;
          ctx.fillRect(s.x, s.y, 0.6 + s.z * 2, 0.6 + s.z * 2);
        }
      }
      if (moving) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [moving]);
  return <canvas ref={ref} width={1920} height={1080} className="qz-stars" />;
}

/** Deep space behind the fleet: nebulae, planets and stars, all drifting past. */
export function SpaceBackground({ moving }: { moving: boolean }) {
  return (
    <div className={`qz-space${moving ? '' : ' qz-still'}`}>
      <img src={nebula1} alt="" className="qz-neb qz-neb-1" />
      <img src={nebula2} alt="" className="qz-neb qz-neb-2" />
      <img src={nebula3} alt="" className="qz-neb qz-neb-3" />
      <img src={planetRinged} alt="" className="qz-planet qz-planet-1" />
      <img src={planetIce} alt="" className="qz-planet qz-planet-2" />
      <img src={planetRed} alt="" className="qz-planet qz-planet-3" />
      <Starfield moving={moving} />
    </div>
  );
}

export function QuizOverlay({ params }: { params: OverlayParams }) {
  const { t } = useTranslation();
  const { state, offset, skip } = useQuizFeed(params.token);
  const { w, h } = useViewport();
  const [now, setNow] = useState(0);
  const shown = useRef({ key: '', left: 0 });
  useEffect(() => {
    const tick = () => setNow(offset.current === null ? 0 : performance.now() + offset.current);
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [offset]);

  if (!state || !state.session || !state.phase || state.phase === 'ABANDONED') return null;
  const scale = Math.min(w / 1920, h / 1080);
  const q = state.question;
  // A reveal already on screen when the source (re)connected is not replayed.
  const replayed = revealKey(state) !== null && revealKey(state) === skip;
  const crashed = new Set(replayed ? [] : state.crashed);
  // Flying ships plus the ones crashing right now; earlier crashes are gone.
  const ships = state.pilots.filter((p) => p.alive || crashed.has(p.n));
  const cols = Math.max(1, Math.ceil(Math.sqrt(ships.length * 4)));
  const total = q ? Math.max(1, q.closesAt - q.openedAt) : 1;
  // Clamped to the question's own duration and never counting back up.
  const raw = q && state.phase === 'QUESTION' ? Math.min(total, Math.max(0, q.closesAt - now)) : 0;
  const key = q ? `${state.session}:${q.number}` : '';
  if (shown.current.key !== key || raw < shown.current.left) shown.current = { key, left: raw };
  const remaining = shown.current.left;
  const reduced = params.motion === 'reduced';
  const battleOrder = new Map([...crashed].map((n, i) => [n, i]));

  return (
    <div
      className={`qz-root${reduced ? ' qz-reduced' : ''}`}
      style={{
        left: (w - 1920 * scale) / 2,
        top: (h - 1080 * scale) / 2,
        transform: `scale(${scale})`,
      }}
    >
      {!params.transparent && <SpaceBackground moving={!reduced} />}
      <div className="qz-brand">STAR CITIZEN QUIZ!</div>
      {state.mode === 'demo' && <div className="qz-demo">DEMO</div>}

      {state.phase === 'LOBBY' && (
        <div className="qz-card qz-lobby">
          <div className="qz-lobby-title">{t('quizOverlay.join')}</div>
          <div className="qz-lobby-count">
            {t('quizOverlay.pilots', { count: state.pilots.length + state.hiddenPilots })}
          </div>
          <div className="qz-howto">{t('quizOverlay.howTo')}</div>
        </div>
      )}

      {q && (state.phase === 'QUESTION' || state.phase === 'REVEAL') && (
        <div className="qz-card qz-question">
          <div className="qz-meta">
            {t('quizOverlay.question', { n: q.number })} ·{' '}
            {t(`quiz.level.${q.level}`, { defaultValue: q.level })} · {q.category}
          </div>
          <div className="qz-text">{q.text}</div>
          <div className="qz-options">
            {q.options.map((o) => (
              <div
                key={o.label}
                className={`qz-option${q.correctLabel === o.label ? ' qz-right' : q.correctLabel ? ' qz-dim' : ''}`}
              >
                <span className="qz-letter">{o.label}</span>
                {o.text}
              </div>
            ))}
          </div>
          {state.phase === 'QUESTION' ? (
            <div className="qz-timer">
              <div
                className="qz-bar"
                style={{ width: `${(100 * remaining) / Math.max(1, total)}%` }}
              />
              <span className="qz-secs">{Math.ceil(remaining / 1000)}</span>
              <span className="qz-answered">
                {t('quizOverlay.answered', { n: q.answered, alive: state.alive })}
              </span>
            </div>
          ) : (
            <div className="qz-result">
              {q.voided
                ? t('quizOverlay.voided')
                : state.crashed.length > 0
                  ? t('quizOverlay.crashed', { count: state.crashed.length })
                  : t('quizOverlay.allSafe')}
              {q.explanation && <div className="qz-explain">{q.explanation}</div>}
            </div>
          )}
        </div>
      )}

      {state.phase === 'FINISHED' && (
        <div className="qz-card qz-podium">
          <div className="qz-lobby-title">{t('quizOverlay.podium')}</div>
          {state.podium.map((p) => (
            <div key={p.position} className={`qz-place qz-place-${p.position}`}>
              <span className="qz-pos">{p.position}</span>
              <span className="qz-pname">{p.name}</span>
              <span className="qz-score">{p.score}</span>
            </div>
          ))}
        </div>
      )}

      <svg className="qz-field" width="1920" height="1080" viewBox="0 0 1920 1080">
        <Defs />
        {!reduced && <Asteroids front={false} />}
        {ships.map((p, i) => {
          const col = i % cols;
          const row = Math.floor(i / cols);
          const x = 120 + (col / Math.max(1, cols - 1 || 1)) * 1500 + rnd(p.n) * 40;
          const y = 730 + (row % 5) * 76 + rnd(p.n + 3) * 16;
          const name = i < SHOWN_NAMES ? p.name : null;
          const fighting = crashed.has(p.n) && state.phase !== 'QUESTION';
          const k = fighting ? battleOrder.get(p.n)! : 0;
          return (
            <g key={p.n} className="qz-ship" style={{ transform: `translate(${x}px, ${y}px)` }}>
              {fighting ? (
                <Battle
                  n={p.n}
                  x={x}
                  name={name}
                  delay={Math.min(k * 0.45, 6)}
                  raider={k < MAX_RAIDERS}
                />
              ) : (
                <Ship n={p.n} name={name} />
              )}
            </g>
          );
        })}
        {!reduced && <Asteroids front />}
      </svg>
      <div className="qz-alive">
        {t('quizOverlay.alive', {
          alive: state.alive,
          total: state.pilots.length + state.hiddenPilots,
        })}
      </div>
    </div>
  );
}
