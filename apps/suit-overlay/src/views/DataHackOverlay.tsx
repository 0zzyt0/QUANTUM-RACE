import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createDataHackDemoSnapshot,
  formatTimerSeconds,
  parseMaskedSlots,
  sanitizeDataHackPayload,
  type DataHackOverlayPayload,
  type MinigamePhase,
  type SanitizedDataHackPayload,
} from '@quantum-race/suit-renderers';
import { DataHackAudio } from '../audio/datahackAudio';
import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import { PixelSceneView } from '../pixi/PixelSceneView';
import '../styles-arcade-polish.css';
import { computeDataHackProgress } from './arcadeOverlayHelpers';
import { DataHackDiskVault } from './DataHackDiskVault';
import {
  buildCodeStreamLines,
  buildDataHackOsTelemetry,
  buildDiskSectors,
  buildMatrixColumns,
  getScrambleGlyph,
} from './datahackOsModels';
import './styles-datahack-os.css';
import { buildDataHackPresentation } from './viewHelpers';

const PHASE_LABELS: Record<'es' | 'en', Record<MinigamePhase, string>> = {
  es: {
    idle: 'BÓVEDA EN ESPERA',
    lobby: 'CONECTANDO · !unirse',
    running: 'INTRUSIÓN ACTIVA · !hack / !letra',
    safety_delay: 'VALIDANDO CLAVE SHA-512…',
    reveal: 'DISCO DESENCRIPTADO',
    finished: 'SESIÓN FINALIZADA',
  },
  en: {
    idle: 'VAULT STANDBY',
    lobby: 'CONNECTING · !unirse',
    running: 'INTRUSION LIVE · !hack / !letra',
    safety_delay: 'VERIFYING SHA-512 KEY…',
    reveal: 'DISK DECRYPTED',
    finished: 'SESSION COMPLETE',
  },
};

const EMPTY_DATAHACK: SanitizedDataHackPayload = {
  phase: 'idle',
  participantCount: 0,
  followerOnly: true,
  maskedPattern: '',
  wildcardsUsed: 0,
  wildcardsTotal: 3,
  wildcardLockRemainingMs: null,
  wildcardCooldownRemainingMs: null,
  revealedLetters: [],
  recentAttempts: [],
  revealedWord: null,
  winnerDisplayName: null,
};

export interface DataHackOverlayProps {
  params: SuitOverlayParams;
  reducedMotion: boolean;
  testSnapshot?: DataHackOverlayPayload;
}

/**
 * OBS overlay for DataHack (`SQP-065` QUANTUM-OS v4.9): fictitious OS desktop,
 * live scrolling hacking code stream, chat intrusion packets, and encrypted
 * prize disk vault that decrypts sector-by-sector until the reward is released.
 * Never displays `revealedWord` or `winnerDisplayName` before `phase === 'reveal' || 'finished'`.
 */
export function DataHackOverlay({ params, reducedMotion, testSnapshot }: DataHackOverlayProps) {
  const [demoElapsedMs, setDemoElapsedMs] = useState(0);
  const [codeTick, setCodeTick] = useState(0);
  const [sfxEnabled, setSfxEnabled] = useState(true);
  const audioRef = useRef<DataHackAudio | null>(null);
  const prevAttemptSigRef = useRef<string>('');
  const prevWildcardsRef = useRef<number>(0);
  const prevOutcomeRef = useRef<'none' | 'unlocked' | 'sealed'>('none');

  useEffect(() => {
    const audio = new DataHackAudio();
    audio.unlock();
    audioRef.current = audio;
    return () => {
      audio.dispose();
      audioRef.current = null;
    };
  }, []);

  useEffect(() => {
    audioRef.current?.setMuted(!sfxEnabled);
  }, [sfxEnabled]);

  useEffect(() => {
    if (!params.demo || testSnapshot) return;
    const started = Date.now();
    const id = window.setInterval(() => setDemoElapsedMs(Date.now() - started), 150);
    return () => window.clearInterval(id);
  }, [params.demo, testSnapshot]);

  useEffect(() => {
    if (reducedMotion || testSnapshot) return;
    const id = window.setInterval(() => setCodeTick((t) => (t + 1) % 100_000), 280);
    return () => window.clearInterval(id);
  }, [reducedMotion, testSnapshot]);

  const demoPayload = useMemo(
    () => (params.demo ? createDataHackDemoSnapshot(demoElapsedMs) : undefined),
    [params.demo, demoElapsedMs],
  );

  const { snapshot } = useSuitOverlay<DataHackOverlayPayload>('datahack', params.token, {
    demoFallback: demoPayload,
    enabled: !params.demo && !testSnapshot,
  });

  const active = useMemo(() => {
    if (testSnapshot) return sanitizeDataHackPayload(testSnapshot);
    if (params.demo && demoPayload) return demoPayload;
    if (snapshot) return sanitizeDataHackPayload(snapshot);
    return EMPTY_DATAHACK;
  }, [testSnapshot, params.demo, demoPayload, snapshot]);

  const seed = active.cosmeticSeed ?? 20261214;
  const noWinner = active.phase === 'finished' && !active.winnerDisplayName;
  const displayPattern = active.revealedWord ?? active.maskedPattern;
  const cells = useMemo(() => parseMaskedSlots(displayPattern), [displayPattern]);
  const progress = useMemo(() => computeDataHackProgress(cells), [cells]);
  const lang = params.lang;
  const view = buildDataHackPresentation(active, lang);
  const wildcardSlots = Array.from({ length: active.wildcardsTotal }, (_, i) => i);

  const telemetry = useMemo(
    () =>
      buildDataHackOsTelemetry({
        phase: active.phase,
        progressPct: progress.pct,
        participantCount: active.participantCount,
        noWinner,
        winnerDisplayName: active.winnerDisplayName,
        tick: codeTick,
        seed,
        lang,
      }),
    [
      active.phase,
      progress.pct,
      active.participantCount,
      noWinner,
      active.winnerDisplayName,
      codeTick,
      seed,
      lang,
    ],
  );

  const sectors = useMemo(
    () => buildDiskSectors(progress.pct, active.phase, noWinner, codeTick, seed),
    [progress.pct, active.phase, noWinner, codeTick, seed],
  );

  const codeLines = useMemo(
    () =>
      buildCodeStreamLines({
        phase: active.phase,
        progressPct: progress.pct,
        revealed: progress.revealed,
        totalLetters: progress.totalLetters,
        participantCount: active.participantCount,
        wildcardsUsed: active.wildcardsUsed,
        wildcardsTotal: active.wildcardsTotal,
        category: active.category,
        prizeLabel: active.prizeLabel,
        winnerDisplayName: active.winnerDisplayName,
        noWinner,
        tick: codeTick,
        seed,
        lang,
      }),
    [
      active.phase,
      progress.pct,
      progress.revealed,
      progress.totalLetters,
      active.participantCount,
      active.wildcardsUsed,
      active.wildcardsTotal,
      active.category,
      active.prizeLabel,
      active.winnerDisplayName,
      noWinner,
      codeTick,
      seed,
      lang,
    ],
  );

  const matrixCols = useMemo(() => buildMatrixColumns(seed, 14), [seed]);
  const scrambleActive =
    !reducedMotion && (active.phase === 'running' || active.phase === 'safety_delay');

  // Trigger procedural Web Audio cues on state transitions (never replaying on unchanged snapshots).
  useEffect(() => {
    const latest = active.recentAttempts[0];
    if (!latest) return;
    const sig = `${latest.displayName}:${latest.guess}:${Boolean(latest.matched)}`;
    if (sig !== prevAttemptSigRef.current) {
      prevAttemptSigRef.current = sig;
      audioRef.current?.playPacketBeep(Boolean(latest.matched));
    }
  }, [active.recentAttempts]);

  useEffect(() => {
    if (active.wildcardsUsed > prevWildcardsRef.current) {
      audioRef.current?.playKeyInject();
    }
    prevWildcardsRef.current = active.wildcardsUsed;
  }, [active.wildcardsUsed]);

  useEffect(() => {
    const outcome: 'none' | 'unlocked' | 'sealed' = noWinner
      ? 'sealed'
      : telemetry.unlocked
        ? 'unlocked'
        : 'none';
    if (outcome !== prevOutcomeRef.current) {
      prevOutcomeRef.current = outcome;
      if (outcome === 'unlocked') audioRef.current?.playVaultUnlocked();
      if (outcome === 'sealed') audioRef.current?.playFirewallLock();
    }
  }, [telemetry.unlocked, noWinner]);

  const accentHex = telemetry.unlocked
    ? 0x10b981
    : telemetry.tone === 'intrusion'
      ? 0xff3b5c
      : 0x00e0ff;

  return (
    <section
      className={`ov-stage ov-datahack ov-qos-stage is-${telemetry.tone}${reducedMotion ? ' is-reduced-motion' : ''}`}
      aria-label="DataHack"
    >
      <PixelSceneView
        seed={seed}
        transparent={params.transparent}
        quality={params.quality}
        targetFps={params.fps}
        scale={params.scale}
        reducedMotion={reducedMotion}
        accentHex={accentHex}
      />

      <div className="ov-qos-backdrop" aria-hidden>
        {!reducedMotion &&
          matrixCols.map((col) => (
            <pre
              key={col.id}
              className="ov-qos-matrix-col"
              style={{
                left: `${col.leftPct}%`,
                animationDuration: `${col.durationSec}s`,
                animationDelay: `${col.delaySec}s`,
              }}
            >
              {col.glyphs}
            </pre>
          ))}
        <div className="ov-qos-sweep" />
      </div>

      <div className="ov-stage-hud ov-qos-hud">
        {/* Fictitious OS Top Menu Bar */}
        <header className="ov-qos-menubar">
          <div className="ov-qos-brand">
            <span className="ov-qos-os-pill">
              <span className="ov-qos-live-dot" aria-hidden />
              {telemetry.osName}
            </span>
            <span className="ov-title">DATAHACK</span>
            <span className="ov-qos-kernel-tag ov-num">{telemetry.kernelLabel}</span>
            {params.demo && <span className="ov-chip-demo">DEMO</span>}
          </div>

          <span className="ov-qos-phase-pill ov-num">{PHASE_LABELS[lang][active.phase]}</span>

          <div className="ov-race-meta ov-num">
            {active.remainingMs ? (
              <span className="ov-stage-count">{formatTimerSeconds(active.remainingMs)}</span>
            ) : null}
            <span>{active.participantCount} HACKERS</span>
            {view.entryCostBadge && <span className="ov-meta-chip">{view.entryCostBadge}</span>}
            {view.followerBadge && <span className="ov-meta-chip">{view.followerBadge}</span>}
            {!noWinner && active.phase !== 'idle' && active.prizeLabel && (
              <strong className="ov-race-prize">{active.prizeLabel}</strong>
            )}
            <button
              type="button"
              className={`ov-qos-sfx-btn${sfxEnabled ? ' is-on' : ''}`}
              onClick={() => {
                audioRef.current?.unlock();
                setSfxEnabled((v) => !v);
              }}
            >
              SFX {sfxEnabled ? 'ON' : 'OFF'}
            </button>
          </div>
        </header>

        {/* Main QUANTUM-OS Decryption Suite Window */}
        <div className="ov-qos-window">
          <div className="ov-qos-titlebar ov-num">
            <div className="ov-qos-dots" aria-hidden>
              <span className="ov-qos-dot is-r" />
              <span className="ov-qos-dot is-y" />
              <span className="ov-qos-dot is-g" />
            </div>
            <span className="ov-qos-window-tab">
              root@quantum-os:~/vault-decrypt# ./crack_disk.sh --target={telemetry.mountPath}
            </span>
            <span className="ov-qos-window-status">{telemetry.diskStateLabel}</span>
          </div>

          <div className="ov-qos-grid">
            {/* Left Pane: Animated Encrypted Prize Disk & 24-Sector Matrix */}
            <DataHackDiskVault
              sectors={sectors}
              progressPct={progress.pct}
              tone={telemetry.tone}
              unlocked={telemetry.unlocked}
              noWinner={noWinner}
              prizeLabel={active.prizeLabel}
              mountPath={telemetry.mountPath}
              encryptionSpec={telemetry.encryptionSpec}
              hashRateLabel={telemetry.hashRateLabel}
              diskStateLabel={telemetry.diskStateLabel}
              lang={lang}
            />

            {/* Center Pane: Master Password Decryption Matrix + !letra Wildcard Keys */}
            <div className="ov-qos-pane ov-qos-center-pane">
              <div className="ov-qos-pane-head ov-num">
                <span className="ov-qos-pane-title">
                  {lang === 'en' ? 'MASTER KEY CONSOLE' : 'CONSOLA CLAVE MAESTRA'}
                </span>
                <span className="ov-qos-vault-sub">{telemetry.vaultSubtitle}</span>
              </div>

              <div className="ov-hack-sysline ov-num">
                <span>
                  {lang === 'en' ? 'PARTITION' : 'PARTICIÓN'} //{' '}
                  {active.category || (lang === 'en' ? 'ENCRYPTED PAYLOAD' : 'CARGA CIFRADA')}
                </span>
                <span>
                  {lang === 'en' ? 'DECRYPTION' : 'DESCIFRADO'} {progress.pct}% ({progress.revealed}
                  /{progress.totalLetters})
                </span>
              </div>

              {progress.totalLetters > 0 && (
                <div className="ov-hack-progress-wrap" aria-hidden>
                  <div className="ov-hack-progress-track">
                    <div
                      className="ov-hack-progress-fill"
                      style={{ width: `${telemetry.unlocked ? 100 : progress.pct}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="ov-hack-top">
                <span className="ov-title ov-hack-cat">
                  {active.category || (lang === 'en' ? 'ENCRYPTED DRIVE' : 'DISCO CIFRADO')}
                </span>
                <div className="ov-hack-wildcards ov-num">
                  <span className="ov-subtle">!letra</span>
                  {view.wildcardStatus && (
                    <span className={`ov-meta-chip is-${view.wildcardStatus.tone}`}>
                      {view.wildcardStatus.label}
                    </span>
                  )}
                  {wildcardSlots.map((idx) => {
                    const letter = active.revealedLetters[idx];
                    const used = idx < active.wildcardsUsed;
                    return (
                      <span key={idx} className={`ov-wildcard-cell${used ? ' is-used' : ''}`}>
                        {letter ?? (used ? '×' : '?')}
                      </span>
                    );
                  })}
                </div>
              </div>

              <div className="ov-qos-cipher-box">
                <span className="ov-qos-cipher-label ov-num">
                  {telemetry.unlocked
                    ? lang === 'en'
                      ? 'DECRYPTION KEY ACCEPTED // DRIVE MOUNTED'
                      : 'CLAVE ACEPTADA // DISCO DESBLOQUEADO'
                    : lang === 'en'
                      ? 'ENTER !hack <KEY> IN CHAT TO UNLOCK THE PRIZE DISK'
                      : 'ESCRIBE !hack <CLAVE> EN EL CHAT PARA DESENCRIPTAR EL DISCO'}
                </span>

                <div
                  className={`ov-hack-slots ov-num${active.revealedWord ? ' is-decrypted' : ''}`}
                  role="status"
                  aria-live="polite"
                >
                  {cells.length > 0 ? (
                    cells.map((cell, i) => (
                      <span key={i} className={`ov-hack-cell is-${cell.kind}`}>
                        {cell.kind === 'blank'
                          ? getScrambleGlyph(i, codeTick, seed, scrambleActive)
                          : cell.char}
                      </span>
                    ))
                  ) : (
                    <span className="ov-subtle">
                      {lang === 'en' ? 'Awaiting cipher stream…' : 'Esperando flujo cifrado…'}
                    </span>
                  )}
                </div>
              </div>

              {noWinner && (
                <div role="status" className="ov-qos-outcome-banner is-sealed ov-num">
                  <span>
                    {lang === 'en'
                      ? 'FIREWALL LOCKDOWN · NO WINNER · NO PRIZE OR REFUNDS'
                      : 'FIREWALL ACTIVADO · SIN GANADOR · SIN PREMIO NI DEVOLUCIÓN'}
                  </span>
                </div>
              )}

              {active.winnerDisplayName && (
                <div className="ov-hack-winner ov-qos-outcome-banner is-unlocked ov-num">
                  <span>
                    {lang === 'en'
                      ? 'DISK DECRYPTED · PRIZE RELEASED TO'
                      : 'DISCO DESENCRIPTADO · PREMIO PARA'}
                    : <strong>@{active.winnerDisplayName}</strong>
                  </span>
                  {active.prizeLabel && <span className="ov-race-prize">{active.prizeLabel}</span>}
                </div>
              )}
            </div>

            {/* Right Pane: Live Scrolling Hacking Code + Real Chat Intrusion Packets */}
            <aside className="ov-qos-pane ov-qos-code-pane">
              <div className="ov-qos-pane-head ov-num">
                <span className="ov-qos-pane-title">
                  {lang === 'en' ? 'KERNEL INTRUSION LOG' : 'CÓDIGO DE INTRUSIÓN'}
                </span>
                <span className="ov-qos-badge">TTY-01</span>
              </div>

              <ul className="ov-qos-code-stream ov-num" aria-hidden>
                {codeLines.map((line) => (
                  <li key={line.id} className={`ov-qos-code-line is-${line.tone}`}>
                    <span className="ov-qos-code-prefix">[{line.prefix.trim()}]</span>
                    <span>{line.text}</span>
                  </li>
                ))}
              </ul>

              <div className="ov-qos-attempts-wrap">
                <span className="ov-qos-attempts-head ov-num">
                  {lang === 'en' ? 'CHAT PACKET INJECTION (!hack)' : 'PAQUETES DEL CHAT (!hack)'}
                </span>
                {active.recentAttempts.length > 0 ? (
                  <ul className="ov-hack-log ov-num">
                    {active.recentAttempts.map((a, idx) => (
                      <li
                        key={`${idx}-${a.displayName}-${a.guess}`}
                        className={a.matched ? 'is-match' : ''}
                      >
                        <span className="ov-subtle">&gt; {a.displayName}</span>
                        <span>{a.guess}</span>
                        <span className="ov-qos-attempt-tag">
                          {a.matched ? 'ROOT ✓' : 'DENY ✗'}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="ov-qos-empty-log ov-num">
                    {lang === 'en'
                      ? 'Waiting for !hack packets from Twitch chat…'
                      : 'Esperando paquetes !hack del chat de Twitch…'}
                  </div>
                )}
              </div>
            </aside>
          </div>
        </div>

        <footer className="ov-stage-foot">
          <span className="ov-subtle">
            {lang === 'en'
              ? '2 lives · !hack <word> to decrypt the prize disk · 3 shared !letra X hints (cost no lives).'
              : '2 vidas · !hack <palabra> para desencriptar el disco del premio · 3 comodines globales !letra X (no gastan vidas).'}
          </span>
        </footer>
      </div>
    </section>
  );
}
