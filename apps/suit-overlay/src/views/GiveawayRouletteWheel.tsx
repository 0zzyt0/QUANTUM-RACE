import { useEffect, useMemo, useRef, useState } from 'react';
import { GiveawayRouletteAudio } from '../audio/giveawayRouletteAudio';
import {
  ROULETTE_SPIN_DURATION_MS,
  buildGiveawayRouletteSlices,
  buildRouletteConfetti,
  computeRouletteTargetRotationDeg,
  sampleRouletteSpin,
  type GiveawayRouletteEntrant,
} from './giveawayRouletteModels';

export interface GiveawayRouletteWheelProps {
  seedKey: string;
  winnerDisplayName: string;
  winnerWeight?: number | null;
  entrants?: ReadonlyArray<GiveawayRouletteEntrant> | null;
  participantCount: number;
  isPublic: boolean;
  lang: 'es' | 'en';
  reducedMotion: boolean;
  audioMuted: boolean;
  audioUnlockNonce: number;
  /** When true, holds the wheel poised on standby without spinning or revealing the winner (`SQP-084`). */
  standby?: boolean;
  /** Render the Roulette at full centerpiece hero scale (`SQP-084`). */
  hero?: boolean;
  onLocked?: () => void;
}

const CX = 160;
const CY = 160;
const OUTER_R = 148;
const WHEEL_R = 136;
const HUB_R = 30;
const LED_COUNT = 24;

function polarPoint(cx: number, cy: number, radius: number, angleDeg: number): [number, number] {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return [cx + Math.cos(rad) * radius, cy + Math.sin(rad) * radius];
}

function buildWedgePath(startDeg: number, endDeg: number): string {
  const span = endDeg - startDeg;
  const [x1, y1] = polarPoint(CX, CY, WHEEL_R, startDeg);
  const [x2, y2] = polarPoint(CX, CY, WHEEL_R, endDeg);
  const largeArc = span > 180 ? 1 : 0;
  return `M ${CX} ${CY} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${WHEEL_R} ${WHEEL_R} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
}

/**
 * High-drama OBS Giveaway Winner Roulette (`SQP-055`).
 * Strictly presentational: never picks a winner — spins smoothly and locks
 * squarely onto Rust's already-committed `winnerDisplayName`.
 */
export function GiveawayRouletteWheel({
  seedKey,
  winnerDisplayName,
  winnerWeight,
  entrants,
  participantCount,
  isPublic,
  lang,
  reducedMotion,
  audioMuted,
  audioUnlockNonce,
  standby = false,
  hero = false,
  onLocked,
}: GiveawayRouletteWheelProps) {
  const slices = useMemo(
    () =>
      buildGiveawayRouletteSlices({
        winnerDisplayName,
        winnerWeight,
        entrants,
        participantCount,
        isPublic,
        seedText: seedKey,
        lang,
      }),
    [winnerDisplayName, winnerWeight, entrants, participantCount, isPublic, seedKey, lang],
  );

  const targetRotationDeg = useMemo(
    () => computeRouletteTargetRotationDeg(slices, `${seedKey}:${winnerDisplayName}`),
    [slices, seedKey, winnerDisplayName],
  );

  const confetti = useMemo(
    () => buildRouletteConfetti(`${seedKey}:${winnerDisplayName}`, 28),
    [seedKey, winnerDisplayName],
  );

  const [elapsedMs, setElapsedMs] = useState(() =>
    standby ? 0 : reducedMotion ? ROULETTE_SPIN_DURATION_MS : 0,
  );
  const [pegKick, setPegKick] = useState(false);

  const audioRef = useRef<GiveawayRouletteAudio | null>(null);
  const lastSliceRef = useRef<number>(-1);
  const lockedFiredRef = useRef(false);
  const onLockedRef = useRef(onLocked);
  onLockedRef.current = onLocked;

  useEffect(() => {
    const engine = new GiveawayRouletteAudio();
    engine.setMuted(audioMuted);
    if (!audioMuted) engine.unlock();
    audioRef.current = engine;
    return () => {
      engine.dispose();
      audioRef.current = null;
    };
  }, []);

  useEffect(() => {
    audioRef.current?.setMuted(audioMuted);
  }, [audioMuted]);

  useEffect(() => {
    if (audioUnlockNonce > 0) {
      audioRef.current?.unlock();
    }
  }, [audioUnlockNonce]);

  useEffect(() => {
    lastSliceRef.current = -1;
    lockedFiredRef.current = false;

    if (standby) {
      setElapsedMs(0);
      return;
    }

    if (reducedMotion) {
      setElapsedMs(ROULETTE_SPIN_DURATION_MS);
      lockedFiredRef.current = true;
      onLockedRef.current?.();
      return;
    }

    setElapsedMs(0);
    const startedAt = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const nextElapsed = now - startedAt;
      setElapsedMs(nextElapsed);
      if (nextElapsed < ROULETTE_SPIN_DURATION_MS + 1400) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [seedKey, winnerDisplayName, reducedMotion, standby]);

  const sample = standby
    ? {
        rotationDeg: 0,
        activeSliceIndex: 0,
        isLocked: false,
        speedNorm: 0,
      }
    : sampleRouletteSpin(
        elapsedMs,
        targetRotationDeg,
        slices,
        ROULETTE_SPIN_DURATION_MS,
        reducedMotion,
      );
  const activeSlice = slices[sample.activeSliceIndex] ?? slices[0];

  // Trigger peg bounce + tick SFX on slice transitions, and golden fanfare on lock
  useEffect(() => {
    if (standby) return;
    if (sample.isLocked) {
      if (!lockedFiredRef.current) {
        lockedFiredRef.current = true;
        audioRef.current?.playWinnerFanfare();
        onLockedRef.current?.();
      }
      return;
    }

    if (lastSliceRef.current !== -1 && lastSliceRef.current !== sample.activeSliceIndex) {
      audioRef.current?.playPegTick(sample.speedNorm);
      setPegKick(true);
      const id = window.setTimeout(() => setPegKick(false), 75);
      lastSliceRef.current = sample.activeSliceIndex;
      return () => window.clearTimeout(id);
    }
    lastSliceRef.current = sample.activeSliceIndex;
  }, [sample.activeSliceIndex, sample.isLocked, sample.speedNorm, standby]);

  const rouletteState = standby ? 'standby' : sample.isLocked ? 'locked' : 'spinning';

  return (
    <div
      className={`ov-roulette-stage is-${rouletteState}${hero ? ' is-hero' : ''}${reducedMotion ? ' is-reduced-motion' : ''}`}
      data-roulette-state={rouletteState}
    >
      <div className="ov-roulette-wheel-wrap">
        {/* Top spring-loaded golden pointer peg */}
        <div className={`ov-roulette-pointer${pegKick ? ' is-kicked' : ''}`} aria-hidden>
          <svg viewBox="0 0 36 42" className="ov-roulette-pointer-svg">
            <polygon
              points="18,40 4,6 32,6"
              fill="#ffd700"
              stroke="#451a03"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
            <circle cx="18" cy="11" r="4" fill="#fff7cc" />
          </svg>
        </div>

        {/* Deterministic golden confetti burst on lock */}
        {sample.isLocked && !reducedMotion && (
          <div className="ov-roulette-confetti" aria-hidden>
            {confetti.map((p) => {
              const rad = (p.angleDeg * Math.PI) / 180;
              const tx = `${(Math.cos(rad) * p.distancePx).toFixed(1)}px`;
              const ty = `${(Math.sin(rad) * p.distancePx).toFixed(1)}px`;
              return (
                <span
                  key={p.id}
                  className="ov-roulette-spark"
                  style={{
                    ['--spark-x' as string]: tx,
                    ['--spark-y' as string]: ty,
                    width: `${p.sizePx}px`,
                    height: `${p.sizePx}px`,
                    backgroundColor: p.color,
                    animationDelay: `${p.delayMs}ms`,
                  }}
                />
              );
            })}
          </div>
        )}

        <svg
          viewBox="0 0 320 320"
          className="ov-roulette-svg"
          role="img"
          aria-label={lang === 'en' ? 'Giveaway winner wheel' : 'Ruleta de ganador del sorteo'}
        >
          <defs>
            <radialGradient id="ov-roulette-gloss" cx="50%" cy="35%" r="65%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.16" />
              <stop offset="65%" stopColor="#000000" stopOpacity="0" />
              <stop offset="100%" stopColor="#000000" stopOpacity="0.42" />
            </radialGradient>
            <linearGradient id="ov-roulette-bezel" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.7" />
              <stop offset="50%" stopColor="#ffd700" stopOpacity="0.9" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.7" />
            </linearGradient>
          </defs>

          {/* Outer metallic bezel */}
          <circle
            cx={CX}
            cy={CY}
            r={OUTER_R}
            fill="#060d1b"
            stroke="url(#ov-roulette-bezel)"
            strokeWidth="4"
          />

          {/* 24 holographic LED rim bulbs */}
          {Array.from({ length: LED_COUNT }, (_, idx) => {
            const angle = (idx / LED_COUNT) * 360;
            const [lx, ly] = polarPoint(CX, CY, OUTER_R - 6, angle);
            const lit = sample.isLocked || idx % 2 === Math.floor(elapsedMs / 160) % 2;
            const fill = sample.isLocked
              ? idx % 2 === 0
                ? '#ffd700'
                : '#fffbeb'
              : lit
                ? '#38bdf8'
                : '#1e3a5f';
            return <circle key={idx} cx={lx} cy={ly} r={lit ? 2.8 : 2} fill={fill} />;
          })}

          {/* Rotating wheel disc */}
          <g transform={`rotate(${sample.rotationDeg.toFixed(2)} ${CX} ${CY})`}>
            {slices.map((slice, idx) => {
              const highlight =
                sample.isLocked && slice.isWinner && idx === sample.activeSliceIndex;
              const textR = WHEEL_R * 0.65;
              const [tx, ty] = polarPoint(CX, CY, textR, slice.midAngleDeg);
              const textRot = slice.midAngleDeg - 90;
              return (
                <g key={slice.id}>
                  <path
                    d={buildWedgePath(slice.startAngleDeg, slice.endAngleDeg)}
                    fill={highlight ? '#6b4a07' : slice.color}
                    stroke={highlight ? '#ffd700' : 'rgba(148, 163, 184, 0.35)'}
                    strokeWidth={highlight ? 2.4 : 1.1}
                  />
                  {/* Outer colored accent arc edge */}
                  <text
                    x={tx}
                    y={ty}
                    fill={highlight ? '#fff7cc' : '#e2e8f0'}
                    fontSize={slices.length > 12 ? 8.5 : 9.8}
                    fontWeight={highlight ? 800 : 600}
                    textAnchor="middle"
                    dominantBaseline="central"
                    transform={`rotate(${textRot.toFixed(2)} ${tx.toFixed(2)} ${ty.toFixed(2)})`}
                    className="ov-roulette-slice-label"
                  >
                    {slice.label}
                  </text>
                </g>
              );
            })}
            <circle cx={CX} cy={CY} r={WHEEL_R} fill="url(#ov-roulette-gloss)" />
          </g>

          {/* Center glowing hub */}
          <circle
            cx={CX}
            cy={CY}
            r={HUB_R}
            fill="#071122"
            stroke={sample.isLocked ? '#ffd700' : '#38bdf8'}
            strokeWidth="3"
          />
          <text
            x={CX}
            y={CY - 3}
            textAnchor="middle"
            dominantBaseline="central"
            fill={sample.isLocked ? '#ffd700' : '#38bdf8'}
            fontSize="8.5"
            fontWeight="800"
            letterSpacing="1.2"
          >
            {sample.isLocked ? 'WIN' : 'SUIT'}
          </text>
          <text
            x={CX}
            y={CY + 9}
            textAnchor="middle"
            dominantBaseline="central"
            fill="#cbd5e1"
            fontSize="7"
            fontWeight="600"
            letterSpacing="0.8"
          >
            {sample.isLocked ? '★' : 'DRAW'}
          </text>
        </svg>
      </div>

      {/* Live ticker strip under the wheel showing the slice currently passing the top pointer */}
      <div className="ov-roulette-ticker ov-num" role="status" aria-live="polite">
        <span className="ov-roulette-ticker-label">
          {standby
            ? lang === 'en'
              ? 'ROULETTE READY · OBS ACTIVE'
              : 'RULETA LISTA · OBS ACTIVO'
            : sample.isLocked
              ? lang === 'en'
                ? 'LOCKED WINNER'
                : 'GANADOR SELECCIONADO'
              : lang === 'en'
                ? 'SPINNING ROULETTE…'
                : 'GIRANDO RULETA…'}
        </span>
        <strong
          className={`ov-roulette-ticker-name${sample.isLocked ? ' is-winner' : ''}${standby ? ' is-standby' : ''}`}
        >
          {standby
            ? lang === 'en'
              ? 'WAITING FOR LAUNCH'
              : 'ESPERANDO LANZAMIENTO'
            : sample.isLocked
              ? winnerDisplayName
              : (activeSlice?.label ?? '…')}
        </strong>
      </div>
    </div>
  );
}
