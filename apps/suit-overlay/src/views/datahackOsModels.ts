import type { MinigamePhase } from '@quantum-race/suit-renderers/minigame-models';
import type { OverlayLang } from './viewHelpers';

export const DISK_SECTOR_COUNT = 24;

export type DiskSectorState = 'locked' | 'scanning' | 'cracked' | 'sealed';
export type DataHackTone = 'idle' | 'lobby' | 'intrusion' | 'verifying' | 'unlocked' | 'sealed';
export type CodeLineTone = 'sys' | 'hex' | 'cmd' | 'ok' | 'warn' | 'err';

export interface DiskSector {
  index: number;
  hexId: string;
  state: DiskSectorState;
}

export interface CodeStreamLine {
  id: string;
  prefix: string;
  text: string;
  tone: CodeLineTone;
}

export interface MatrixColumnSpec {
  id: number;
  leftPct: number;
  durationSec: number;
  delaySec: number;
  glyphs: string;
}

export interface DataHackOsTelemetry {
  osName: string;
  kernelLabel: string;
  mountPath: string;
  encryptionSpec: string;
  hashRateLabel: string;
  diskStateLabel: string;
  vaultSubtitle: string;
  tone: DataHackTone;
  unlocked: boolean;
}

/** Deterministic 32-bit LCG (pure seeded arithmetic). */
function nextRand(state: number): number {
  return (Math.imul(state, 1664525) + 1013904223) >>> 0;
}

function hexByte(value: number): string {
  return (value & 0xff).toString(16).toUpperCase().padStart(2, '0');
}

function hexWord(value: number): string {
  return (value & 0xffff).toString(16).toUpperCase().padStart(4, '0');
}

/** Builds a deterministic nonlinear permutation of sector indices `0..count-1`. */
function buildSectorOrder(seed: number, count: number): number[] {
  const order = Array.from({ length: count }, (_, i) => i);
  let s = (seed ^ 0x51f29a3b) >>> 0;
  for (let i = count - 1; i > 0; i -= 1) {
    s = nextRand(s);
    const j = s % (i + 1);
    const tmp = order[i]!;
    order[i] = order[j]!;
    order[j] = tmp;
  }
  return order;
}

/**
 * Computes the 24 visual sectors of the encrypted prize disk strictly from public
 * decryption percentage and phase (never reads hidden word data).
 */
export function buildDiskSectors(
  progressPct: number,
  phase: MinigamePhase,
  noWinner: boolean,
  tick: number,
  seed: number,
): readonly DiskSector[] {
  const clampedPct = Math.max(0, Math.min(100, Math.round(progressPct)));
  const unlocked = !noWinner && (phase === 'reveal' || phase === 'finished' || clampedPct >= 100);
  const order = buildSectorOrder(seed, DISK_SECTOR_COUNT);

  const crackedSet = new Set<number>();
  const scanningSet = new Set<number>();

  if (noWinner) {
    return Array.from({ length: DISK_SECTOR_COUNT }, (_, idx) => ({
      index: idx,
      hexId: hexByte(idx),
      state: 'sealed' as const,
    }));
  }

  if (unlocked) {
    return Array.from({ length: DISK_SECTOR_COUNT }, (_, idx) => ({
      index: idx,
      hexId: hexByte(idx),
      state: 'cracked' as const,
    }));
  }

  if (phase === 'running' || phase === 'safety_delay') {
    const crackedCount = Math.min(
      DISK_SECTOR_COUNT - 1,
      Math.floor((clampedPct / 100) * DISK_SECTOR_COUNT),
    );
    for (let i = 0; i < crackedCount; i += 1) {
      crackedSet.add(order[i]!);
    }
    const remaining = order.slice(crackedCount);
    const scanCount = phase === 'safety_delay' ? 4 : 3;
    for (let i = 0; i < Math.min(scanCount, remaining.length); i += 1) {
      const idx = remaining[(tick + i * 3) % remaining.length]!;
      scanningSet.add(idx);
    }
  } else if (phase === 'lobby') {
    scanningSet.add(tick % DISK_SECTOR_COUNT);
    scanningSet.add((tick + 12) % DISK_SECTOR_COUNT);
  } else {
    scanningSet.add(tick % DISK_SECTOR_COUNT);
  }

  return Array.from({ length: DISK_SECTOR_COUNT }, (_, idx) => {
    const state: DiskSectorState = crackedSet.has(idx)
      ? 'cracked'
      : scanningSet.has(idx)
        ? 'scanning'
        : 'locked';
    return {
      index: idx,
      hexId: hexByte(idx),
      state,
    };
  });
}

const SCRAMBLE_ALPHABET = '0123456789ABCDEF#$%&*?§ΞΔ';

/**
 * Deterministic cosmetic cipher glyph for an unrevealed slot while hacking is active.
 * Never depends on the real hidden character.
 */
export function getScrambleGlyph(
  cellIndex: number,
  tick: number,
  seed: number,
  animate: boolean,
): string {
  if (!animate) return '·';
  let s = (seed ^ Math.imul(cellIndex + 1, 0x9e3779b1) ^ Math.imul(tick + 1, 0x85ebca6b)) >>> 0;
  s = nextRand(s);
  return SCRAMBLE_ALPHABET[s % SCRAMBLE_ALPHABET.length] ?? '#';
}

export interface OsTelemetryInput {
  phase: MinigamePhase;
  progressPct: number;
  participantCount: number;
  noWinner: boolean;
  winnerDisplayName: string | null;
  tick: number;
  seed: number;
  lang: OverlayLang;
}

/** Builds fictitious QUANTUM-OS telemetry labels strictly from public state. */
export function buildDataHackOsTelemetry(input: OsTelemetryInput): DataHackOsTelemetry {
  const { phase, progressPct, participantCount, noWinner, winnerDisplayName, tick, seed, lang } =
    input;
  const unlocked = !noWinner && (phase === 'reveal' || Boolean(winnerDisplayName));
  const tone: DataHackTone = noWinner
    ? 'sealed'
    : unlocked
      ? 'unlocked'
      : phase === 'safety_delay'
        ? 'verifying'
        : phase === 'running'
          ? 'intrusion'
          : phase === 'lobby'
            ? 'lobby'
            : 'idle';

  let hashRateLabel: string;
  if (noWinner) {
    hashRateLabel = lang === 'en' ? 'LOCKED · 0 H/s' : 'SELLADO · 0 H/s';
  } else if (unlocked) {
    hashRateLabel = lang === 'en' ? 'KEY VERIFIED' : 'CLAVE VERIFICADA';
  } else if (phase === 'idle') {
    hashRateLabel = '0.00 GH/s';
  } else {
    const jitter = ((nextRand(seed ^ (tick * 31)) % 95) + 1) / 100;
    const base =
      phase === 'safety_delay'
        ? 11.4
        : phase === 'running'
          ? 2.8 + Math.min(8, participantCount * 0.45) + progressPct * 0.03
          : 0.65 + Math.min(2, participantCount * 0.15);
    hashRateLabel = `${(base + jitter).toFixed(2)} GH/s`;
  }

  const diskStateLabel = (() => {
    if (noWinner) {
      return lang === 'en' ? 'FIREWALL LOCKDOWN · DISK SEALED' : 'FIREWALL ACTIVO · DISCO SELLADO';
    }
    if (unlocked) {
      return lang === 'en'
        ? 'DISK DECRYPTED · PRIZE RELEASED'
        : 'DISCO DESENCRIPTADO · PREMIO LIBERADO';
    }
    if (phase === 'safety_delay') {
      return lang === 'en' ? 'VERIFYING MASTER KEY…' : 'VALIDANDO CLAVE MAESTRA…';
    }
    if (phase === 'running') {
      return lang === 'en' ? 'BRUTE-FORCING PRIZE DISK' : 'DESENCRIPTANDO DISCO DEL PREMIO';
    }
    if (phase === 'lobby') {
      return lang === 'en' ? 'MOUNTING TARGET DRIVE' : 'MONTANDO DISCO OBJETIVO';
    }
    return lang === 'en' ? 'VAULT STANDBY · ENCRYPTED' : 'BÓVEDA EN ESPERA · CIFRADA';
  })();

  const vaultSubtitle = (() => {
    if (noWinner) {
      return lang === 'en' ? 'ACCESS DENIED // ZERO PAYOUT' : 'ACCESO DENEGADO // SIN PREMIO';
    }
    if (unlocked) {
      return lang === 'en'
        ? 'ROOT ACCESS GRANTED // EXTRACTING'
        : 'ACCESO ROOT // EXTRAYENDO PREMIO';
    }
    if (phase === 'running' || phase === 'safety_delay') {
      return lang === 'en'
        ? 'DECRYPT THE DRIVE TO CLAIM THE PRIZE'
        : 'DESENCRIPTA EL DISCO PARA LIBERAR EL PREMIO';
    }
    return lang === 'en' ? 'AES-512 QUANTUM PRIZE CONTAINER' : 'CONTENEDOR CUÁNTICO DE PREMIOS';
  })();

  return {
    osName: 'QUANTUM-OS v4.9',
    kernelLabel: 'QKERNEL 6.8.14-UEE // TTY0',
    mountPath: '/dev/qnvme0/PRIZE_VAULT.qenc',
    encryptionSpec: `AES-512-QTR // ${DISK_SECTOR_COUNT} SEC`,
    hashRateLabel,
    diskStateLabel,
    vaultSubtitle,
    tone,
    unlocked,
  };
}

export interface CodeStreamInput {
  phase: MinigamePhase;
  progressPct: number;
  revealed: number;
  totalLetters: number;
  participantCount: number;
  wildcardsUsed: number;
  wildcardsTotal: number;
  category?: string;
  prizeLabel?: string;
  winnerDisplayName: string | null;
  noWinner: boolean;
  tick: number;
  seed: number;
  lang: OverlayLang;
  lineCount?: number;
}

/**
 * Generates deterministic, realistic fictitious-OS live hacking code lines for
 * the terminal pane. Strictly cosmetic and never reads secret words.
 */
export function buildCodeStreamLines(input: CodeStreamInput): readonly CodeStreamLine[] {
  const {
    phase,
    progressPct,
    revealed,
    totalLetters,
    participantCount,
    wildcardsUsed,
    wildcardsTotal,
    category,
    prizeLabel,
    winnerDisplayName,
    noWinner,
    tick,
    seed,
    lang,
    lineCount = 9,
  } = input;

  const partName = (category || 'PRIZE_CORE').toUpperCase().replace(/\s+/g, '_').slice(0, 18);
  const prizeTag = prizeLabel ? prizeLabel.toUpperCase() : 'VAULT_PAYLOAD';
  const baseLine = Math.max(0, tick);
  const lines: CodeStreamLine[] = [];

  for (let i = 0; i < lineCount; i += 1) {
    const seq = baseLine + i;
    let s = (seed ^ Math.imul(seq + 7, 0x27d4eb2d)) >>> 0;
    s = nextRand(s);
    const addr = `0x${hexWord(s)}${hexWord(nextRand(s))}`;
    const sec = hexByte(s % DISK_SECTOR_COUNT);
    const b1 = hexWord(nextRand(s ^ 0x11));
    const b2 = hexWord(nextRand(s ^ 0x22));
    const b3 = hexWord(nextRand(s ^ 0x33));

    if (noWinner) {
      const sealedPool: Array<{ prefix: string; text: string; tone: CodeLineTone }> = [
        { prefix: 'FW-ERR', text: `intrusion_timeout() -> sealing /dev/qnvme0`, tone: 'err' },
        { prefix: 'KERNEL', text: `revoke_sessions(nodes=${participantCount}) OK`, tone: 'warn' },
        { prefix: 'AES512', text: `sector[0x${sec}] zeroize_key_buffer(${addr})`, tone: 'err' },
        { prefix: 'VAULT ', text: `prize_container[${prizeTag}] LOCKED`, tone: 'err' },
        { prefix: 'AUDIT ', text: `status=NO_WINNER // checksum=${b1}:${b2}`, tone: 'sys' },
      ];
      const pick = sealedPool[seq % sealedPool.length]!;
      lines.push({ id: `s-${seq}`, ...pick });
      continue;
    }

    if (phase === 'reveal' || winnerDisplayName) {
      const winPool: Array<{ prefix: string; text: string; tone: CodeLineTone }> = [
        { prefix: 'ROOT# ', text: `sha512_verify(${addr}) == VALID [100%]`, tone: 'ok' },
        { prefix: 'MOUNT ', text: `decrypt /dev/qnvme0/${partName} -> /mnt/prize`, tone: 'ok' },
        { prefix: 'VAULT ', text: `sector[0x${sec}] UNLOCKED :: payload=${prizeTag}`, tone: 'ok' },
        {
          prefix: 'GRANT ',
          text: winnerDisplayName
            ? `transfer_prize(to="@${winnerDisplayName}") OK`
            : `disk_decryption_complete() -> READY`,
          tone: 'ok',
        },
        { prefix: 'HEX   ', text: `${addr}: ${b1} ${b2} ${b3} [CLEARTEXT]`, tone: 'hex' },
      ];
      const pick = winPool[seq % winPool.length]!;
      lines.push({ id: `w-${seq}`, ...pick });
      continue;
    }

    if (phase === 'safety_delay') {
      const verifyPool: Array<{ prefix: string; text: string; tone: CodeLineTone }> = [
        { prefix: 'HASH  ', text: `verify_candidate_digest(${addr}) ...`, tone: 'warn' },
        {
          prefix: 'Q-CORE',
          text: `sync_block_table(sec=0x${sec}, pct=${progressPct}%)`,
          tone: 'cmd',
        },
        { prefix: 'AES512', text: `${addr}: ${b1} ${b2} ${b3} [PROBING]`, tone: 'hex' },
        { prefix: 'AUTH  ', text: `bypass_firewall_ring(layer=3) -> PENDING`, tone: 'warn' },
      ];
      const pick = verifyPool[seq % verifyPool.length]!;
      lines.push({ id: `v-${seq}`, ...pick });
      continue;
    }

    if (phase === 'running') {
      const runPool: Array<{ prefix: string; text: string; tone: CodeLineTone }> = [
        { prefix: 'CRACK ', text: `aes512_crack --sec=0x${sec} --part=${partName}`, tone: 'cmd' },
        { prefix: 'HEX   ', text: `${addr}: ${b1} ${b2} ${b3} ${hexWord(s >> 8)}`, tone: 'hex' },
        {
          prefix: 'MASK  ',
          text: `glyph_matrix(${revealed}/${totalLetters}) -> ${progressPct}% open`,
          tone: progressPct >= 50 ? 'ok' : 'sys',
        },
        {
          prefix: 'KEYMOD',
          text: `wildcard_slots(${wildcardsUsed}/${wildcardsTotal}) :: !letra ready`,
          tone: 'warn',
        },
        {
          prefix: 'NET   ',
          text: `botnet_peers=${participantCount} :: listen(!hack <key>)`,
          tone: 'cmd',
        },
        { prefix: 'PROBE ', text: `sector[0x${sec}] entropy_shift(${addr}) OK`, tone: 'sys' },
        {
          prefix: 'VAULT ',
          text:
            lang === 'en'
              ? `target_prize="${prizeTag}" // cipher_active`
              : `premio_objetivo="${prizeTag}" // cifrado_activo`,
          tone: 'warn',
        },
      ];
      const pick = runPool[seq % runPool.length]!;
      lines.push({ id: `r-${seq}`, ...pick });
      continue;
    }

    if (phase === 'lobby') {
      const lobbyPool: Array<{ prefix: string; text: string; tone: CodeLineTone }> = [
        { prefix: 'BOOT  ', text: `mount -o ro /dev/qnvme0 /mnt/prize_vault`, tone: 'sys' },
        {
          prefix: 'SSH   ',
          text: `accept_hackers(connected=${participantCount}) :: !unirse`,
          tone: 'cmd',
        },
        { prefix: 'DISK  ', text: `detect_volume(${partName}) -> AES-512 LOCKED`, tone: 'warn' },
        { prefix: 'HEX   ', text: `${addr}: ${b1} ${b2} ${b3} [HEADER_OK]`, tone: 'hex' },
        { prefix: 'VAULT ', text: `sealed_reward="${prizeTag}" // awaiting breach`, tone: 'sys' },
      ];
      const pick = lobbyPool[seq % lobbyPool.length]!;
      lines.push({ id: `l-${seq}`, ...pick });
      continue;
    }

    const idlePool: Array<{ prefix: string; text: string; tone: CodeLineTone }> = [
      { prefix: 'Q-OS  ', text: `daemon.vault_watch --status=STANDBY`, tone: 'sys' },
      { prefix: 'DISK  ', text: `/dev/qnvme0/PRIZE_VAULT.qenc [ENCRYPTED]`, tone: 'warn' },
      { prefix: 'HEX   ', text: `${addr}: ${b1} ${b2} ${b3} [IDLE_SCAN]`, tone: 'hex' },
      { prefix: 'SEC   ', text: `integrity_check(24/24 sectors) -> NOMINAL`, tone: 'sys' },
    ];
    const pick = idlePool[seq % idlePool.length]!;
    lines.push({ id: `i-${seq}`, ...pick });
  }

  return lines;
}

/** Deterministic ambient hex/binary rain columns for the futuristic OS backdrop. */
export function buildMatrixColumns(seed: number, count = 14): readonly MatrixColumnSpec[] {
  const cols: MatrixColumnSpec[] = [];
  let s = (seed ^ 0x7a1c3f95) >>> 0;
  for (let i = 0; i < count; i += 1) {
    s = nextRand(s);
    const leftPct = Math.round(((i + 0.5) / count) * 100);
    const durationSec = 9 + (s % 9);
    const delaySec = -((s >> 4) % 10);
    const chunks: string[] = [];
    for (let g = 0; g < 14; g += 1) {
      s = nextRand(s);
      chunks.push(hexByte(s));
    }
    cols.push({
      id: i,
      leftPct,
      durationSec,
      delaySec,
      glyphs: chunks.join('\n'),
    });
  }
  return cols;
}
