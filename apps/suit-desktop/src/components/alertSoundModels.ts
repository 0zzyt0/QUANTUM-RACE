/** Helpers for the custom alert sounds panel (SQP-036). */
import { isIpcError, type AlertKind, type AlertSoundsStatus, type StoredAlertSound } from '../ipc';

/** What the file picker offers. Rust still checks the content. */
export const ALERT_SOUND_ACCEPT = '.ogg,.oga,.mp3,.wav,audio/ogg,audio/mpeg,audio/wav,audio/x-wav';

/** The stored sound of `kind`, or `null` for the built-in one. */
export function soundFor(
  status: AlertSoundsStatus | null,
  kind: AlertKind,
): StoredAlertSound | null {
  return status?.sounds.find((s) => s.kind === kind) ?? null;
}

/** "850 KB", "1.4 MB". */
export function formatSoundSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type AlertSoundErrorKey = 'tooLarge' | 'unsupported' | 'failed';

/** The locale key under `obsStudio.sounds.errors` for a refused file. */
export function alertSoundErrorKey(e: unknown): AlertSoundErrorKey {
  if (isIpcError(e) && typeof e.details === 'object' && e.details !== null) {
    const reason = (e.details as { alertSound?: unknown }).alertSound;
    if (reason === 'TOO_LARGE') return 'tooLarge';
    if (reason === 'UNSUPPORTED_FORMAT') return 'unsupported';
  }
  return 'failed';
}
