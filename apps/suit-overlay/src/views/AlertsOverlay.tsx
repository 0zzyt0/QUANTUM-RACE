import { useEffect, useRef, useState } from 'react';
import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import { CueDeduplicator, type AlertEventItem, type AlertsPayload } from '../protocol';
import { playAlertSound, playCustomAlertSound, shouldPlayAlertSound } from '../alertSounds';

const DEMO_ALERT: AlertEventItem = {
  id: 'demo-alert-1',
  kind: 'gift_sub',
  displayName: 'CmdrVega',
  amount: 5,
  qcAwarded: 1200,
};

const LABELS = {
  es: {
    follow: 'NUEVO SEGUIDOR · CARTERA ACTIVADA',
    sub: 'SUSCRIPCIÓN DETECTADA',
    resub: 'RENOVACIÓN DE FLOTA',
    gift_sub: 'IMPULSO DE FLOTA · REGALO DE SUBS',
    bits: 'ENERGÍA BITS RECIBIDA',
    raid: 'SALTO CUÁNTICO · RAID ENTRANTE',
    anonymous: 'Piloto anónimo',
    test: 'ENSAYO',
  },
  en: {
    follow: 'NEW FOLLOWER · WALLET CREATED',
    sub: 'SUBSCRIPTION DETECTED',
    resub: 'FLEET RENEWAL',
    gift_sub: 'FLEET BOOST · GIFTED SUBS',
    bits: 'BITS ENERGY RECEIVED',
    raid: 'QUANTUM JUMP · INCOMING RAID',
    anonymous: 'Anonymous pilot',
    test: 'TEST',
  },
} as const;

/**
 * Multi-style animated OBS alerts (`cyber-deck`, `quantum-surge`, `minimal-hud`).
 * Strictly seeds initial snapshot IDs without replaying history on OBS reconnect.
 */
export function AlertsOverlay({ params }: { params: SuitOverlayParams }) {
  const copy = LABELS[params.lang];
  const dedupRef = useRef(new CueDeduplicator(128));
  const [queue, setQueue] = useState<AlertEventItem[]>(params.demo ? [DEMO_ALERT] : []);
  const [active, setActive] = useState<AlertEventItem | null>(null);

  const { snapshot, events } = useSuitOverlay<AlertsPayload>('alerts', params.token, {
    enabled: !params.demo,
  });

  // Seed initial snapshot IDs so reconnect never replays historical alerts.
  useEffect(() => {
    if (!snapshot?.items) return;
    dedupRef.current.seed(snapshot.items.map((i) => i.id));
  }, [snapshot]);

  // Queue only fresh committed events. Several can arrive in one render, so
  // read every buffered event: the id dedup keeps each alert to one showing
  // (SQP-036; reading only the newest dropped the others).
  useEffect(() => {
    if (events.length === 0) return;
    const items = events.flatMap((env) => env.payload?.items ?? []);
    const fresh = items.filter((item) => dedupRef.current.accept(item.id));
    if (fresh.length > 0) {
      setQueue((prev) => [...prev, ...fresh]);
    }
  }, [events]);

  // Show the next queued alert once the screen is free.
  useEffect(() => {
    if (active || queue.length === 0) return;
    const [next, ...rest] = queue;
    if (!next) return;
    setActive(next);
    setQueue(rest);
  }, [active, queue]);

  // Sound and timer belong to the shown alert alone, so queue changes never
  // cancel its timer (SQP-036). Each kind has its own sound; the demo
  // preview stays silent unless `sound=1` asks for it.
  const { demo, sound, volume, token } = params;
  // The streamer's own file for a kind, when the app has one; read through a
  // ref so a new snapshot never replays the alert on screen.
  const customRef = useRef<AlertsPayload['sounds']>(undefined);
  customRef.current = snapshot?.sounds;
  useEffect(() => {
    if (!active) return;
    if (shouldPlayAlertSound({ demo, sound, volume })) {
      const version = demo ? undefined : customRef.current?.[active.kind];
      if (version) playCustomAlertSound(active.kind, token, version, volume);
      else playAlertSound(active.kind, volume);
    }
    const ms = Math.max(2500, Math.min(12_000, active.durationMs ?? 6500));
    const timer = window.setTimeout(() => setActive(null), ms);
    return () => window.clearTimeout(timer);
  }, [active, demo, sound, volume, token]);

  if (!active) return null;

  const style = snapshot?.style ?? params.style;
  const actor = active.displayName ?? copy.anonymous;

  return (
    <div className={`ov-alert ov-alert-${style}`} role="status" aria-live="polite">
      {active.test && <p className="ov-alert-test">{copy.test}</p>}
      <p className="ov-title ov-alert-tag">{copy[active.kind]}</p>
      <p className="ov-alert-actor">{actor}</p>
      <div className="ov-alert-meta ov-num">
        {typeof active.amount === 'number' && <span>×{active.amount}</span>}
        {typeof active.tier === 'number' && <span>T{active.tier}</span>}
        {typeof active.months === 'number' && <span>{active.months}M</span>}
        {typeof active.qcAwarded === 'number' && active.qcAwarded > 0 && (
          <span className="ov-alert-qc">+{active.qcAwarded} QC</span>
        )}
      </div>
      {active.message && <p className="ov-alert-msg">{active.message}</p>}
    </div>
  );
}
