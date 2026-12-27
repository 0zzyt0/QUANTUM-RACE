import { useEffect, useRef, useState } from 'react';
import {
  CueDeduplicator,
  parseOverlayEnvelope,
  type SuitOverlayEnvelope,
  type SuitOverlayView,
} from './protocol';

export interface OverlayLinkState<T> {
  connected: boolean;
  snapshot: T | null;
  events: readonly SuitOverlayEnvelope<T>[];
  lastSeq: number;
  /** Estimated serverNow - Date.now() offset in ms for clock-synced timers. */
  clockOffsetMs: number;
}

/**
 * Read-only WebSocket client for ADR-0023 §8 (`ws://<host>/ws?token=&view=`).
 * Reconnects forever with exponential backoff (500 ms -> 5000 ms) and never
 * replays cues already present in the initial reconnect snapshot.
 */
export function useSuitOverlay<T>(
  view: SuitOverlayView,
  token: string,
  options: {
    demoFallback?: T;
    enabled?: boolean;
    /**
     * Optional fast-path handler for high-frequency WS events (e.g. 10 Hz `race.frame`).
     * Return `true` to mark the envelope handled without triggering React state updates.
     */
    onEvent?: (env: SuitOverlayEnvelope<T>) => boolean | void;
  } = {},
): OverlayLinkState<T> {
  const enabled = options.enabled ?? true;
  const [connected, setConnected] = useState(false);
  const [snapshot, setSnapshot] = useState<T | null>(options.demoFallback ?? null);
  const [events, setEvents] = useState<SuitOverlayEnvelope<T>[]>([]);
  const [lastSeq, setLastSeq] = useState(0);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const dedupRef = useRef(new CueDeduplicator(256));
  const onEventRef = useRef(options.onEvent);
  onEventRef.current = options.onEvent;

  useEffect(() => {
    if (!enabled || !token) return;

    let ws: WebSocket | null = null;
    let retryMs = 500;
    let reconnectTimer: number | undefined;
    let pingTimer: number | undefined;
    let stopped = false;
    let obsSourceVisible: boolean | null = null;
    let obsSourceActive: boolean | null = null;

    const isSourceVisible = (): boolean => {
      const docVisible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
      const obsVisible = obsSourceVisible ?? true;
      const obsActive = obsSourceActive ?? true;
      return docVisible && obsVisible && obsActive;
    };

    const sendPresencePing = () => {
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping', visible: isSourceVisible() }));
      }
    };

    const onVisibilityChange = () => {
      sendPresencePing();
    };
    const onObsVisibleChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<{ visible?: unknown }>).detail;
      if (typeof detail?.visible === 'boolean') {
        obsSourceVisible = detail.visible;
        sendPresencePing();
      }
    };
    const onObsActiveChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<{ active?: unknown }>).detail;
      if (typeof detail?.active === 'boolean') {
        obsSourceActive = detail.active;
        sendPresencePing();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('obsSourceVisibleChanged', onObsVisibleChanged);
      window.addEventListener('obsSourceActiveChanged', onObsActiveChanged);
      window.addEventListener('pageshow', onVisibilityChange);
      window.addEventListener('pagehide', onVisibilityChange);
    }

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}&view=${encodeURIComponent(view)}`;
      ws = new WebSocket(url);

      ws.onopen = () => {
        retryMs = 500;
        setConnected(true);
        sendPresencePing();
        pingTimer = window.setInterval(sendPresencePing, 15_000);
      };

      ws.onmessage = (msg) => {
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(String(msg.data));
        } catch {
          return;
        }
        const env = parseOverlayEnvelope(parsedJson) as SuitOverlayEnvelope<T> | null;
        if (!env) return;

        if (env.type === 'event') {
          if (env.cue && !dedupRef.current.accept(env.cue)) return;
          if (onEventRef.current?.(env) === true) {
            return;
          }
          if (typeof env.serverNow === 'number') {
            setClockOffsetMs(env.serverNow - Date.now());
          }
          setLastSeq(env.seq);
          setEvents((prev) => [...prev.slice(-15), env]);
          return;
        }

        if (typeof env.serverNow === 'number') {
          setClockOffsetMs(env.serverNow - Date.now());
        }
        setLastSeq(env.seq);

        if (env.type === 'snapshot') {
          if (env.cue) dedupRef.current.seed([env.cue]);
          setSnapshot(env.payload);
        }
      };

      ws.onclose = () => {
        setConnected(false);
        window.clearInterval(pingTimer);
        if (stopped) return;
        reconnectTimer = window.setTimeout(connect, retryMs);
        retryMs = Math.min(5000, retryMs * 2);
      };
    };

    connect();
    return () => {
      stopped = true;
      window.clearTimeout(reconnectTimer);
      window.clearInterval(pingTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('obsSourceVisibleChanged', onObsVisibleChanged);
        window.removeEventListener('obsSourceActiveChanged', onObsActiveChanged);
        window.removeEventListener('pageshow', onVisibilityChange);
        window.removeEventListener('pagehide', onVisibilityChange);
      }
      ws?.close();
    };
  }, [enabled, token, view]);

  return { connected, snapshot, events, lastSeq, clockOffsetMs };
}
