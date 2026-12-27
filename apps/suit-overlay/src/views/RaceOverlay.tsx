import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RACE_CAMERA_MODES,
  RACE_CLOSED_TRACK_IDS,
  RACE_DEFAULT_CLOSED_LAPS,
  RACE_MAX_LAPS,
  RACE_MIN_LAPS,
  RACE_OPEN_TRACK_IDS,
  RACE_TRACK_THEMES,
  RaceFrameBuffer,
  SuitShipPixelArt,
  buildRaceTrackBlueprint,
  createRaceDemoSnapshot,
  describeRaceEvent,
  getRaceDegradationProfile,
  getSuitShip,
  interpolateRaceFrames,
  isClosedRaceTrack,
  isRaceLiveSnapshotCandidate,
  isSupportedRaceProto,
  normalizeRaceCameraMode,
  normalizeRaceMusicTrack,
  pushRaceEventFeedItem,
  takeNewRaceEvents,
  rankRacePilots,
  resolveRaceTrackTheme,
  sampleRace3DDemoPlayback,
  sanitizeRaceLiveSnapshot,
  sanitizeRacePayload,
  sortInterpolatedStandings,
  suitShipFromName,
  tickRaceEventFeed,
  type RaceCameraMode,
  type RaceEventFeedItem,
  type RaceLiveEvent,
  type RaceLiveFrame,
  type RaceLiveSnapshot,
  type RaceMusicTrackId,
  type RaceOverlayPayload,
  type RacePhase,
  type RaceTrackId,
  type SanitizedRaceLiveSnapshot,
  type SanitizedRacePayload,
} from '@quantum-race/suit-renderers';
import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import { QuantumRaceStage } from '../pixi/QuantumRaceStage';
import { CueDeduplicator } from '../protocol';
import '../styles-race-idle.css';
import { resolveRaceOverlayRenderPath } from './raceIdleHelpers';
import { formatRacePodiumPrize, formatRaceTrackBadge } from './viewHelpers';

const STANDBY_BLUEPRINT = buildRaceTrackBlueprint('arccorp', 0, {
  width: 180,
  height: 112,
  padding: 12,
});

// Lazy-load Three.js PBR 3D Race stage so non-Race OBS views stay ultra-lightweight.
const QuantumRace3DStage = lazy(() =>
  import('../three/race/QuantumRace3DStage').then((m) => ({ default: m.QuantumRace3DStage })),
);

const PHASE_LABELS: Record<'es' | 'en', Record<RacePhase, string>> = {
  es: {
    idle: 'EN ESPERA',
    lobby: 'LOBBY ABIERTO · !unirse',
    countdown: 'DESPEGUE INMINENTE',
    running: 'CARRERA EN VIVO · !turbo',
    safety_delay: 'VENTANA DE SEGURIDAD',
    finished: 'PODIO OFICIAL',
    cancelled: 'CARRERA CANCELADA',
  },
  en: {
    idle: 'STANDBY',
    lobby: 'LOBBY OPEN · !unirse',
    countdown: 'LAUNCH COUNTDOWN',
    running: 'LIVE RACE · !turbo',
    safety_delay: 'SAFETY DELAY',
    finished: 'OFFICIAL PODIUM',
    cancelled: 'RACE CANCELLED',
  },
};

const CAMERA_LABELS: Record<'es' | 'en', Record<RaceCameraMode, string>> = {
  es: {
    auto_tv: 'AUTO TV',
    global: 'GLOBAL',
    leader: 'LÍDER',
    pack: 'PELOTÓN',
    tail: 'COLA',
    free: 'LIBRE',
  },
  en: {
    auto_tv: 'AUTO TV',
    global: 'GLOBAL',
    leader: 'LEADER',
    pack: 'PACK',
    tail: 'TAIL',
    free: 'FREE',
  },
};

export interface RaceOverlayProps {
  params: SuitOverlayParams;
  reducedMotion: boolean;
  /** Optional static snapshot injection for deterministic SSR & unit tests (v1 `proto: 1` or legacy 2.5D). */
  testSnapshot?: RaceLiveSnapshot | RaceOverlayPayload | { proto: number };
}

/** Keep at most this many events in memory; the stage reads them by absolute serial. */
const RACE_EVENT_BUFFER = 121;
const RACE_EVENT_FEED_TICK_MS = 200;

interface RaceEventLog {
  events: RaceLiveEvent[];
  /** Events accepted for this race so far, including those dropped from `events`. */
  total: number;
}

const EMPTY_EVENT_LOG: RaceEventLog = { events: [], total: 0 };

const EMPTY_RACE: SanitizedRacePayload = {
  phase: 'idle',
  trackId: 'stanton',
  trackSize: 'medium',
  trackLength: 1000,
  elapsedMs: 0,
  pilots: [],
  podium: [],
};

function isRaceLiveFrame(raw: unknown): raw is RaceLiveFrame {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return typeof obj.tick === 'number' && typeof obj.simMs === 'number' && Array.isArray(obj.p);
}

function isRaceLiveEvent(raw: unknown): raw is RaceLiveEvent {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return typeof obj.kind === 'string' && typeof obj.tick === 'number';
}

function adaptLiveSnapshotToLegacy2D(
  live: SanitizedRaceLiveSnapshot,
  standings: ReturnType<typeof sortInterpolatedStandings>,
): SanitizedRacePayload {
  return {
    phase: live.phase,
    trackId: live.track.system,
    trackSize: live.track.size,
    trackLength: Math.round(live.track.lengthMm / 1000),
    elapsedMs: live.simMs,
    countdownSec:
      live.phase === 'countdown' && live.countdownEndsAt !== null
        ? Math.max(0, Math.ceil((live.countdownEndsAt - Date.now()) / 1000))
        : null,
    prizeKind: live.prizeKind,
    prizeLabel: live.prizeLabel,
    cosmeticSeed: live.cosmeticSeed,
    pilots: standings.map((p, idx) => ({
      id: p.pilotId,
      displayName: p.displayName,
      shipId: suitShipFromName(p.shipId) ?? 'falcon',
      lane: idx,
      progress: p.progress,
      speed: p.speedMS,
      turboActive: p.turboActive,
      turbosLeft: 3,
      finishedRank: p.finishRank,
    })),
    podium: live.phase === 'finished' ? live.podium : [],
  };
}

/**
 * OBS browser-source overlay for Quantum Race (`ADR-0024` / `proto: 1`).
 *
 * - Default (`mode !== '2d'`): Pure-presentation Three.js PBR 3D open-route highway with
 *   24 sculpted ships, 5-light Semáforo, 360° vertical loop (fixed horizon), Space Worms,
 *   5×16-bar Hyper-Chiptune anthems, and 5-step non-oscillating GPU degradation ladder.
 * - Fallback (`?mode=2d`, degradation level 5, WebGL loss, or legacy snapshot): PixiJS 2D stage.
 * - Unknown `proto`: renders a localized "Actualiza la app / Update the app" notice and never paints.
 * - Zero parallel JS physics: all positions, collisions, worm latches & podium come from Rust (`proto: 1`)
 *   or pre-recorded 10 Hz demo fixtures (`?demo=1`).
 */
export function RaceOverlay({ params, reducedMotion, testSnapshot }: RaceOverlayProps) {
  const [demoElapsedMs, setDemoElapsedMs] = useState(0);
  const [demoSystem, setDemoSystem] = useState<RaceTrackId>(params.track ?? 'stanton');
  const [demoVariant, setDemoVariant] = useState(0);
  const [demoLaps, setDemoLaps] = useState<number>(params.laps ?? RACE_DEFAULT_CLOSED_LAPS);
  const [cameraMode, setCameraMode] = useState<RaceCameraMode>('auto_tv');
  const [demoMusicTrack, setDemoMusicTrack] = useState<RaceMusicTrackId>(params.music ?? 'auto');
  const [degradationLevel, setDegradationLevel] = useState<number>(0);
  const [audioMuted, setAudioMuted] = useState(false);
  const [musicMuted, setMusicMuted] = useState(false);
  const [audioUnlockNonce, setAudioUnlockNonce] = useState(0);
  const [nebulaVeil, setNebulaVeil] = useState<{ active: boolean; color: string }>({
    active: false,
    color: '#38bdf8',
  });

  // Live WS frame & event accumulators for `proto: 1`
  const frameBufferRef = useRef<RaceFrameBuffer>(new RaceFrameBuffer());
  const lastHudSyncMsRef = useRef<number>(0);
  const lastDemoRaceKeyRef = useRef<string>('');
  const [wsPrevFrame, setWsPrevFrame] = useState<RaceLiveFrame | null>(null);
  const [wsNextFrame, setWsNextFrame] = useState<RaceLiveFrame | null>(null);
  const [wsFrameAtMs, setWsFrameAtMs] = useState<number>(() =>
    typeof performance !== 'undefined' ? performance.now() : 0,
  );
  const wsNextFrameRef = useRef<RaceLiveFrame | null>(null);
  const [wsEventLog, setWsEventLog] = useState<RaceEventLog>(EMPTY_EVENT_LOG);
  const [eventFeed, setEventFeed] = useState<readonly RaceEventFeedItem[]>([]);
  const feedProcessedTotalRef = useRef(0);
  const [wsFinishRanks, setWsFinishRanks] = useState<Map<number, number>>(() => new Map());
  const eventDedupRef = useRef(new CueDeduplicator(512));
  const lastProcessedSeqRef = useRef<number>(0);
  const lastRaceIdRef = useRef<string>('');

  const want3D = params.mode !== '2d';
  const degradation = useMemo(
    () => getRaceDegradationProfile(degradationLevel),
    [degradationLevel],
  );

  // Offline demo clock (10 Hz to match authoritative Rust 10 Hz cadence)
  useEffect(() => {
    if (!params.demo || testSnapshot !== undefined) return;
    const startedAt = Date.now();
    const id = window.setInterval(() => {
      setDemoElapsedMs(Date.now() - startedAt);
    }, 100);
    return () => window.clearInterval(id);
  }, [params.demo, testSnapshot, demoSystem, demoVariant, demoLaps]);

  const demo3D = useMemo(
    () =>
      params.demo && want3D && testSnapshot === undefined
        ? sampleRace3DDemoPlayback(
            demoElapsedMs,
            demoSystem,
            demoVariant,
            cameraMode,
            demoLaps,
            demoMusicTrack,
          )
        : null,
    [
      params.demo,
      want3D,
      testSnapshot,
      demoElapsedMs,
      demoSystem,
      demoVariant,
      cameraMode,
      demoLaps,
      demoMusicTrack,
    ],
  );

  const demoLegacy2D = useMemo(
    () =>
      params.demo && !want3D && testSnapshot === undefined
        ? createRaceDemoSnapshot(demoElapsedMs)
        : undefined,
    [params.demo, want3D, testSnapshot, demoElapsedMs],
  );

  const handleWsFastEvent = useCallback((env: { topic: string; seq: number; payload: unknown }) => {
    if (env.topic !== 'race.frame' || !isRaceLiveFrame(env.payload)) {
      return false;
    }
    if (env.seq <= lastProcessedSeqRef.current) return true;
    lastProcessedSeqRef.current = env.seq;

    const frame = env.payload;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    frameBufferRef.current.push(frame, now);

    // Throttle React HUD standings updates to ~4 Hz while 3D reads the ring buffer at 60+ FPS!
    if (!wsNextFrameRef.current || now - lastHudSyncMsRef.current >= 250) {
      lastHudSyncMsRef.current = now;
      const prev = wsNextFrameRef.current ?? frame;
      wsNextFrameRef.current = frame;
      setWsPrevFrame(prev);
      setWsNextFrame(frame);
      setWsFrameAtMs(now);
    }
    return true;
  }, []);

  const {
    connected: wsConnected,
    snapshot: wsSnapshot,
    events: wsEnvelopes,
  } = useSuitOverlay<unknown>('race', params.token, {
    enabled: !params.demo && testSnapshot === undefined,
    onEvent: handleWsFastEvent,
  });

  const rawIncoming =
    testSnapshot !== undefined ? testSnapshot : params.demo ? demo3D?.snapshot : wsSnapshot;
  const unsupportedProto =
    isRaceLiveSnapshotCandidate(rawIncoming) && !isSupportedRaceProto(rawIncoming);

  const liveSnapshot = useMemo(
    () => (isSupportedRaceProto(rawIncoming) ? sanitizeRaceLiveSnapshot(rawIncoming) : null),
    [rawIncoming],
  );

  // Feed demo 10 Hz frames into the shared ring buffer so `?demo=1` is just as smooth as live WS
  useEffect(() => {
    if (!params.demo || !demo3D) return;
    const demoKey = `${demoSystem}:${demoVariant}:${demoLaps}`;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (lastDemoRaceKeyRef.current !== demoKey) {
      lastDemoRaceKeyRef.current = demoKey;
      frameBufferRef.current.reset();
    }
    if (demo3D.prevFrame) frameBufferRef.current.push(demo3D.prevFrame, now);
    if (demo3D.nextFrame) frameBufferRef.current.push(demo3D.nextFrame, now);
  }, [params.demo, demo3D, demoSystem, demoVariant, demoLaps]);

  // Reset per-race accumulators when a new `raceId` starts on WS, and sync authoritative podium ranks on finish
  useEffect(() => {
    if (!liveSnapshot || params.demo) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (liveSnapshot.raceId !== lastRaceIdRef.current) {
      lastRaceIdRef.current = liveSnapshot.raceId;
      eventDedupRef.current.clear();
      setWsEventLog(EMPTY_EVENT_LOG);
      const initFinish = new Map<number, number>();
      if (liveSnapshot.phase === 'finished') {
        for (const p of liveSnapshot.podium) {
          const slot = p.slot ?? liveSnapshot.grid.find((g) => g.pilotId === p.pilotId)?.slot;
          if (slot !== undefined) initFinish.set(slot, p.rank);
        }
      }
      setWsFinishRanks(initFinish);
      frameBufferRef.current.reset();
      if (liveSnapshot.lastFrame) {
        frameBufferRef.current.push(liveSnapshot.lastFrame, now);
      }
      wsNextFrameRef.current = liveSnapshot.lastFrame;
      lastHudSyncMsRef.current = 0;
      setWsPrevFrame(liveSnapshot.lastFrame);
      setWsNextFrame(liveSnapshot.lastFrame);
      setWsFrameAtMs(now);
      setCameraMode(liveSnapshot.cameraMode);
      return;
    }
    if (liveSnapshot.phase === 'finished' && liveSnapshot.podium.length > 0) {
      setWsFinishRanks((prev) => {
        let changed = false;
        const next = new Map(prev);
        for (const p of liveSnapshot.podium) {
          const slot = p.slot ?? liveSnapshot.grid.find((g) => g.pilotId === p.pilotId)?.slot;
          if (slot !== undefined && next.get(slot) !== p.rank) {
            next.set(slot, p.rank);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
    if (liveSnapshot.lastFrame && !wsNextFrame) {
      frameBufferRef.current.push(liveSnapshot.lastFrame, now);
      wsNextFrameRef.current = liveSnapshot.lastFrame;
      setWsPrevFrame(liveSnapshot.lastFrame);
      setWsNextFrame(liveSnapshot.lastFrame);
      setWsFrameAtMs(now);
    }
  }, [liveSnapshot, params.demo, wsNextFrame]);

  // Process incoming WS envelopes (`race.frame`, `race.event`, `race.camera`)
  useEffect(() => {
    if (params.demo || testSnapshot !== undefined || wsEnvelopes.length === 0) return;
    for (const env of wsEnvelopes) {
      if (env.seq <= lastProcessedSeqRef.current) continue;
      lastProcessedSeqRef.current = env.seq;

      if (env.topic === 'race.camera' && env.payload && typeof env.payload === 'object') {
        const mode = (env.payload as { mode?: unknown }).mode;
        setCameraMode(normalizeRaceCameraMode(mode));
      } else if (env.topic === 'race.frame' && isRaceLiveFrame(env.payload)) {
        const frame = env.payload;
        setWsNextFrame((prevNext) => {
          setWsPrevFrame(prevNext ?? frame);
          return frame;
        });
        setWsFrameAtMs(performance.now());
      } else if (env.topic === 'race.event' && isRaceLiveEvent(env.payload)) {
        const ev = env.payload;
        // A re-emission carries a new `seq` but the same cue, on the envelope or the payload.
        const cueKey = env.cue ?? ev.cue ?? `${ev.kind}:${ev.tick}:${env.seq}`;
        if (!eventDedupRef.current.accept(cueKey)) continue;
        setWsEventLog((prev) => ({
          events: [...prev.events.slice(-(RACE_EVENT_BUFFER - 1)), ev],
          total: prev.total + 1,
        }));
        if (ev.kind === 'finish') {
          setWsFinishRanks((prev) => {
            const next = new Map(prev);
            if (!next.has(ev.slot)) next.set(ev.slot, ev.rank);
            return next;
          });
        }
      }
    }
  }, [wsEnvelopes, params.demo, testSnapshot]);

  const handleDegrade = useCallback(() => {
    setDegradationLevel((lvl) => Math.min(5, lvl + 1));
  }, []);

  const handleFallback2D = useCallback(() => {
    setDegradationLevel(5);
  }, []);

  const handleNebulaVeilChange = useCallback((inNebula: boolean, mistColor: string) => {
    setNebulaVeil((prev) =>
      prev.active === inNebula && prev.color === mistColor
        ? prev
        : { active: inNebula, color: mistColor },
    );
  }, []);

  const lang = params.lang;

  // All hooks MUST run unconditionally before any conditional return (React Rules of Hooks).
  const activePrevFrame =
    params.demo && demo3D ? demo3D.prevFrame : (wsPrevFrame ?? liveSnapshot?.lastFrame ?? null);
  const activeNextFrame =
    params.demo && demo3D ? demo3D.nextFrame : (wsNextFrame ?? liveSnapshot?.lastFrame ?? null);
  const activeEvents = params.demo && demo3D ? demo3D.events : wsEventLog.events;
  const activeEventsTotal = params.demo && demo3D ? demo3D.events.length : wsEventLog.total;
  const feedGrid = liveSnapshot?.grid;

  // On-screen event texts: ≥ 4 s each, at most 4 stacked in arrival order (owner rule, #81).
  useEffect(() => {
    const { fresh, processed, reset } = takeNewRaceEvents(
      activeEvents,
      activeEventsTotal,
      feedProcessedTotalRef.current,
    );
    feedProcessedTotalRef.current = processed;
    // New race or demo loop: clear the texts of the previous one.
    if (reset) setEventFeed([]);
    if (fresh.length === 0) return;
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    const firstSerial = processed - fresh.length;
    const added: { id: string; text: string; tone: RaceEventFeedItem['tone'] }[] = [];
    fresh.forEach((ev, i) => {
      const described = describeRaceEvent(ev, feedGrid ?? [], params.lang);
      if (described) added.push({ id: ev.cue ?? `${firstSerial + i}:${ev.kind}`, ...described });
    });
    if (added.length === 0) return;
    setEventFeed((prev) =>
      added.reduce<readonly RaceEventFeedItem[]>(
        (feed, item) => pushRaceEventFeedItem(feed, item, now),
        prev,
      ),
    );
  }, [activeEvents, activeEventsTotal, feedGrid, params.lang]);

  useEffect(() => {
    if (eventFeed.length === 0) return;
    const id = window.setInterval(() => {
      setEventFeed((prev) => tickRaceEventFeed(prev, performance.now()));
    }, RACE_EVENT_FEED_TICK_MS);
    return () => window.clearInterval(id);
  }, [eventFeed.length]);

  const activeFinishRanks = useMemo(() => {
    if (params.demo && demo3D) {
      const m = new Map<number, number>();
      for (const ev of demo3D.events) {
        if (ev.kind === 'finish' && !m.has(ev.slot)) m.set(ev.slot, ev.rank);
      }
      return m;
    }
    return wsFinishRanks;
  }, [params.demo, demo3D, wsFinishRanks]);

  const hudPilots = useMemo(() => {
    if (!liveSnapshot) return [];
    const latestSimMs = activeNextFrame?.simMs ?? liveSnapshot.simMs;
    return sortInterpolatedStandings(
      interpolateRaceFrames(
        liveSnapshot.grid,
        liveSnapshot.track.lengthMm,
        activePrevFrame,
        activeNextFrame,
        latestSimMs,
        activeFinishRanks,
        liveSnapshot.track,
      ),
    );
  }, [liveSnapshot, activePrevFrame, activeNextFrame, activeFinishRanks]);

  const activeLegacy = useMemo(() => {
    if (testSnapshot && !isRaceLiveSnapshotCandidate(testSnapshot)) {
      return sanitizeRacePayload(testSnapshot);
    }
    if (params.demo && demoLegacy2D) return demoLegacy2D;
    if (wsSnapshot && !isRaceLiveSnapshotCandidate(wsSnapshot)) {
      return sanitizeRacePayload(wsSnapshot as RaceOverlayPayload);
    }
    return EMPTY_RACE;
  }, [testSnapshot, params.demo, demoLegacy2D, wsSnapshot]);

  const rankedLegacy = useMemo(() => rankRacePilots(activeLegacy.pilots), [activeLegacy.pilots]);

  const hasLegacyNonIdleSnapshot =
    (testSnapshot !== undefined &&
      !isRaceLiveSnapshotCandidate(testSnapshot) &&
      activeLegacy.phase !== 'idle') ||
    (wsSnapshot !== null &&
      wsSnapshot !== undefined &&
      !isRaceLiveSnapshotCandidate(wsSnapshot) &&
      activeLegacy.phase !== 'idle');

  const renderPath = resolveRaceOverlayRenderPath({
    unsupportedProto,
    hasLiveSnapshot: Boolean(liveSnapshot),
    want3D,
    degradationFallback2d: degradation.fallback2d,
    isDemo: params.demo,
    hasLegacyNonIdleSnapshot,
  });

  // Unknown `proto` version -> render clean update banner and NEVER paint corrupt WebGL/2D state (ADR-0024 §4)
  if (renderPath === 'unsupported') {
    return (
      <section
        className="ov-stage ov-race ov-race-proto-err"
        data-race-proto="unsupported"
        aria-label="Quantum Race"
      >
        <div className="ov-race-proto-card" role="alert">
          <span className="ov-title">QUANTUM RACE</span>
          <p className="ov-race-proto-msg">
            {lang === 'en'
              ? 'Update the app — unsupported live race protocol version.'
              : 'Actualiza la app — versión de protocolo de carrera no compatible.'}
          </p>
        </div>
      </section>
    );
  }

  // `proto: 1` Live / Recorded-Demo 3D Path
  if (renderPath === '3d_live' && liveSnapshot) {
    const use2DFallback = !want3D || degradation.fallback2d;
    const trackTheme = resolveRaceTrackTheme(liveSnapshot.track.system);
    const isClosed = liveSnapshot.track.closed;
    const totalLaps = liveSnapshot.track.laps;
    const leaderLap = hudPilots[0]?.currentLap ?? 1;
    const leaderProgressPct = Math.round((hudPilots[0]?.progress ?? 0) * 100);
    const visibleBoard = hudPilots.slice(0, Math.min(8, degradation.labelLimit));
    const cdRemainingSec =
      liveSnapshot.phase === 'countdown' && liveSnapshot.countdownEndsAt !== null
        ? Math.max(0, Math.ceil((liveSnapshot.countdownEndsAt - Date.now()) / 1000))
        : 0;
    const legacyAdapted = use2DFallback
      ? adaptLiveSnapshotToLegacy2D(liveSnapshot, hudPilots)
      : null;

    return (
      <section
        className={`ov-stage ov-race ov-race-3d${params.layout === 'portrait' ? ' is-portrait' : ''}`}
        data-track={trackTheme.id}
        data-race-mode={use2DFallback ? '2d' : '3d'}
        data-race-proto="1"
        data-degradation={degradation.level}
        aria-label="Quantum Race 3D"
      >
        {use2DFallback && legacyAdapted ? (
          <QuantumRaceStage
            payload={legacyAdapted}
            transparent={params.transparent}
            quality={params.quality}
            targetFps={params.fps}
            scale={params.scale}
            reducedMotion={reducedMotion}
          />
        ) : (
          <Suspense fallback={null}>
            <QuantumRace3DStage
              snapshot={liveSnapshot}
              frameBuffer={frameBufferRef.current}
              prevFrame={activePrevFrame}
              nextFrame={activeNextFrame}
              frameReceivedAtMs={
                params.demo
                  ? typeof performance !== 'undefined'
                    ? performance.now()
                    : 0
                  : wsFrameAtMs
              }
              events={activeEvents}
              eventsTotal={activeEventsTotal}
              finishRankBySlot={activeFinishRanks}
              cameraMode={cameraMode}
              musicTrack={params.demo ? demoMusicTrack : liveSnapshot.musicTrack}
              transparent={params.transparent}
              targetFps={params.fps}
              reducedMotion={reducedMotion}
              degradation={degradation}
              audioMuted={audioMuted}
              musicMuted={musicMuted}
              audioUnlockNonce={audioUnlockNonce}
              onNebulaVeilChange={handleNebulaVeilChange}
              onDegrade={handleDegrade}
              onFallback2D={handleFallback2D}
            />
          </Suspense>
        )}

        {nebulaVeil.active && !use2DFallback && (
          <div
            className="ov-race3d-nebula-veil"
            style={{ ['--ov-nebula-color' as string]: nebulaVeil.color }}
            aria-hidden
          />
        )}

        <div className="ov-stage-hud ov-race-hud">
          <header className="ov-stage-bar">
            <div className="ov-race-brand">
              <span className="ov-title">QUANTUM RACE {use2DFallback ? '2D' : '3D'}</span>
              <span
                className="ov-meta-chip ov-num"
                style={{ borderColor: trackTheme.accentCss, color: trackTheme.accentCss }}
              >
                {trackTheme.sectorCode} · {trackTheme.name[lang]} · V
                {liveSnapshot.track.variant + 1}
              </span>
              {isClosed && (
                <span className="ov-meta-chip ov-num ov-race3d-lap-chip">
                  {lang === 'en'
                    ? `LAP ${leaderLap}/${totalLaps}`
                    : `VUELTA ${leaderLap}/${totalLaps}`}
                </span>
              )}
              {params.demo && <span className="ov-chip-demo">DEMO</span>}
              {degradation.level > 0 && (
                <span className="ov-meta-chip ov-num">LOD-{degradation.level}</span>
              )}
            </div>
            <span className="ov-stage-phase ov-num">{PHASE_LABELS[lang][liveSnapshot.phase]}</span>
            <div className="ov-race-meta ov-num">
              <span className="ov-stage-count">
                {liveSnapshot.grid.length} {lang === 'en' ? 'PILOTS' : 'PILOTOS'}
              </span>
              {liveSnapshot.prizeLabel && (
                <strong className="ov-race-prize">{liveSnapshot.prizeLabel}</strong>
              )}
            </div>
          </header>

          <div className="ov-race-middle">
            {visibleBoard.length > 0 && liveSnapshot.phase !== 'finished' && (
              <aside
                className="ov-race-board"
                aria-label={lang === 'en' ? 'Live standings' : 'Clasificación en vivo'}
              >
                <p className="ov-title ov-race-board-title">
                  {lang === 'en' ? 'LIVE ORDER' : 'ORDEN EN VIVO'}
                </p>
                <ol className="ov-race-board-list">
                  {visibleBoard.map((pilot, idx) => {
                    const ship = getSuitShip(suitShipFromName(pilot.shipId) ?? 'falcon');
                    return (
                      <li
                        key={pilot.pilotId}
                        className={`ov-race-row${pilot.turboActive ? ' is-turbo' : ''}${pilot.wormLatched ? ' is-worm' : ''}`}
                      >
                        <span className="ov-num ov-race-pos">P{pilot.finishRank ?? idx + 1}</span>
                        <span
                          className="ov-race-swatch"
                          style={{ backgroundColor: ship.palette.accent }}
                          aria-hidden
                        />
                        <span className="ov-race-name">{pilot.displayName}</span>
                        <span className="ov-race3d-badges" aria-hidden>
                          {isClosed && (
                            <span className="ov-race3d-badge is-lap">
                              {lang === 'en' ? `L${pilot.currentLap}` : `V${pilot.currentLap}`}
                            </span>
                          )}
                          {pilot.shielded && <span className="ov-race3d-badge is-shield">SHD</span>}
                          {pilot.wormLatched && (
                            <span className="ov-race3d-badge is-worm">WORM</span>
                          )}
                          {pilot.inNebula && <span className="ov-race3d-badge is-nebula">NEB</span>}
                        </span>
                        <span className="ov-num ov-race-pct">
                          {Math.round(pilot.progress * 100)}%
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </aside>
            )}

            {eventFeed.length > 0 && (
              <ol
                className="ov-race-feed"
                aria-live="polite"
                aria-label={lang === 'en' ? 'Race events' : 'Eventos de carrera'}
              >
                {eventFeed.map((item) => (
                  <li
                    key={item.id}
                    className={`ov-race-feed-item is-${item.tone}${item.leavingAtMs !== null ? ' is-leaving' : ''}`}
                  >
                    {item.text}
                  </li>
                ))}
              </ol>
            )}

            {liveSnapshot.phase === 'cancelled' && (
              <div className="ov-race-cancelled" role="status" aria-live="assertive">
                <p className="ov-title">
                  {lang === 'en'
                    ? 'Race cancelled · entries refunded'
                    : 'Carrera cancelada · entradas devueltas'}
                </p>
              </div>
            )}

            {liveSnapshot.phase === 'countdown' && cdRemainingSec > 0 && (
              <div
                className="ov-race-countdown ov-race3d-semaforo"
                role="status"
                aria-live="assertive"
              >
                <span className="ov-title ov-race-countdown-label">
                  {lang === 'en' ? 'LAUNCH SEQUENCE' : 'SECUENCIA DE DESPEGUE'}
                </span>
                <div className="ov-semaforo-lights" aria-hidden>
                  {[0, 1, 2, 3, 4].map((idx) => (
                    <span
                      key={idx}
                      className={`ov-semaforo-lamp${cdRemainingSec <= 5 && idx < 6 - cdRemainingSec ? ' is-red' : ''}`}
                    />
                  ))}
                </div>
                <span className="ov-num ov-race-countdown-num">{cdRemainingSec}</span>
              </div>
            )}

            {liveSnapshot.phase === 'finished' && liveSnapshot.podium.length > 0 && (
              <div className="ov-race-podium" role="status" aria-live="polite">
                <p className="ov-title ov-race-podium-title">
                  {lang === 'en' ? 'QUANTUM RACE PODIUM' : 'PODIO QUANTUM RACE'}
                </p>
                <div className="ov-race-podium-grid">
                  {liveSnapshot.podium.map((entry) => {
                    const ship = getSuitShip(entry.shipId);
                    const prizeText = formatRacePodiumPrize(entry, liveSnapshot.prizeKind, lang);
                    return (
                      <div key={entry.pilotId} className={`ov-podium-slot is-rank-${entry.rank}`}>
                        <span className="ov-num ov-podium-rank">#{entry.rank}</span>
                        <div className="ov-podium-ship">
                          <SuitShipPixelArt
                            shipId={entry.shipId}
                            pixelScale={4}
                            turbo={entry.rank === 1}
                          />
                        </div>
                        <p className="ov-podium-pilot">{entry.displayName}</p>
                        <p className="ov-subtle">{ship.name[lang]}</p>
                        {prizeText && (
                          <strong className="ov-num ov-podium-prize">{prizeText}</strong>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <footer className="ov-stage-foot ov-race-foot">
            <div className="ov-race-progress-wrap">
              <span className="ov-num ov-subtle">
                {lang === 'en' ? 'TRACK PROGRESS' : 'PROGRESO DE PISTA'}
              </span>
              <div className="ov-race-progress-bar" aria-hidden>
                <span
                  className="ov-race-progress-fill"
                  style={{ width: `${leaderProgressPct}%` }}
                />
              </div>
              <span className="ov-num">{leaderProgressPct}%</span>
            </div>

            {!params.transparent && (
              <div className="ov-race3d-controls">
                <div className="ov-race3d-cam-group" role="group" aria-label="Camera mode">
                  {RACE_CAMERA_MODES.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`ov-race3d-btn${cameraMode === m ? ' is-active' : ''}`}
                      onClick={() => {
                        setCameraMode(m);
                        setAudioUnlockNonce((n) => n + 1);
                      }}
                    >
                      {CAMERA_LABELS[lang][m]}
                    </button>
                  ))}
                </div>

                {params.demo && (
                  <div className="ov-race3d-cam-group" role="group" aria-label="Demo circuit">
                    <select
                      className="ov-race3d-select"
                      aria-label={lang === 'en' ? 'Circuit' : 'Circuito'}
                      value={demoSystem}
                      onChange={(e) => {
                        setDemoSystem(e.target.value as RaceTrackId);
                        setDemoElapsedMs(0);
                        setAudioUnlockNonce((n) => n + 1);
                      }}
                    >
                      <optgroup label={lang === 'en' ? 'Open Routes' : 'Abiertos (Inicio → Meta)'}>
                        {RACE_OPEN_TRACK_IDS.map((id) => (
                          <option key={id} value={id}>
                            {RACE_TRACK_THEMES[id].sectorCode} · {RACE_TRACK_THEMES[id].name[lang]}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup
                        label={lang === 'en' ? 'Closed Circuits (Laps)' : 'Cerrados (Vueltas)'}
                      >
                        {RACE_CLOSED_TRACK_IDS.map((id) => (
                          <option key={id} value={id}>
                            {RACE_TRACK_THEMES[id].sectorCode} · {RACE_TRACK_THEMES[id].name[lang]}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                    <button
                      type="button"
                      className="ov-race3d-btn"
                      onClick={() => {
                        setDemoVariant((v) => (v + 1) % 5);
                        setDemoElapsedMs(0);
                      }}
                    >
                      V{demoVariant + 1}
                    </button>
                    {isClosedRaceTrack(demoSystem) && (
                      <>
                        <button
                          type="button"
                          className="ov-race3d-btn"
                          aria-label={lang === 'en' ? 'Fewer laps' : 'Menos vueltas'}
                          onClick={() => {
                            setDemoLaps((l) => Math.max(RACE_MIN_LAPS, l - 1));
                            setDemoElapsedMs(0);
                          }}
                        >
                          -
                        </button>
                        <span className="ov-race3d-btn is-active" aria-live="polite">
                          {demoLaps}
                          {lang === 'en' ? 'L' : 'V'}
                        </span>
                        <button
                          type="button"
                          className="ov-race3d-btn"
                          aria-label={lang === 'en' ? 'More laps' : 'Más vueltas'}
                          onClick={() => {
                            setDemoLaps((l) => Math.min(RACE_MAX_LAPS, l + 1));
                            setDemoElapsedMs(0);
                          }}
                        >
                          +
                        </button>
                      </>
                    )}

                    <select
                      className="ov-race3d-select"
                      aria-label={lang === 'en' ? 'Demo race music' : 'Música demo de carrera'}
                      value={demoMusicTrack}
                      onChange={(e) => {
                        setDemoMusicTrack(normalizeRaceMusicTrack(e.target.value));
                        setAudioUnlockNonce((n) => n + 1);
                      }}
                    >
                      <option value="auto">
                        {lang === 'en' ? '♪ Music: Auto (Track)' : '♪ Música: Auto (Circuito)'}
                      </option>
                      <optgroup label={lang === 'en' ? 'Open Anthems' : 'Himnos Abiertos'}>
                        {RACE_OPEN_TRACK_IDS.map((id) => (
                          <option key={id} value={id}>
                            ♪ {RACE_TRACK_THEMES[id].name[lang]}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label={lang === 'en' ? 'Closed Anthems' : 'Himnos Cerrados'}>
                        {RACE_CLOSED_TRACK_IDS.map((id) => (
                          <option key={id} value={id}>
                            ♪ {RACE_TRACK_THEMES[id].name[lang]}
                          </option>
                        ))}
                      </optgroup>
                      <option value="off">
                        {lang === 'en' ? '♪ Music: Off' : '♪ Música: Silencio'}
                      </option>
                    </select>
                  </div>
                )}

                <button
                  type="button"
                  className={`ov-race3d-btn${!audioMuted ? ' is-active' : ''}`}
                  onClick={() => {
                    setAudioUnlockNonce((n) => n + 1);
                    setAudioMuted((m) => !m);
                  }}
                >
                  {audioMuted ? 'SFX OFF' : 'SFX ON'}
                </button>
                <button
                  type="button"
                  className={`ov-race3d-btn${!musicMuted ? ' is-active' : ''}`}
                  onClick={() => {
                    setAudioUnlockNonce((n) => n + 1);
                    setMusicMuted((m) => !m);
                  }}
                >
                  {musicMuted ? 'BGM OFF' : 'BGM ON'}
                </button>
              </div>
            )}
          </footer>
        </div>
      </section>
    );
  }

  // SQP-046: Live idle without an active race renders the modern Quantum Race 3D Standby view
  // instead of falling back to the legacy flat 2.5D stage (zero wasted WebGL frames while idle).
  if (renderPath === '3d_standby') {
    const standbyTheme = resolveRaceTrackTheme('arccorp');
    const wsState = wsConnected ? 'connected' : 'connecting';
    return (
      <section
        className={`ov-stage ov-race ov-race-3d ov-race3d-standby${params.transparent ? ' is-transparent' : ''}${params.layout === 'portrait' ? ' is-portrait' : ''}${reducedMotion ? ' is-reduced-motion' : ''}`}
        data-track={standbyTheme.id}
        data-race-mode="3d"
        data-race-state="standby"
        data-ws-state={wsState}
        aria-label="Quantum Race 3D"
      >
        <header className="ov-stage-bar">
          <div className="ov-race-brand">
            <span className="ov-title">QUANTUM RACE 3D</span>
            <span
              className="ov-meta-chip ov-num"
              style={{ borderColor: standbyTheme.accentCss, color: standbyTheme.accentCss }}
            >
              {lang === 'en' ? 'PBR · 50 CIRCUITS' : 'PBR · 50 CIRCUITOS'}
            </span>
          </div>
          <span className="ov-stage-phase ov-num">{PHASE_LABELS[lang].idle}</span>
        </header>

        <div className="ov-race3d-standby-center">
          <div className="ov-race3d-standby-card" role="status" aria-live="polite">
            <div className="ov-race3d-standby-blueprint" aria-hidden>
              <svg
                viewBox={`0 0 ${STANDBY_BLUEPRINT.width} ${STANDBY_BLUEPRINT.height}`}
                className="ov-race3d-standby-svg"
              >
                <path
                  d={STANDBY_BLUEPRINT.pathD}
                  fill="none"
                  stroke={standbyTheme.accentCss}
                  strokeOpacity="0.28"
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={STANDBY_BLUEPRINT.pathD}
                  fill="none"
                  stroke={standbyTheme.accentCss}
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle
                  cx={STANDBY_BLUEPRINT.startPoint.x}
                  cy={STANDBY_BLUEPRINT.startPoint.y}
                  r="4.5"
                  fill="#10b981"
                />
                {!STANDBY_BLUEPRINT.closed && (
                  <circle
                    cx={STANDBY_BLUEPRINT.finishPoint.x}
                    cy={STANDBY_BLUEPRINT.finishPoint.y}
                    r="4.5"
                    fill="#f59e0b"
                  />
                )}
              </svg>
              <span className="ov-race3d-standby-tag ov-num">
                {lang === 'en' ? '3D ENGINE READY' : 'MOTOR 3D LISTO'}
              </span>
            </div>

            <div className="ov-race3d-standby-copy">
              <span
                className={`ov-race3d-standby-eyebrow ov-num${wsConnected ? '' : ' is-reconnecting'}`}
              >
                <span className="ov-race3d-standby-pulse" aria-hidden />
                {wsConnected
                  ? lang === 'en'
                    ? '3D PBR OVERLAY CONNECTED'
                    : 'OVERLAY 3D PBR CONECTADO'
                  : lang === 'en'
                    ? 'CONNECTING TO SUIT…'
                    : 'CONECTANDO CON SUIT…'}
              </span>
              <h1 className="ov-title ov-race3d-standby-title">QUANTUM RACE 3D</h1>
              <p className="ov-race3d-standby-desc">
                {lang === 'en'
                  ? 'Waiting for the streamer to open a race from SUIT Desktop. 50 open & closed circuits with 3D PBR ships ready.'
                  : 'Esperando a que el streamer abra una carrera desde SUIT Desktop. 50 circuitos abiertos y cerrados con naves 3D PBR listos.'}
              </p>
              <div className="ov-race3d-standby-cmds ov-num">
                <span className="ov-race3d-standby-cmd">
                  <strong>!unirse</strong> {lang === 'en' ? 'Join lobby' : 'Unirse al lobby'}
                </span>
                <span className="ov-race3d-standby-cmd">
                  <strong>!turbo</strong> {lang === 'en' ? 'Boost (×3)' : 'Impulso (×3)'}
                </span>
                <span className="ov-race3d-standby-cmd">
                  <strong>!nave</strong> {lang === 'en' ? 'Pick ship' : 'Elegir nave'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>
    );
  }

  // Legacy 2.5D PixiJS path (`?mode=2d` or legacy non-`proto` test/WS snapshots)
  const leaderProgressPct = Math.round((rankedLegacy[0]?.progress ?? 0) * 100);
  const topFive = rankedLegacy.slice(0, 5);
  const trackTheme = resolveRaceTrackTheme(activeLegacy.trackId);

  return (
    <section
      className={`ov-stage ov-race${params.layout === 'portrait' ? ' is-portrait' : ''}`}
      data-track={trackTheme.id}
      data-race-mode="2d"
      aria-label="Quantum Race 2.5D"
    >
      <QuantumRaceStage
        payload={activeLegacy}
        transparent={params.transparent}
        quality={params.quality}
        targetFps={params.fps}
        scale={params.scale}
        reducedMotion={reducedMotion}
      />

      <div className="ov-stage-hud ov-race-hud">
        <header className="ov-stage-bar">
          <div className="ov-race-brand">
            <span className="ov-title">QUANTUM RACE 2.5D</span>
            <span
              className="ov-meta-chip ov-num"
              style={{ borderColor: trackTheme.accentCss, color: trackTheme.accentCss }}
            >
              {formatRaceTrackBadge(activeLegacy, lang)}
            </span>
            {params.demo && <span className="ov-chip-demo">DEMO</span>}
          </div>
          <span className="ov-stage-phase ov-num">{PHASE_LABELS[lang][activeLegacy.phase]}</span>
          <div className="ov-race-meta ov-num">
            <span className="ov-stage-count">
              {activeLegacy.pilots.length} {lang === 'en' ? 'PILOTS' : 'PILOTOS'}
            </span>
            {activeLegacy.prizeLabel && (
              <strong className="ov-race-prize">{activeLegacy.prizeLabel}</strong>
            )}
          </div>
        </header>

        <div className="ov-race-middle">
          {topFive.length > 0 && activeLegacy.phase !== 'finished' && (
            <aside
              className="ov-race-board"
              aria-label={lang === 'en' ? 'Live standings' : 'Clasificación en vivo'}
            >
              <p className="ov-title ov-race-board-title">
                {lang === 'en' ? 'LIVE ORDER' : 'ORDEN EN VIVO'}
              </p>
              <ol className="ov-race-board-list">
                {topFive.map((pilot, idx) => {
                  const ship = getSuitShip(pilot.shipId);
                  return (
                    <li
                      key={pilot.id}
                      className={`ov-race-row${pilot.turboActive ? ' is-turbo' : ''}`}
                    >
                      <span className="ov-num ov-race-pos">P{pilot.finishedRank ?? idx + 1}</span>
                      <span
                        className="ov-race-swatch"
                        style={{ backgroundColor: ship.palette.accent }}
                        aria-hidden
                      />
                      <span className="ov-race-name">{pilot.displayName}</span>
                      <span className="ov-race-turbos" aria-label={`Turbo ${pilot.turbosLeft}/3`}>
                        {[0, 1, 2].map((pip) => (
                          <span
                            key={pip}
                            className={`ov-turbo-pip${pip < pilot.turbosLeft ? ' is-full' : ''}`}
                          />
                        ))}
                      </span>
                      <span className="ov-num ov-race-pct">
                        {Math.round(pilot.progress * 100)}%
                      </span>
                    </li>
                  );
                })}
              </ol>
            </aside>
          )}

          {activeLegacy.phase === 'countdown' && activeLegacy.countdownSec ? (
            <div className="ov-race-countdown" role="status" aria-live="assertive">
              <span className="ov-title ov-race-countdown-label">
                {lang === 'en' ? 'IGNITION' : 'IGNICIÓN'}
              </span>
              <span className="ov-num ov-race-countdown-num">{activeLegacy.countdownSec}</span>
            </div>
          ) : null}

          {activeLegacy.phase === 'finished' && activeLegacy.podium.length > 0 && (
            <div className="ov-race-podium" role="status" aria-live="polite">
              <p className="ov-title ov-race-podium-title">
                {lang === 'en' ? 'QUANTUM RACE PODIUM' : 'PODIO QUANTUM RACE'}
              </p>
              <div className="ov-race-podium-grid">
                {activeLegacy.podium.map((entry) => {
                  const ship = getSuitShip(entry.shipId);
                  const prizeText = formatRacePodiumPrize(entry, activeLegacy.prizeKind, lang);
                  return (
                    <div key={entry.pilotId} className={`ov-podium-slot is-rank-${entry.rank}`}>
                      <span className="ov-num ov-podium-rank">#{entry.rank}</span>
                      <div className="ov-podium-ship">
                        <SuitShipPixelArt
                          shipId={entry.shipId}
                          pixelScale={4}
                          turbo={entry.rank === 1}
                        />
                      </div>
                      <p className="ov-podium-pilot">{entry.displayName}</p>
                      <p className="ov-subtle">{ship.name[lang]}</p>
                      {prizeText && <strong className="ov-num ov-podium-prize">{prizeText}</strong>}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <footer className="ov-stage-foot ov-race-foot">
          <div className="ov-race-progress-wrap">
            <span className="ov-num ov-subtle">
              {lang === 'en' ? 'TRACK PROGRESS' : 'PROGRESO DE PISTA'}
            </span>
            <div className="ov-race-progress-bar" aria-hidden>
              <span className="ov-race-progress-fill" style={{ width: `${leaderProgressPct}%` }} />
            </div>
            <span className="ov-num">{leaderProgressPct}%</span>
          </div>
          {activeLegacy.headline && <span className="ov-subtle">{activeLegacy.headline}</span>}
        </footer>
      </div>
    </section>
  );
}
