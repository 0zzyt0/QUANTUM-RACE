export type BannerTone = 'cyan' | 'amber' | 'violet' | 'emerald';

export const BANNER_BOUNDS = {
  tagMaxLen: 28,
  titleMaxLen: 64,
  subtitleMaxLen: 110,
  ctaMaxLen: 36,
} as const;

export interface BannerConfig {
  tag: string;
  title: string;
  subtitle: string;
  cta: string;
  tone: BannerTone;
  visible: boolean;
}

export interface BannerDraft {
  tag: string;
  title: string;
  subtitle: string;
  cta: string;
  tone: BannerTone;
  visible: boolean;
}

export type BannerValidation =
  | { ok: true; config: BannerConfig }
  | {
      ok: false;
      field: 'tag' | 'title' | 'subtitle' | 'cta';
      reason: 'required' | 'tooLong';
      max?: number;
    };

export const DEFAULT_BANNER_CONFIG: BannerConfig = {
  tag: 'SORTEO MENSUAL',
  title: 'RSI Zeus Mk II CL · Participa con tus Tickets',
  subtitle: 'Gana QC estando en directo y canjea Tickets permanentes con !canjear.',
  cta: '!cartera · !canjear',
  tone: 'cyan',
  visible: true,
};

function sanitizeSingleLine(raw: string): string {
  // Collapse whitespace & strip ASCII control chars (0x00-0x1F, 0x7F) safely.
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code >= 32 && code !== 127) {
      out += raw[i];
    } else {
      out += ' ';
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function validateBannerDraft(draft: BannerDraft): BannerValidation {
  const tag = sanitizeSingleLine(draft.tag);
  const title = sanitizeSingleLine(draft.title);
  const subtitle = sanitizeSingleLine(draft.subtitle);
  const cta = sanitizeSingleLine(draft.cta);

  if (tag.length > BANNER_BOUNDS.tagMaxLen) {
    return { ok: false, field: 'tag', reason: 'tooLong', max: BANNER_BOUNDS.tagMaxLen };
  }
  if (!title) {
    return { ok: false, field: 'title', reason: 'required' };
  }
  if (title.length > BANNER_BOUNDS.titleMaxLen) {
    return { ok: false, field: 'title', reason: 'tooLong', max: BANNER_BOUNDS.titleMaxLen };
  }
  if (subtitle.length > BANNER_BOUNDS.subtitleMaxLen) {
    return {
      ok: false,
      field: 'subtitle',
      reason: 'tooLong',
      max: BANNER_BOUNDS.subtitleMaxLen,
    };
  }
  if (cta.length > BANNER_BOUNDS.ctaMaxLen) {
    return { ok: false, field: 'cta', reason: 'tooLong', max: BANNER_BOUNDS.ctaMaxLen };
  }

  return {
    ok: true,
    config: {
      tag,
      title,
      subtitle,
      cta,
      tone: draft.tone,
      visible: Boolean(draft.visible),
    },
  };
}

/* ========================================================================== */
/* TWITCH ALERTS PREVIEW QUEUE (Deterministic, Cue-Deduplicated Rehearsal)    */
/* ========================================================================== */

export type AlertPreviewKind = 'follow' | 'sub' | 'gift_sub' | 'bits' | 'raid';

export const ALERT_PREVIEW_KINDS: readonly AlertPreviewKind[] = [
  'follow',
  'sub',
  'gift_sub',
  'bits',
  'raid',
];

export interface AlertPreviewItem {
  id: string;
  kind: AlertPreviewKind;
  actor: string;
  amount: number;
  tone: BannerTone;
}

export function createAlertPreviewItem(kind: AlertPreviewKind, seq: number): AlertPreviewItem {
  const safeSeq = Math.max(1, Math.floor(seq));
  const id = `preview-alert-${kind}-${safeSeq}`;
  switch (kind) {
    case 'follow':
      return { id, kind, actor: 'Valkiria_01', amount: 1, tone: 'cyan' };
    case 'sub':
      return { id, kind, actor: 'Orion_K', amount: 2, tone: 'violet' };
    case 'gift_sub':
      return { id, kind, actor: 'Cometa_Ace', amount: 5, tone: 'amber' };
    case 'bits':
      return { id, kind, actor: 'Espectro_7', amount: 500, tone: 'emerald' };
    case 'raid':
      return { id, kind, actor: 'Kestrel_9', amount: 42, tone: 'amber' };
  }
}

/**
 * Enqueues a rehearsal alert while enforcing ADR-0023 §8 cue-ID deduplication
 * and bounding the visible queue cleanly.
 */
export function enqueueAlertPreview(
  queue: readonly AlertPreviewItem[],
  next: AlertPreviewItem,
  maxItems = 5,
): readonly AlertPreviewItem[] {
  if (queue.some((item) => item.id === next.id)) {
    return queue;
  }
  const cap = Math.max(1, Math.floor(maxItems));
  return [next, ...queue].slice(0, cap);
}

export function dismissAlertPreview(
  queue: readonly AlertPreviewItem[],
  id: string,
): readonly AlertPreviewItem[] {
  return queue.filter((item) => item.id !== id);
}
