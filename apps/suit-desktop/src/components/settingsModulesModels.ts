export type SettingsModuleLed = 'online' | 'offline' | 'standby' | 'error';

/* ========================================================================== */
/* 1. AUDIO MIXER (Master / Music / SFX / Voice + NOVA Ducking + OBS Route)   */
/* ========================================================================== */

export type AudioBusId = 'master' | 'music' | 'sfx' | 'voice';
export type AudioRoutingMode = 'desktop' | 'obs_browser' | 'split';
export type AudioCueId = 'race_start' | 'coin_flip' | 'quiz_correct' | 'sub_alert' | 'banner_chime';
export type AudioScenarioId = 'ready' | 'ducking' | 'muted' | 'error';

export interface AudioBusState {
  levelPct: number;
  muted: boolean;
}

export interface AudioMixerState {
  status: AudioScenarioId;
  previewMode: true;
  buses: Record<AudioBusId, AudioBusState>;
  routing: AudioRoutingMode;
  novaDuckingEnabled: boolean;
  novaDuckingDb: number;
  activeCue: AudioCueId | null;
  errorKey: string | null;
}

export const AUDIO_BUS_ORDER: readonly AudioBusId[] = ['master', 'music', 'sfx', 'voice'];

export const AUDIO_CUES: readonly AudioCueId[] = [
  'race_start',
  'coin_flip',
  'quiz_correct',
  'sub_alert',
  'banner_chime',
];

export function clampAudioLevel(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function clampDuckingDb(value: number): number {
  if (!Number.isFinite(value)) return -12;
  return Math.max(-24, Math.min(0, Math.round(value)));
}

/** Converts a 0–100 slider percentage into a clean decibel readout (`-∞ dB` .. `0.0 dB`). */
export function formatBusDb(levelPct: number, muted: boolean): string {
  const clamped = clampAudioLevel(levelPct);
  if (muted || clamped <= 0) return '-∞ dB';
  const db = 20 * Math.log10(clamped / 100);
  if (Math.abs(db) < 0.05) return '0.0 dB';
  return `${db.toFixed(1)} dB`;
}

export function createAudioPreviewState(scenario: AudioScenarioId): AudioMixerState {
  const baseBuses: Record<AudioBusId, AudioBusState> = {
    master: { levelPct: 85, muted: false },
    music: { levelPct: 60, muted: false },
    sfx: { levelPct: 80, muted: false },
    voice: { levelPct: 95, muted: false },
  };

  switch (scenario) {
    case 'ready':
      return {
        status: 'ready',
        previewMode: true,
        buses: baseBuses,
        routing: 'obs_browser',
        novaDuckingEnabled: true,
        novaDuckingDb: -12,
        activeCue: null,
        errorKey: null,
      };
    case 'ducking':
      return {
        status: 'ducking',
        previewMode: true,
        buses: baseBuses,
        routing: 'obs_browser',
        novaDuckingEnabled: true,
        novaDuckingDb: -14,
        activeCue: 'sub_alert',
        errorKey: null,
      };
    case 'muted':
      return {
        status: 'muted',
        previewMode: true,
        buses: { ...baseBuses, master: { levelPct: 85, muted: true } },
        routing: 'desktop',
        novaDuckingEnabled: true,
        novaDuckingDb: -12,
        activeCue: null,
        errorKey: null,
      };
    case 'error':
      return {
        status: 'error',
        previewMode: true,
        buses: baseBuses,
        routing: 'obs_browser',
        novaDuckingEnabled: true,
        novaDuckingDb: -12,
        activeCue: null,
        errorKey: 'settingsModules.audio.errors.engineNotConnected',
      };
  }
}

export function audioBadgeKind(status: AudioScenarioId): SettingsModuleLed {
  switch (status) {
    case 'ready':
    case 'ducking':
      return 'online';
    case 'muted':
      return 'standby';
    case 'error':
    default:
      return 'error';
  }
}

/* ========================================================================== */
/* 2. DISCORD ANNOUNCEMENTS (Strict Webhook Secret Masking)                   */
/* ========================================================================== */

export type DiscordScenarioId = 'empty' | 'configured' | 'sending' | 'sent' | 'error';

const ALLOWED_DISCORD_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'ptb.discord.com',
  'canary.discord.com',
]);
const WEBHOOK_PATH_RE = /^\/api\/webhooks\/(\d{15,22})\/([A-Za-z0-9_-]{20,120})$/;

export interface DiscordAnnouncementFlags {
  announceGiveaways: boolean;
  announceWinners: boolean;
  announceLiveStart: boolean;
}

export interface DiscordState {
  status: DiscordScenarioId;
  previewMode: true;
  /** True when a valid webhook has been configured in the OS vault (or rehearsal). */
  configured: boolean;
  /** Strictly masked display representation — never holds raw secret tokens in renderer state. */
  maskedWebhook: string | null;
  flags: DiscordAnnouncementFlags;
  lastReceiptId: string | null;
  errorKey: string | null;
}

export type DiscordWebhookSaveResult =
  | { ok: true; nextState: DiscordState }
  | { ok: false; errorKey: 'settingsModules.discord.errors.invalidWebhook' };

/** Validates HTTPS Discord webhook URLs strictly before any preview save or test send. */
export function isValidDiscordWebhookUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (!ALLOWED_DISCORD_HOSTS.has(parsed.hostname)) return false;
    return WEBHOOK_PATH_RE.test(parsed.pathname);
  } catch {
    return false;
  }
}

/**
 * Masks the webhook secret token so stream capture / screen sharing never leaks it.
 * Any unrecognized string is redacted completely rather than echoed back.
 */
export function maskDiscordWebhookUrl(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) return '—';
  try {
    const parsed = new URL(raw.trim());
    const match = WEBHOOK_PATH_RE.exec(parsed.pathname);
    if (parsed.protocol === 'https:' && ALLOWED_DISCORD_HOSTS.has(parsed.hostname) && match) {
      return `https://${parsed.hostname}/api/webhooks/${match[1]}/••••••••`;
    }
  } catch {
    /* fall through to full redaction */
  }
  return '••••••••';
}

/**
 * Validates and applies a local rehearsal webhook save while discarding the raw
 * secret token immediately so no unmasked credential ever enters renderer state.
 */
export function applyDiscordWebhookPreviewSave(
  prev: DiscordState,
  rawInput: string,
): DiscordWebhookSaveResult {
  const trimmed = rawInput.trim();
  if (!isValidDiscordWebhookUrl(trimmed)) {
    return { ok: false, errorKey: 'settingsModules.discord.errors.invalidWebhook' };
  }
  return {
    ok: true,
    nextState: {
      ...prev,
      status: 'configured',
      configured: true,
      maskedWebhook: maskDiscordWebhookUrl(trimmed),
      errorKey: null,
    },
  };
}

const SAMPLE_MASKED_PREVIEW_WEBHOOK =
  'https://discord.com/api/webhooks/123456789012345678/••••••••';

export function createDiscordPreviewState(scenario: DiscordScenarioId): DiscordState {
  const defaultFlags: DiscordAnnouncementFlags = {
    announceGiveaways: true,
    announceWinners: true,
    announceLiveStart: false,
  };

  switch (scenario) {
    case 'empty':
      return {
        status: 'empty',
        previewMode: true,
        configured: false,
        maskedWebhook: null,
        flags: defaultFlags,
        lastReceiptId: null,
        errorKey: null,
      };
    case 'configured':
      return {
        status: 'configured',
        previewMode: true,
        configured: true,
        maskedWebhook: SAMPLE_MASKED_PREVIEW_WEBHOOK,
        flags: defaultFlags,
        lastReceiptId: null,
        errorKey: null,
      };
    case 'sending':
      return {
        status: 'sending',
        previewMode: true,
        configured: true,
        maskedWebhook: SAMPLE_MASKED_PREVIEW_WEBHOOK,
        flags: defaultFlags,
        lastReceiptId: null,
        errorKey: null,
      };
    case 'sent':
      return {
        status: 'sent',
        previewMode: true,
        configured: true,
        maskedWebhook: SAMPLE_MASKED_PREVIEW_WEBHOOK,
        flags: defaultFlags,
        lastReceiptId: 'preview-msg-8841',
        errorKey: null,
      };
    case 'error':
      return {
        status: 'error',
        previewMode: true,
        configured: true,
        maskedWebhook: SAMPLE_MASKED_PREVIEW_WEBHOOK,
        flags: defaultFlags,
        lastReceiptId: null,
        errorKey: 'settingsModules.discord.errors.engineNotConnected',
      };
  }
}

export function discordBadgeKind(status: DiscordScenarioId): SettingsModuleLed {
  switch (status) {
    case 'configured':
    case 'sent':
      return 'online';
    case 'sending':
      return 'standby';
    case 'error':
      return 'error';
    case 'empty':
    default:
      return 'offline';
  }
}

/* ========================================================================== */
/* 3. BACKUP & RESTORE (Checksum-Verified, Profile-Isolated Rehearsal UX)     */
/* ========================================================================== */

export type BackupProfile = 'demo' | 'production';
export type BackupScenarioId = 'empty' | 'ready' | 'creating' | 'verifying' | 'error';

export interface BackupSnapshotSummary {
  id: string;
  createdAtLabel: string;
  profile: BackupProfile;
  sizeKb: number;
  sha256Short: string;
  verified: boolean;
  schemaVersion: number;
}

export interface BackupRestoreState {
  status: BackupScenarioId;
  previewMode: true;
  snapshots: readonly BackupSnapshotSummary[];
  errorKey: string | null;
}

export type RestoreEligibility = { allowed: true } | { allowed: false; reasonKey: string };

/**
 * Enforces profile isolation and verified integrity before any restore dialog
 * can even be confirmed. The real Rust `suit-backup` service enforces the same
 * invariants atomically on disk.
 */
export function checkRestoreEligibility(
  snapshot: BackupSnapshotSummary,
  activeProfile: BackupProfile,
): RestoreEligibility {
  if (snapshot.profile !== activeProfile) {
    return { allowed: false, reasonKey: 'settingsModules.backup.errors.profileMismatch' };
  }
  if (!snapshot.verified) {
    return { allowed: false, reasonKey: 'settingsModules.backup.errors.unverifiedChecksum' };
  }
  return { allowed: true };
}

export function isRestoreConfirmationPhraseValid(raw: string): boolean {
  const normalized = raw.trim().toUpperCase();
  return normalized === 'RESTORE' || normalized === 'RESTAURAR';
}

export function createBackupPreviewState(
  scenario: BackupScenarioId,
  activeProfile: BackupProfile = 'demo',
): BackupRestoreState {
  const otherProfile: BackupProfile = activeProfile === 'demo' ? 'production' : 'demo';
  const sampleSnapshots: readonly BackupSnapshotSummary[] = [
    {
      id: `suit-${activeProfile}-20261215-0930`,
      createdAtLabel: '2026-12-15 09:30 CET',
      profile: activeProfile,
      sizeKb: 642,
      sha256Short: '8f4a21c9…e70b',
      verified: true,
      schemaVersion: 26,
    },
    {
      id: `suit-${activeProfile}-20261214-2100`,
      createdAtLabel: '2026-12-14 21:00 CET',
      profile: activeProfile,
      sizeKb: 618,
      sha256Short: 'c190d4b2…44fa',
      verified: false,
      schemaVersion: 26,
    },
    {
      id: `suit-${otherProfile}-20261214-1800`,
      createdAtLabel: '2026-12-14 18:00 CET',
      profile: otherProfile,
      sizeKb: 1420,
      sha256Short: '5b7e910a…99c1',
      verified: true,
      schemaVersion: 26,
    },
  ];

  switch (scenario) {
    case 'empty':
      return { status: 'empty', previewMode: true, snapshots: [], errorKey: null };
    case 'ready':
      return { status: 'ready', previewMode: true, snapshots: sampleSnapshots, errorKey: null };
    case 'creating':
      return { status: 'creating', previewMode: true, snapshots: sampleSnapshots, errorKey: null };
    case 'verifying':
      return { status: 'verifying', previewMode: true, snapshots: sampleSnapshots, errorKey: null };
    case 'error':
      return {
        status: 'error',
        previewMode: true,
        snapshots: sampleSnapshots,
        errorKey: 'settingsModules.backup.errors.engineNotConnected',
      };
  }
}

export function backupBadgeKind(status: BackupScenarioId): SettingsModuleLed {
  switch (status) {
    case 'ready':
      return 'online';
    case 'creating':
    case 'verifying':
      return 'standby';
    case 'error':
      return 'error';
    case 'empty':
    default:
      return 'offline';
  }
}
