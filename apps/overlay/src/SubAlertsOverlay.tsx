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
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SubAlert, SubAlertsPublicState } from '@quantum-race/shared';
import type { OverlayParams } from './params';
import { useViewport } from './scale';
import { SHIP_IDS } from '@quantum-race/shared';
import { ShipDefs, ShipSvg } from '@quantum-race/ui';
import './quiz.css';
import './subalerts.css';

const PING_MS = 5_000;
const SILENCE_MS = 12_000;
/** On screen per alert (keep in sync with subalerts.css). */
const SHOW_MS = 7_000;
const GAP_MS = 600;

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
 * Read-only feed that turns snapshots into a play queue: ids already present
 * in the FIRST snapshot of every connection are marked as seen (no replay on
 * OBS refresh or reconnect); later new ids are queued once.
 */
function useAlertQueue(token: string) {
  const [queue, setQueue] = useState<SubAlert[]>([]);
  const [mode, setMode] = useState<SubAlertsPublicState['mode']>(null);
  const seen = useRef(new Set<string>());
  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry = 500;
    let timer: number | undefined;
    let ping: number | undefined;
    let lastHeard = performance.now();
    let stopped = false;
    setQueue([]);
    seen.current = new Set();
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
        if (!isAlertState(msg)) return;
        setMode(msg.mode);
        const incoming = msg.alerts.filter((a) => !seen.current.has(a.id));
        for (const a of msg.alerts) seen.current.add(a.id);
        if (fresh) {
          fresh = false; // already on screen before: never replayed
          return;
        }
        if (incoming.length > 0) setQueue((q) => [...q, ...incoming].slice(-20));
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
  const shift = useCallback(() => setQueue((q) => q.slice(1)), []);
  return { current: queue[0] ?? null, mode, shift };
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
  const { current, mode, shift } = useAlertQueue(params.token);
  const { w, h } = useViewport();
  useEffect(() => {
    if (!current) return;
    const id = window.setTimeout(shift, SHOW_MS + GAP_MS);
    return () => window.clearTimeout(id);
  }, [current, shift]);
  if (!current) return null;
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
