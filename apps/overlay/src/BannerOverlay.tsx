/**
 * QR-043: «Anuncio del sorteo» OBS browser source.
 *
 * Read-only: shows the sanitized public state of the current giveaway sent by
 * the desktop (own key, own scope). Hidden, disconnected or stale → nothing is
 * painted (transparent). It never votes, draws or changes anything.
 */
import { useEffect, useRef, useState } from 'react';
import type { BannerPublicState } from '@quantum-race/shared';
import { GiveawayBanner } from '@quantum-race/ui';
import type { OverlayParams } from './params';
import { useViewport } from './scale';

const PING_MS = 5_000;
const SILENCE_MS = 12_000;
const STALE_MS = 3_000;

function useBannerFeed(token: string) {
  const [state, setState] = useState<BannerPublicState | null>(null);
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
    setState(null);
    epoch.current = null;
    lastSeq.current = -1;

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
        `ws://${location.host}/ws?scope=banner&token=${encodeURIComponent(token)}`,
      );
      ws = sock;
      // A new connection always takes its first snapshot, whatever its seq.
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
        let msg: Partial<BannerPublicState> & { type?: string; serverNow?: number };
        try {
          msg = JSON.parse(String(m.data));
        } catch {
          return;
        }
        if (typeof msg.serverNow === 'number') offset.current = msg.serverNow - Date.now();
        if (msg.type !== 'banner' || typeof msg.seq !== 'number') return;
        if (!fresh && msg.epoch === epoch.current && msg.seq <= lastSeq.current) return;
        fresh = false;
        epoch.current = msg.epoch ?? null;
        lastSeq.current = msg.seq;
        window.clearTimeout(stale);
        stale = undefined;
        setState(msg as BannerPublicState);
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

export function BannerOverlay({ params }: { params: OverlayParams }) {
  const { state, offset } = useBannerFeed(params.token);
  const { w, h } = useViewport();
  const [now, setNow] = useState<number | null>(null);

  // Countdown only (display). A timer keeps running when the source is not painted.
  useEffect(() => {
    const tick = () => setNow(offset.current === null ? null : Date.now() + offset.current);
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [offset]);

  if (!state || !state.phase) return null;
  if (!state.visible && !params.exportMode) return null;
  const scale = Math.min(w / 1920, h / 1080);
  const imageSrc = state.imagePath
    ? `${state.imagePath}?token=${encodeURIComponent(params.token)}`
    : null;
  return (
    <div
      style={{
        position: 'fixed',
        left: (w - 1920 * scale) / 2,
        top: (h - 1080 * scale) / 2,
        width: 1920,
        height: 1080,
        transform: `scale(${scale})`,
        transformOrigin: 'top left',
      }}
    >
      <GiveawayBanner
        name={state.name}
        prize={state.prize}
        phase={state.phase}
        mode={state.mode}
        timezone={state.timezone}
        cutoffAt={state.cutoffAt}
        drawAt={state.drawAt}
        participants={state.participants}
        totalTickets={state.totalTickets}
        template={state.template}
        imageSrc={imageSrc}
        now={params.exportMode ? null : now}
      />
    </div>
  );
}
