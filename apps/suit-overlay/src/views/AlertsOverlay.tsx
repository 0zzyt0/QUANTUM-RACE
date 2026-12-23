import { useEffect, useMemo, useRef, useState } from 'react';
import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import { CueDeduplicator, type AlertEventItem, type AlertsPayload } from '../protocol';
import {
  playAlertSound,
  playCustomAlertSound,
  shouldPlayAlertSound,
  unlockAlertAudio,
} from '../alertSounds';
import '../styles-alerts-sc.css';
import { AlertStarCitizenEmblem } from './AlertStarCitizenEmblem';
import {
  ALERT_EXIT_ANIM_MS,
  DEMO_ALERT_SHOWCASE,
  buildAlertQuantumParticles,
  getStarCitizenAlertTheme,
  resolveAlertDurationMs,
} from './alertThemeModels';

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
 * Star Citizen MobiGlas animated OBS alerts (`cyber-deck`, `quantum-surge`, `minimal-hud`).
 * Strictly seeds initial snapshot IDs without replaying history on OBS reconnect,
 * and preserves SQP-036 per-type & custom sound playback.
 */
export function AlertsOverlay({ params }: { params: SuitOverlayParams }) {
  const copy = LABELS[params.lang];
  const dedupRef = useRef(new CueDeduplicator(128));
  const demoIndexRef = useRef(0);
  const [queue, setQueue] = useState<AlertEventItem[]>(() =>
    params.demo ? [DEMO_ALERT_SHOWCASE[0]!] : [],
  );
  const [active, setActive] = useState<AlertEventItem | null>(null);
  const [exiting, setExiting] = useState(false);

  const { snapshot, events } = useSuitOverlay<AlertsPayload>('alerts', params.token, {
    enabled: !params.demo,
  });

  // Proactively unlock Web Audio on mount so OBS browser sources play the very first alert cleanly.
  useEffect(() => {
    if (shouldPlayAlertSound({ demo: params.demo, sound: params.sound, volume: params.volume })) {
      unlockAlertAudio();
    }
  }, [params.demo, params.sound, params.volume]);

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
    setExiting(false);
    setActive(next);
    setQueue(rest);
  }, [active, queue]);

  // In `?demo=1` preview, cycle smoothly through all 6 Star Citizen alert types with a brief pause.
  useEffect(() => {
    if (!params.demo || active || queue.length > 0) return;
    const timer = window.setTimeout(() => {
      demoIndexRef.current = (demoIndexRef.current + 1) % DEMO_ALERT_SHOWCASE.length;
      const template = DEMO_ALERT_SHOWCASE[demoIndexRef.current]!;
      setQueue([{ ...template, id: `${template.id}-${Date.now()}` }]);
    }, 1150);
    return () => window.clearTimeout(timer);
  }, [params.demo, active, queue.length]);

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
    const ms = resolveAlertDurationMs(active.kind, active.durationMs);
    const exitDelay = Math.max(400, ms - ALERT_EXIT_ANIM_MS);
    const exitTimer = window.setTimeout(() => setExiting(true), exitDelay);
    const clearTimer = window.setTimeout(() => {
      setExiting(false);
      setActive(null);
    }, ms);
    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(clearTimer);
    };
  }, [active, demo, sound, volume, token]);

  const particles = useMemo(
    () => (active ? buildAlertQuantumParticles(`${active.id}:${active.kind}`, 20) : []),
    [active],
  );

  if (!active) return null;

  const style = snapshot?.style ?? params.style;
  const theme = getStarCitizenAlertTheme(active.kind);
  const durationMs = resolveAlertDurationMs(active.kind, active.durationMs);
  const actor = active.displayName ?? copy.anonymous;
  const reducedMotion = params.motion === 'reduced';

  return (
    <div
      key={active.id}
      className={`ov-sc-alert-stage is-kind-${active.kind}${exiting ? ' is-exiting' : ''}${reducedMotion ? ' is-reduced-motion' : ''}`}
      data-alert-kind={active.kind}
      data-alert-style={style}
      style={{
        ['--sc-accent' as string]: theme.primaryHex,
        ['--sc-secondary' as string]: theme.secondaryHex,
        ['--sc-glow-rgb' as string]: theme.glowRgb,
        ['--sc-duration-ms' as string]: `${durationMs}ms`,
      }}
    >
      <div className="ov-sc-quantum-flare" aria-hidden />

      <div className="ov-sc-particles" aria-hidden>
        {particles.map((p) => (
          <span
            key={p.id}
            className="ov-sc-particle"
            style={{
              ['--p-angle' as string]: `${p.angleDeg.toFixed(1)}deg`,
              ['--p-dist' as string]: `${p.distancePx}px`,
              width: `${p.lengthPx}px`,
              height: `${p.thicknessPx}px`,
              backgroundColor: p.useSecondary ? theme.secondaryHex : theme.primaryHex,
              boxShadow: `0 0 10px ${p.useSecondary ? theme.secondaryHex : theme.primaryHex}`,
              animationDelay: `${p.delayMs}ms`,
            }}
          />
        ))}
      </div>

      <div className={`ov-sc-alert-frame ov-alert-${style}`} role="status" aria-live="polite">
        <div className="ov-sc-scanlines" aria-hidden />
        <div className="ov-sc-sheen" aria-hidden />
        <span className="ov-sc-bracket is-tl" aria-hidden />
        <span className="ov-sc-bracket is-tr" aria-hidden />
        <span className="ov-sc-bracket is-bl" aria-hidden />
        <span className="ov-sc-bracket is-br" aria-hidden />

        <div className="ov-sc-telemetry-bar ov-num">
          <div className="ov-sc-telemetry-left">
            <span className="ov-sc-signal-bars" aria-hidden>
              <span />
              <span />
              <span />
            </span>
            <span>{theme.telemetryCode}</span>
          </div>
          <div className="ov-sc-telemetry-right">
            {active.test && <span className="ov-alert-test">{copy.test}</span>}
            <span className="ov-sc-sector-chip">{theme.sectorTag}</span>
          </div>
        </div>

        <div className="ov-sc-alert-body">
          <AlertStarCitizenEmblem
            kind={active.kind}
            primaryHex={theme.primaryHex}
            secondaryHex={theme.secondaryHex}
          />

          <div className="ov-sc-alert-copy">
            <p className="ov-title ov-sc-alert-tag">{copy[active.kind]}</p>
            <p className="ov-sc-alert-actor">{actor}</p>
            <div className="ov-sc-alert-meta ov-num">
              {typeof active.amount === 'number' && (
                <span className="ov-sc-meta-pill">×{active.amount}</span>
              )}
              {typeof active.tier === 'number' && (
                <span className="ov-sc-meta-pill">T{active.tier}</span>
              )}
              {typeof active.months === 'number' && (
                <span className="ov-sc-meta-pill">{active.months}M</span>
              )}
              {typeof active.qcAwarded === 'number' && active.qcAwarded > 0 && (
                <span className="ov-sc-meta-pill is-qc">+{active.qcAwarded} QC</span>
              )}
            </div>
            {active.message && <p className="ov-sc-alert-msg">{active.message}</p>}
          </div>
        </div>

        <div className="ov-sc-timer-bar" aria-hidden>
          <span className="ov-sc-timer-fill" />
        </div>
      </div>
    </div>
  );
}
