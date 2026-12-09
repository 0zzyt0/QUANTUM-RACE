import { useEffect, useRef, useState } from 'react';
import type { LiveEvent, LiveState } from '@quantum-race/race-engine';

export interface SessionMeta {
  kind: 'official' | 'rehearsal' | 'demo';
  drawId: string | null;
  seasonName: string | null;
  prize: string | null;
  replay: boolean;
}

export interface RaceInput {
  participants: Array<{ name: string; displayName: string; weight: number }>;
  winnerName: string;
  seed: number;
  durationMs: number;
}

export interface Clock {
  status: 'ready' | 'playing' | 'paused' | 'ended';
  anchorRealMs: number;
  anchorRaceMs: number;
}

export interface TrustedSnapshot {
  type: 'session';
  scope: 'race';
  sessionId: string | null;
  version: number;
  serverNow: number;
  meta: SessionMeta | null;
  /** QR-056: `ships` = hangar ship per pilot name (cosmetic). */
  input: (RaceInput & { ships?: Record<string, string> }) | null;
  clock: Clock | null;
}

export interface HudSnapshot {
  type: 'session';
  scope: 'hud';
  sessionId: string | null;
  version: number;
  serverNow: number;
  meta: SessionMeta | null;
  status: Clock['status'] | null;
  live: LiveState | null;
}

export interface Released {
  receivedAt: number;
  sessionId: string;
  event: LiveEvent;
}

/**
 * Read-only link to the desktop app. Reconnects forever with back-off, so OBS
 * refreshes, app restarts and sleeping PCs recover on their own; each
 * reconnection receives the CURRENT session, never a new draw.
 */
export function useOverlaySession<S extends 'race' | 'hud'>(scope: S, token: string) {
  type Snap = S extends 'race' ? TrustedSnapshot : HudSnapshot;
  const [snapshot, setSnapshot] = useState<Snap | null>(null);
  const [connected, setConnected] = useState(false);
  const [released, setReleased] = useState<Released[]>([]);
  const offset = useRef(0);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry = 500;
    let timer: number | undefined;
    let ping: number | undefined;
    let stopped = false;

    const open = () => {
      const url = `ws://${location.host}/ws?scope=${scope}&token=${encodeURIComponent(token)}`;
      ws = new WebSocket(url);
      ws.onopen = () => {
        retry = 500;
        setConnected(true);
        ping = window.setInterval(() => ws?.send(JSON.stringify({ type: 'ping' })), 15_000);
      };
      ws.onmessage = (m) => {
        const msg = JSON.parse(String(m.data)) as { type: string; serverNow?: number };
        if (typeof msg.serverNow === 'number') offset.current = msg.serverNow - Date.now();
        if (msg.type === 'session') setSnapshot(msg as unknown as Snap);
        if (msg.type === 'event') {
          const e = msg as unknown as { sessionId: string; event: LiveEvent };
          setReleased((r) => [
            ...r.slice(-9),
            { receivedAt: Date.now(), sessionId: e.sessionId, event: e.event },
          ]);
        }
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
  }, [scope, token]);

  return { snapshot, connected, released, offset };
}
