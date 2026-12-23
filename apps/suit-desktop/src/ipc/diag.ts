/**
 * Diagnostic log IPC (SQP-072). Owner: Claude.
 *
 * The Rust side (`suit_diag`) records what SUIT does; this file reads its
 * status, exports it, and forwards renderer exceptions to it.
 */
import { DIAG_REPORT_COMMAND, invoke } from './core';

export interface DiagStatus {
  active: boolean;
  files: number;
  totalBytes: number;
  maxBytes: number;
  linesWritten: number;
  linesDropped: number;
  sessionStartedMs: number;
}

export interface DiagExport {
  fileName: string;
  sizeBytes: number;
  files: number;
  exportedAtMs: number;
}

export type UiReportKind = 'error' | 'rejection';

/** The parts of a window `error` event used here (no DOM lib needed). */
interface ErrorLike {
  error?: unknown;
  message?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
}

/** The parts of an `unhandledrejection` event used here. */
interface RejectionLike {
  reason?: unknown;
}

/** Anything with `addEventListener`, normally `window`. */
export interface EventTargetLike {
  addEventListener(type: string, listener: (event: never) => void): void;
  removeEventListener(type: string, listener: (event: never) => void): void;
}

export const diagIpc = {
  status: () => invoke<DiagStatus>('diag_get_status'),
  /** `null` when the streamer cancels the save dialog. */
  exportLog: () => invoke<DiagExport | null>('diag_export'),
  report: (kind: UiReportKind, message: string, context?: string) =>
    invoke<boolean>(DIAG_REPORT_COMMAND, {
      report: {
        kind,
        message: message.slice(0, 1000),
        context: context ? context.slice(0, 2000) : null,
      },
    }),
};

function describe(reason: unknown): { message: string; context?: string } {
  if (reason instanceof Error) {
    return { message: `${reason.name}: ${reason.message}`, context: reason.stack };
  }
  if (typeof reason === 'string') return { message: reason };
  try {
    return { message: JSON.stringify(reason) ?? String(reason) };
  } catch {
    return { message: String(reason) };
  }
}

/**
 * Forwards uncaught exceptions and unhandled promise rejections of the
 * renderer to the diagnostic log. Returns a function that removes the
 * listeners. Reporting never throws.
 */
export function installUiErrorCapture(target: EventTargetLike) {
  const onError = (event: ErrorLike) => {
    const { message, context } = describe(event.error ?? event.message);
    const where = event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : '';
    void diagIpc
      .report('error', message, [where, context].filter(Boolean).join('\n'))
      .catch(() => undefined);
  };
  const onRejection = (event: RejectionLike) => {
    const { message, context } = describe(event.reason);
    void diagIpc.report('rejection', message, context).catch(() => undefined);
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}
