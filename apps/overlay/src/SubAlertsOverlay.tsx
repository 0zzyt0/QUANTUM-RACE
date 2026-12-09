/**
 * QR-055 — sub / renewal / gift alerts for OBS (owner 2026-12-09: "designed by
 * Claude, adjusted later"). Holographic card in the QUIZ! style:
 *   QUANTUM ENERGY SURGE (subs, renewals, gifts of 1–4),
 *   COMMUNITY FLEET BOOST (gifts of 5–19),
 *   LEGENDARY CONTRIBUTION DETECTED (gifts of 20 or more).
 * Gifts launch one ship per gifted sub (max 20) across the screen. Each alert
 * id plays once; alerts already present when the source (re)connects are
 * skipped. Transparent background. Read-only.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SUB_ALERT_SHOW_MS, type SubAlertsPublicState } from '@quantum-race/shared';
import type { OverlayParams } from './params';
import { useViewport } from './scale';
import { SHIP_IDS } from '@quantum-race/shared';
import { ShipDefs, ShipSvg } from '@quantum-race/ui';
import './quiz.css';
import './subalerts.css';

const PING_MS = 5_000;
const SILENCE_MS = 12_000;

function isAlertState(m: unknown): m is SubAlertsPublicState {
  const s = m as Partial<SubAlertsPublicState> | null;
  return (
    !!s &&
    s.type === 'subalerts' &&
    s.scope === 'subalerts' &&
    s.v === 1 &&
    typeof s.seq === 'number' &&
    Array.isArray(s.alerts)
  );
}

/**
 * Read-only feed. Review S1/S2: the server schedules every card (`showAt`,
 * same clock as `serverNow`); this source only shows the alert whose window
 * contains "now". On every (re)connect, a mode change or a new server epoch,
 * alerts whose card had already started are the baseline and are never shown
 * again; everything is cleared at once when the mode or epoch changes.
 */
function useAlertFeed(token: string) {
  const [state, setState] = useState<SubAlertsPublicState | null>(null);
  const [skip, setSkip] = useState<ReadonlySet<string>>(new Set());
  const offset = useRef<number | null>(null);
  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry = 500;
    let timer: number | undefined;
    let ping: number | undefined;
    let lastHeard = performance.now();
    let stopped = false;
    let epoch: string | null = null;
    let mode: SubAlertsPublicState['mode'] | undefined;
    let lastSeq = -1;
    setState(null);
    setSkip(new Set());
    offset.current = null;
    const reconnect = () => {
      window.clearInterval(ping);
      if (stopped) return;
      timer = window.setTimeout(open, retry);
      retry = Math.min(5000, retry * 2);
    };
    const open = () => {
      if (stopped) return;
      const sock = new WebSocket(
        `ws://${location.host}/ws?scope=subalerts&token=${encodeURIComponent(token)}`,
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
        if (pong?.type === 'pong' && Number.isFinite(pong.serverNow)) {
          offset.current = (pong.serverNow as number) - performance.now();
          return;
        }
        if (!isAlertState(msg) || !Number.isFinite(msg.serverNow)) return;
        offset.current = msg.serverNow - performance.now();
        const boundary = fresh || msg.epoch !== epoch || msg.mode !== mode;
        if (!boundary && msg.seq <= lastSeq) return;
        if (boundary) {
          // Baseline: cards that already started are never replayed.
          setSkip(new Set(msg.alerts.filter((a) => a.showAt <= msg.serverNow).map((a) => a.id)));
        }
        fresh = false;
        epoch = msg.epoch;
        mode = msg.mode;
        lastSeq = msg.seq;
        setState(msg);
      };
      sock.onclose = () => {
        if (!mine()) return;
        setState(null);
        reconnect();
      };
    };
    open();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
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
  return { state, skip, offset };
}

const HEADLINE = {
  surge: 'QUANTUM ENERGY SURGE',
  boost: 'COMMUNITY FLEET BOOST',
  legendary: 'LEGENDARY CONTRIBUTION DETECTED',
} as const;

const rnd = (n: number) => {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};

export function SubAlertsOverlay({ params }: { params: OverlayParams }) {
  const { t } = useTranslation();
  const { state, skip, offset } = useAlertFeed(params.token);
  const { w, h } = useViewport();
  const [now, setNow] = useState(0);
  useEffect(() => {
    const id = window.setInterval(
      () => setNow(offset.current === null ? 0 : performance.now() + offset.current),
      200,
    );
    return () => window.clearInterval(id);
  }, [offset]);
  const current =
    state && now > 0
      ? (state.alerts.find(
          (a) => !skip.has(a.id) && a.showAt <= now && now < a.showAt + SUB_ALERT_SHOW_MS,
        ) ?? null)
      : null;
  if (!current || !state) return null;
  const mode = state.mode;
  const scale = Math.min(w / 1920, h / 1080);
  const reduced = params.motion === 'reduced';
  const a = current;
  const who = a.name ?? t('subAlerts.anonymous');
  const line =
    a.kind === 'gift'
      ? t('subAlerts.gift', { name: who, count: a.quantity ?? 1 })
      : a.kind === 'resub'
        ? t('subAlerts.resub', { name: who, count: a.months ?? 0 })
        : t('subAlerts.sub', { name: who });
  const ships = a.kind === 'gift' ? Math.min(20, a.quantity ?? 1) : 1;
  const hueBase = a.level === 'legendary' ? 40 : a.level === 'boost' ? 265 : 190;

  return (
    <div
      className={`qz-root sa-root sa-${a.level}${reduced ? ' qz-reduced' : ''}`}
      key={a.id}
      style={{
        left: (w - 1920 * scale) / 2,
        top: (h - 1080 * scale) / 2,
        transform: `scale(${scale})`,
      }}
    >
      {!reduced && (
        <svg className="sa-fleet" width="1920" height="1080" viewBox="0 0 1920 1080">
          <ShipDefs />
          {Array.from({ length: ships }, (_, i) => (
            <g
              key={i}
              className="sa-ship"
              style={{
                ['--sa-y' as string]: `${330 + rnd(i + 1) * 420}px`,
                ['--sa-d' as string]: `${0.6 + i * 0.12 + rnd(i + 7) * 0.3}s`,
              }}
            >
              <ShipSvg
                ship={SHIP_IDS[i % SHIP_IDS.length]!}
                hue={(hueBase + i * 47) % 360}
                flameClass="qz-flame"
              />
            </g>
          ))}
        </svg>
      )}
      <div className="sa-ring" />
      <div className="sa-card">
        <div className="sa-scan" />
        <div className="sa-head">{HEADLINE[a.level]}</div>
        <div className="sa-line">{line}</div>
        <div className="sa-meta">
          <span className="sa-chip">{t('subAlerts.tier', { tier: a.tier })}</span>
          {a.loyaltyQp > 0 && (
            <span className="sa-qp">+{new Intl.NumberFormat('es-ES').format(a.loyaltyQp)} QP</span>
          )}
        </div>
        {mode === 'demo' && <div className="sa-demo">DEMO</div>}
      </div>
    </div>
  );
}
