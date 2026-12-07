/**
 * QR-042: «Cara o Cruz / Heads or Tails» OBS browser source.
 *
 * Read-only presentation of the round stored by the desktop app. Everything it
 * shows comes from the server state; the 10-second spin and the result card are
 * placed on the server's absolute timeline, so refreshing the source, OBS
 * restarting or a reconnect shows the same moment again. It never votes, pays
 * or decides anything, and an empty state paints nothing (transparent).
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ueeFace from '../../desktop/src/renderer/src/assets/coins/coin-uee.png';
import vanduulFace from '../../desktop/src/renderer/src/assets/coins/coin-vanduul.png';
import type { OverlayParams } from './params';
import { useViewport } from './scale';
import { spinAngle } from './coinMath';

export interface CoinState {
  type: 'coin';
  serverNow: number;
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

/** Read-only feed with reconnection; the clock is kept on a monotonic base. */
function useCoinFeed(token: string) {
  const [state, setState] = useState<CoinState | null>(null);
  const [connected, setConnected] = useState(false);
  // server time ≈ performance.now() + offset (monotonic, immune to PC clock jumps)
  const offset = useRef(0);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry = 500;
    let timer: number | undefined;
    let ping: number | undefined;
    let stopped = false;
    const open = () => {
      ws = new WebSocket(`ws://${location.host}/ws?scope=coin&token=${encodeURIComponent(token)}`);
      ws.onopen = () => {
        retry = 500;
        setConnected(true);
        ping = window.setInterval(() => ws?.send(JSON.stringify({ type: 'ping' })), 15_000);
      };
      ws.onmessage = (m) => {
        const msg = JSON.parse(String(m.data)) as { type: string; serverNow?: number };
        if (typeof msg.serverNow === 'number') offset.current = msg.serverNow - performance.now();
        if (msg.type === 'coin') setState(msg as unknown as CoinState);
      };
      ws.onclose = () => {
        setConnected(false);
        window.clearInterval(ping);
        if (stopped) return;
        timer = window.setTimeout(open, retry);
        retry = Math.min(5000, retry * 2);
      };
    };
    open();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.clearInterval(ping);
      ws?.close();
    };
  }, [token]);

  return { state, connected, serverTime: () => performance.now() + offset.current };
}

function reducedMotionWanted(params: OverlayParams): boolean {
  if (params.motion === 'reduced') return true;
  if (params.motion === 'full') return false;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

export function CoinOverlay({ params }: { params: OverlayParams }) {
  const { t } = useTranslation();
  const { state, serverTime } = useCoinFeed(params.token);
  const { w, h } = useViewport();
  const coinRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => serverTime());
  const reduced = reducedMotionWanted(params);

  // One clock for the whole page: animation frame for the coin, a 4 Hz tick for text.
  useEffect(() => {
    let raf = 0;
    let lastText = 0;
    const frame = () => {
      const tNow = serverTime();
      if (tNow - lastText > 250) {
        lastText = tNow;
        setNow(tNow);
      }
      const el = coinRef.current;
      if (el && state?.spinStartsAt && state.spinEndsAt && state.landOn) {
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
      } else if (el) {
        el.style.transform = 'rotateY(0deg)';
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [state, reduced, serverTime]);

  if (!state || state.phase === 'idle') return null;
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
