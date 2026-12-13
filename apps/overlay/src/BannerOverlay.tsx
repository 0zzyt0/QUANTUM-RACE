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
  // Entrance / exit: keep the last visible state on screen while it animates out.
  const [shown, setShown] = useState<BannerPublicState | null>(null);
  const [anim, setAnim] = useState<'in' | 'out' | null>(null);

  // Countdown only (display). A timer keeps running when the source is not painted.
  useEffect(() => {
    const tick = () => setNow(offset.current === null ? null : Date.now() + offset.current);
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [offset]);

  const visible = !!state?.phase && (state.visible || params.exportMode);
  useEffect(() => {
    if (visible && state) {
      if (!shown) setAnim(params.exportMode ? null : 'in');
      setShown(state);
      return;
    }
    if (!shown) return;
    if (!state) {
      // Disconnected / stale: blank at once (review O1), no exit animation.
      setShown(null);
      setAnim(null);
      return;
    }
    setAnim('out');
    const id = window.setTimeout(() => {
      setShown(null);
      setAnim(null);
    }, 650);
    return () => window.clearTimeout(id);
  }, [visible, state]);

  // PNG export (review S7): say when the card, its images and fonts are really drawn.
  useEffect(() => {
    if (!params.exportMode) return;
    document.body.dataset.bannerReady = '0';
    if (!shown) return;
    let live = true;
    const check = async () => {
      await document.fonts.ready;
      const imgs = [...document.images];
      const loaded = imgs.every((i) => i.complete);
      const broken = imgs.some((i) => i.complete && i.naturalWidth === 0);
      if (!live) return;
      if (broken) document.body.dataset.bannerReady = 'error';
      else if (loaded) document.body.dataset.bannerReady = '1';
      else window.setTimeout(() => void check(), 100);
    };
    void check();
    return () => {
      live = false;
    };
  }, [shown, params.exportMode]);

  if (!shown || !shown.phase) return null;
  const scale = Math.min(w / 1920, h / 1080);
  const src = (path: string | null) =>
    path ? `${path}?token=${encodeURIComponent(params.token)}` : null;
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
        name={shown.name}
        prize={shown.prize}
        description={shown.description}
        value={shown.value}
        instructions={shown.instructions}
        entryCommands={shown.entryCommands}
        phase={shown.phase}
        mode={shown.mode}
        timezone={shown.timezone}
        cutoffAt={shown.cutoffAt}
        drawAt={shown.drawAt}
        participants={shown.participants}
        totalTickets={shown.totalTickets}
        template={shown.template}
        imageSrc={src(shown.imagePath)}
        logoSrc={src(shown.logoPath)}
        now={params.exportMode ? null : now}
        variant={params.variant}
        anim={anim}
      />
    </div>
  );
}
