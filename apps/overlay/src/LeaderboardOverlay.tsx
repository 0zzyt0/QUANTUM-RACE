/**
 * QR-054 — «Clasificaciones» OBS source (owner 2026-12-09: quiz style).
 * Rotates through the boards that have someone on them (or shows only
 * `?board=<key>`), over the same moving space background as the QUIZ!
 * (`transparent=1` removes it). Read-only; names and numbers only.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LEADERBOARD_KEYS,
  type LeaderboardKey,
  type LeaderboardPublicState,
} from '@quantum-race/shared';
import type { OverlayParams } from './params';
import { useViewport } from './scale';
import { SpaceBackground } from './QuizOverlay';
import './quiz.css';
import './leaderboard.css';

const PING_MS = 5_000;
const SILENCE_MS = 12_000;
const STALE_MS = 3_000;

function isBoardState(m: unknown): m is LeaderboardPublicState {
  const s = m as Partial<LeaderboardPublicState> | null;
  return (
    !!s &&
    s.type === 'leaderboard' &&
    s.scope === 'leaderboard' &&
    s.v === 1 &&
    typeof s.seq === 'number' &&
    Array.isArray(s.boards)
  );
}

/** Read-only feed, fenced per connection (same pattern as the quiz source). */
function useBoardFeed(token: string) {
  const [state, setState] = useState<LeaderboardPublicState | null>(null);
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
    const reconnect = () => {
      window.clearInterval(ping);
      if (stopped) return;
      if (stale === undefined)
        stale = window.setTimeout(() => {
          if (!stopped) setState(null);
        }, STALE_MS);
      timer = window.setTimeout(open, retry);
      retry = Math.min(5000, retry * 2);
    };
    const open = () => {
      if (stopped) return;
      const sock = new WebSocket(
        `ws://${location.host}/ws?scope=leaderboard&token=${encodeURIComponent(token)}`,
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
        if (!isBoardState(msg)) return;
        if (!fresh && msg.epoch === epoch && msg.seq <= lastSeq) return;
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
    };
  }, [token]);
  return state;
}

const fmt = new Intl.NumberFormat('es-ES');

export function LeaderboardOverlay({ params }: { params: OverlayParams }) {
  const { t } = useTranslation();
  const state = useBoardFeed(params.token);
  const { w, h } = useViewport();
  const pinned = (LEADERBOARD_KEYS as readonly string[]).includes(params.board ?? '')
    ? (params.board as LeaderboardKey)
    : null;
  const [index, setIndex] = useState(0);
  const rotateMs = params.rotate * 1000;
  useEffect(() => {
    if (pinned) return;
    const id = window.setInterval(() => setIndex((i) => i + 1), rotateMs);
    return () => window.clearInterval(id);
  }, [pinned, rotateMs]);

  if (!state || !state.mode) return null;
  const withRows = state.boards.filter((b) => b.rows.length > 0);
  // Existing OBS URLs pinned to either historical QP board remain usable.
  const effectivePinned =
    (pinned === 'giveawayQp' || pinned === 'loyaltyQp') &&
    state.boards.some((b) => b.key === 'qp')
      ? 'qp'
      : pinned;
  const board = effectivePinned
    ? state.boards.find((b) => b.key === effectivePinned)
    : withRows[index % Math.max(1, withRows.length)];
  if (!board) return null;
  const scale = Math.min(w / 1920, h / 1080);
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
      {!params.transparent && <SpaceBackground moving={!reduced} />}
      <div className="qz-brand">QUANTUM PLAY</div>
      {state.mode === 'demo' && <div className="qz-demo">DEMO</div>}
      <div className="lb-card" key={board.key}>
        <div className="lb-title">{t(`boardsOverlay.title.${board.key}`)}</div>
        <div className="lb-sub">
          {board.key === 'tickets'
            ? state.season
              ? state.season
              : ''
            : t(`boardsOverlay.hint.${board.key}`)}
        </div>
        {board.rows.length === 0 ? (
          <div className="lb-empty">{t('boardsOverlay.empty')}</div>
        ) : (
          board.rows.map((r, i) => (
            <div
              key={`${r.rank}-${r.name}-${i}`}
              className={`lb-row lb-rank-${Math.min(r.rank, 4)}`}
              style={{ animationDelay: `${0.15 + i * 0.08}s` }}
            >
              <span className="lb-pos">{r.rank}</span>
              <span className="lb-name">{r.name}</span>
              {board.key === 'tickets' && (
                <span className="lb-extra">{((r.extra ?? 0) / 100).toFixed(2)} %</span>
              )}
              {board.key === 'quiz' && (
                <span className="lb-extra">
                  {t('boardsOverlay.podiums', { count: r.extra ?? 0 })}
                </span>
              )}
              <span className="lb-value">{fmt.format(r.value)}</span>
            </div>
          ))
        )}
        {!pinned && withRows.length > 1 && (
          <div className="lb-dots">
            {withRows.map((b) => (
              <span key={b.key} className={b.key === board.key ? 'on' : ''} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
