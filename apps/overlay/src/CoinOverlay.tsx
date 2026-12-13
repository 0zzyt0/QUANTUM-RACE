/**
 * QR-042: «Cara o Cruz / Heads or Tails» OBS browser source.
 *
 * Read-only presentation of the round stored by the desktop app. Everything it
 * shows comes from the server state; the 10-second spin and the result card are
 * placed on the server's absolute timeline, so refreshing the source, OBS
 * restarting or a reconnect shows the same moment again. It never votes, pays
 * or decides anything, and an empty state paints nothing (transparent).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ueeFace from '../../desktop/src/renderer/src/assets/coins/coin-uee.png';
import vanduulFace from '../../desktop/src/renderer/src/assets/coins/coin-vanduul.png';
import type { OverlayParams } from './params';
import { useViewport } from './scale';
import { spinAngle } from './coinMath';

export interface CoinState {
  type: 'coin';
  serverNow: number;
  epoch: string;
  seq: number;
  phase:
    | 'idle'
    | 'voting'
    | 'counting'
    | 'spinning'
    | 'result'
    | 'tie'
    | 'no_votes'
    | 'cancelled'
    | 'paused'
    | 'failed';
  roundId: string | null;
  mode: 'production' | 'demo' | null;
  heads: number;
  tails: number;
  total: number;
  headsPct: number;
  tailsPct: number;
  kind: 'qp' | 'tickets' | null;
  amount: number;
  closesAt: number | null;
  spinStartsAt: number | null;
  spinEndsAt: number | null;
  clearsAt: number | null;
  landOn: 'heads' | 'tails' | null;
  credited: number | null;
}

/** Ping period and the silence after which the feed is considered dead (review O1). */
const PING_MS = 5_000;
const SILENCE_MS = 12_000;
/** After a disconnect the last state may stay this long; then the source goes blank. */
const STALE_MS = 3_000;

/**
 * Read-only feed with reconnection (review O1/O2).
 *
 * - A disconnect, a heartbeat timeout or a key change blanks the source after
 *   STALE_MS unless a fresh state arrived: a closed app never leaves an old
 *   voting screen frozen in OBS.
 * - The clock is performance.now() plus an offset to the hub's monotonic clock.
 *   Within one app run (epoch) the offset only ever grows, taking the least
 *   delayed sample, so a late packet or a heartbeat never moves the clock back.
 * - Messages older than the newest one of the same epoch are ignored.
 */
function useCoinFeed(token: string) {
  const [state, setState] = useState<CoinState | null>(null);
  const offset = useRef<number | null>(null);
  const epoch = useRef<string | null>(null);
  const lastSeq = useRef(0);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry = 500;
    let timer: number | undefined;
    let ping: number | undefined;
    let stale: number | undefined;
    let lastHeard = performance.now();
    let stopped = false;
    // A new key is a new feed: nothing from the previous one stays on screen.
    setState(null);
    offset.current = null;
    epoch.current = null;
    lastSeq.current = 0;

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
        `ws://${location.host}/ws?scope=coin&token=${encodeURIComponent(token)}`,
      );
      ws = sock;
      sock.onopen = () => {
        retry = 500;
        lastHeard = performance.now();
        ping = window.setInterval(() => {
          if (performance.now() - lastHeard > SILENCE_MS) {
            // Half-open connection: drop it without waiting for the browser.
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
        let msg: Omit<Partial<CoinState>, 'type'> & { type?: string };
        try {
          msg = JSON.parse(String(m.data));
        } catch {
          return;
        }
        if (msg.type === 'coin' && typeof msg.epoch === 'string' && typeof msg.seq === 'number') {
          if (msg.epoch !== epoch.current) {
            // The app restarted: its clock is a new one.
            epoch.current = msg.epoch;
            lastSeq.current = 0;
            offset.current = null;
          } else if (msg.seq <= lastSeq.current) {
            return; // stale message
          }
          lastSeq.current = msg.seq;
        } else if (msg.type !== 'pong') {
          return;
        }
        if (typeof msg.serverNow === 'number') {
          const sample = msg.serverNow - performance.now();
          if (offset.current === null || sample > offset.current) offset.current = sample;
        }
        if (msg.type === 'coin') {
          window.clearTimeout(stale);
          stale = undefined;
          setState(msg as unknown as CoinState);
        }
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

  const serverTime = useCallback(
    () => (offset.current === null ? null : performance.now() + offset.current),
    [],
  );
  return { state, serverTime };
}

/**
 * Per-round presentation clock (review O2): never earlier than what was already
 * shown for the same round, and a round that has cleared never comes back.
 */
function useRoundClock(state: CoinState | null, serverTime: () => number | null) {
  const shown = useRef<{ id: string | null; t: number }>({ id: null, t: -Infinity });
  const cleared = useRef(new Set<string>());
  const current = useRef(state);
  current.current = state;
  const clock = useCallback((): number | null => {
    const raw = serverTime();
    const st = current.current;
    if (raw === null || !st) return null;
    const id = st.roundId;
    if (shown.current.id !== id) shown.current = { id, t: raw };
    shown.current.t = Math.max(shown.current.t, raw);
    const t = shown.current.t;
    if (id && st.clearsAt !== null && t >= st.clearsAt) cleared.current.add(id);
    return t;
  }, [serverTime]);
  const isCleared = (id: string | null) => id !== null && cleared.current.has(id);
  return { clock, isCleared };
}

function reducedMotionWanted(params: OverlayParams): boolean {
  if (params.motion === 'reduced') return true;
  if (params.motion === 'full') return false;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

export function CoinOverlay({ params }: { params: OverlayParams }) {
  const { t } = useTranslation();
  const { state, serverTime } = useCoinFeed(params.token);
  const { clock, isCleared } = useRoundClock(state, serverTime);
  const { w, h } = useViewport();
  const coinRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState<number | null>(null);
  const reduced = reducedMotionWanted(params);

  // One clock for the whole page. Text and phases follow a 4 Hz timer, which
  // keeps running when the browser does not paint frames (a hidden or
  // throttled source); the coin is drawn on every animation frame AND on every
  // tick, so it never freezes on a wrong face.
  useEffect(() => {
    const paint = (tNow: number) => {
      const el = coinRef.current;
      if (!el) return;
      if (state?.spinStartsAt && state.spinEndsAt && state.landOn) {
        const dur = state.spinEndsAt - state.spinStartsAt;
        const elapsed = tNow - state.spinStartsAt;
        if (reduced) {
          // Same timing, no rotation: the faces alternate, then the result face stays.
          const face =
            elapsed >= dur ? state.landOn : Math.floor(elapsed / 500) % 2 === 0 ? 'heads' : 'tails';
          el.style.transform = `rotateY(${face === 'tails' ? 180 : 0}deg)`;
        } else {
          el.style.transform = `rotateY(${spinAngle(elapsed, dur, state.landOn)}deg)`;
        }
      } else {
        el.style.transform = 'rotateY(0deg)';
      }
    };
    const tick = () => {
      const tNow = clock();
      setNow(tNow);
      if (tNow !== null) paint(tNow);
    };
    let raf = 0;
    const frame = () => {
      const tNow = clock();
      if (tNow !== null) paint(tNow);
      raf = requestAnimationFrame(frame);
    };
    tick();
    const timer = window.setInterval(tick, 250);
    raf = requestAnimationFrame(frame);
    return () => {
      window.clearInterval(timer);
      cancelAnimationFrame(raf);
    };
  }, [state, reduced, clock]);

  if (!state || state.phase === 'idle' || now === null) return null;
  if (isCleared(state.roundId)) return null;
  // The final card disappears on time even if the next message is late.
  if (state.clearsAt !== null && now >= state.clearsAt) return null;

  // While the spin is running the result is never shown, even if a message is early;
  // after it, the credited count appears only with the server's result message.
  const spinning = state.spinEndsAt !== null && state.landOn !== null && now < state.spinEndsAt;
  const landed = state.landOn !== null && !spinning;
  const showResult = landed && state.phase === 'result' && state.credited !== null;
  const secondsLeft =
    state.phase === 'voting' && state.closesAt !== null
      ? Math.max(0, Math.ceil((state.closesAt - now) / 1000))
      : null;
  const kind = state.kind ? t(`earning.${state.kind}`) : '';
  const side = (s: 'heads' | 'tails') => t(`coinOverlay.side.${s}`);

  const status =
    state.phase === 'voting'
      ? t('coinOverlay.voting', {
          time: `${Math.floor((secondsLeft ?? 0) / 60)}:${String((secondsLeft ?? 0) % 60).padStart(2, '0')}`,
        })
      : state.phase === 'counting'
        ? t('coinOverlay.counting')
        : spinning
          ? t('coinOverlay.spinning')
          : showResult
            ? t('coinOverlay.result', { side: side(state.landOn!) })
            : landed
              ? t('coinOverlay.settling')
              : t(`coinOverlay.final.${state.phase}`, { defaultValue: '' });

  // 1920×1080 composition scaled to the source size (any 16:9 or other size).
  const scale = Math.min(w / 1920, h / 1080);
  const winner = showResult ? state.landOn : null;

  return (
    <div
      className="coin-stage"
      style={{
        width: 1920,
        height: 1080,
        transform: `translate(${(w - 1920 * scale) / 2}px, ${(h - 1080 * scale) / 2}px) scale(${scale})`,
      }}
      aria-live="polite"
    >
      <div className="coin-header">
        <span className="coin-title">{t('coinOverlay.title')}</span>
        {state.mode === 'demo' && <span className="coin-badge">DEMO</span>}
      </div>
      <div className="coin-status">{status}</div>

      <div className="coin-row">
        <SidePanel
          side="heads"
          label={side('heads')}
          command="!cara"
          count={state.heads}
          pct={state.headsPct}
          winner={winner === 'heads'}
          loser={winner === 'tails'}
        />
        <div className={`coin-wrap ${state.phase === 'counting' ? 'coin-wobble' : ''}`}>
          <div className="coin" ref={coinRef}>
            <img className="coin-face" src={ueeFace} alt={side('heads')} />
            <img className="coin-face coin-back" src={vanduulFace} alt={side('tails')} />
          </div>
        </div>
        <SidePanel
          side="tails"
          label={side('tails')}
          command="!cruz"
          count={state.tails}
          pct={state.tailsPct}
          winner={winner === 'tails'}
          loser={winner === 'heads'}
        />
      </div>

      <div className="coin-footer">
        <span>{t('coinOverlay.voters', { count: state.total })}</span>
        <span className="coin-sep">·</span>
        <span>{t('coinOverlay.reward', { amount: state.amount, kind })}</span>
        {state.phase === 'voting' && (
          <>
            <span className="coin-sep">·</span>
            <span className="coin-how">{t('coinOverlay.howTo')}</span>
          </>
        )}
      </div>

      {showResult && (
        <div className="coin-result">
          {t('coinOverlay.credited', {
            count: state.credited ?? 0,
            amount: state.amount,
            kind,
          })}
        </div>
      )}
    </div>
  );
}

function SidePanel(p: {
  side: 'heads' | 'tails';
  label: string;
  command: string;
  count: number;
  pct: number;
  winner: boolean;
  loser: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div
      className={`coin-panel coin-panel-${p.side} ${p.winner ? 'coin-panel-win' : ''} ${
        p.loser ? 'coin-panel-lose' : ''
      }`}
    >
      <div className="coin-panel-label">{p.label}</div>
      <div className="coin-panel-pct">{p.pct}%</div>
      <div className="coin-bar">
        <div className="coin-bar-fill" style={{ width: `${p.pct}%` }} />
      </div>
      <div className="coin-panel-count">{t('coinOverlay.votes', { count: p.count })}</div>
      <div className="coin-panel-cmd">{p.command}</div>
    </div>
  );
}
