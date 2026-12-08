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
import './quiz.css';

const PING_MS = 5_000;
const SILENCE_MS = 12_000;
const STALE_MS = 3_000;
const SHOWN_NAMES = 40;

function useQuizFeed(token: string) {
  const [state, setState] = useState<QuizPublicState | null>(null);
  const offset = useRef<number | null>(null);
  const epoch = useRef<string | null>(null);
  const lastSeq = useRef(-1);
  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry = 500;
    let timer: number | undefined;
    let ping: number | undefined;
    let stale: number | undefined;
    let lastHeard = performance.now();
    let stopped = false;
    const blankLater = () => {
      if (stale === undefined) stale = window.setTimeout(() => setState(null), STALE_MS);
    };
    const reconnect = () => {
      window.clearInterval(ping);
      if (stopped) return;
      blankLater();
      timer = window.setTimeout(open, retry);
      retry = Math.min(5000, retry * 2);
    };
    const open = () => {
      const sock = new WebSocket(
        `ws://${location.host}/ws?scope=quiz&token=${encodeURIComponent(token)}`,
      );
      ws = sock;
      let fresh = true;
      sock.onopen = () => {
        retry = 500;
        lastHeard = performance.now();
        ping = window.setInterval(() => {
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
        if (ws !== sock) return;
        lastHeard = performance.now();
        let msg: Partial<QuizPublicState> & { type?: string; serverNow?: number };
        try {
          msg = JSON.parse(String(m.data));
        } catch {
          return;
        }
        if (typeof msg.serverNow === 'number') offset.current = msg.serverNow - Date.now();
        if (msg.type !== 'quiz' || typeof msg.seq !== 'number') return;
        if (!fresh && msg.epoch === epoch.current && msg.seq <= lastSeq.current) return;
        fresh = false;
        epoch.current = msg.epoch ?? null;
        lastSeq.current = msg.seq;
        window.clearTimeout(stale);
        stale = undefined;
        setState(msg as QuizPublicState);
      };
      sock.onclose = () => {
        if (ws !== sock) return;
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
        ws.onclose = null;
        ws.close();
      }
    };
  }, [token]);
  return { state, offset };
}

/** Deterministic pseudo-random in [0, 1) from an integer (ship layout, asteroid shapes). */
const rnd = (n: number) => {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};
const hue = (n: number) => Math.round((n * 137.508) % 360);

function Ship({
  n,
  x,
  y,
  crashing,
  name,
}: {
  n: number;
  x: number;
  y: number;
  crashing: boolean;
  name: string | null;
}) {
  return (
    <g
      className={crashing ? 'qz-ship qz-crash' : 'qz-ship'}
      style={{
        transform: `translate(${x}px, ${y}px)`,
        ['--qz-delay' as string]: `${(n % 7) * 0.4}s`,
      }}
    >
      <g className="qz-ship-body">
        <path
          d="M24 0 L-12 -10 L-6 0 L-12 10 Z"
          fill={`hsl(${hue(n)} 85% 62%)`}
          stroke="#E8F4FF"
          strokeWidth="1.2"
        />
        <path d="M-12 -4 L-26 0 L-12 4 Z" className="qz-flame" />
      </g>
      {name && (
        <text x="0" y="26" textAnchor="middle" className="qz-name">
          {name}
        </text>
      )}
      {crashing && <circle r="30" className="qz-boom" />}
    </g>
  );
}

export function QuizOverlay({ params }: { params: OverlayParams }) {
  const { t } = useTranslation();
  const { state, offset } = useQuizFeed(params.token);
  const { w, h } = useViewport();
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now() + (offset.current ?? 0));
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [offset]);

  const asteroids = useMemo(
    () =>
      Array.from({ length: 26 }, (_, i) => ({
        x: 80 + i * 70 + rnd(i) * 40,
        y: 760 + rnd(i + 99) * 280,
        r: 10 + rnd(i + 7) * 22,
        i,
      })),
    [],
  );

  if (!state || !state.session || !state.phase || state.phase === 'ABANDONED') return null;
  const scale = Math.min(w / 1920, h / 1080);
  const q = state.question;
  const crashed = new Set(state.crashed);
  // Flying ships plus the ones crashing right now; earlier crashes are gone.
  const ships = state.pilots.filter((p) => p.alive || crashed.has(p.n));
  const cols = Math.max(1, Math.ceil(Math.sqrt(ships.length * 4)));
  const remaining = q && state.phase === 'QUESTION' ? Math.max(0, q.closesAt - now) : 0;
  const total = q ? q.closesAt - q.openedAt : 1;
  const reduced = params.motion === 'reduced';

  return (
    <div
      className={`qz-root${reduced ? ' qz-reduced' : ''}`}
      style={{
        left: (w - 1920 * scale) / 2,
        top: (h - 1080 * scale) / 2,
        transform: `scale(${scale})`,
      }}
    >
      <div className="qz-brand">STAR CITIZEN QUIZ!</div>
      {state.mode === 'demo' && <div className="qz-demo">DEMO</div>}

      {state.phase === 'LOBBY' && (
        <div className="qz-card qz-lobby">
          <div className="qz-lobby-title">{t('quizOverlay.join')}</div>
          <div className="qz-lobby-count">
            {t('quizOverlay.pilots', { count: state.pilots.length + state.hiddenPilots })}
          </div>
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
        {asteroids.map((a) => (
          <circle key={a.i} cx={a.x} cy={a.y} r={a.r} className="qz-rock" />
        ))}
        {ships.map((p, i) => {
          const col = i % cols;
          const row = Math.floor(i / cols);
          const x = 120 + (col / Math.max(1, cols - 1 || 1)) * 1500 + rnd(p.n) * 40;
          const y = 760 + (row % 5) * 60 + rnd(p.n + 3) * 20;
          return (
            <Ship
              key={p.n}
              n={p.n}
              x={x}
              y={y}
              crashing={crashed.has(p.n) && state.phase !== 'QUESTION'}
              name={i < SHOWN_NAMES ? p.name : null}
            />
          );
        })}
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
