export type BannerTone = 'cyan' | 'amber' | 'violet' | 'emerald';
export type StudioLocale = 'es' | 'en';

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

export function getDefaultBannerConfig(locale: StudioLocale = 'es'): BannerConfig {
  if (locale === 'en') {
    return {
      tag: 'MONTHLY GIVEAWAY',
      title: 'RSI Zeus Mk II CL · Enter with your Tickets',
      subtitle: 'Earn QC while the stream is live and redeem permanent Tickets with !canjear.',
      cta: '!cartera · !canjear',
      tone: 'cyan',
      visible: true,
    };
  }
  return {
    tag: 'SORTEO MENSUAL',
    title: 'RSI Zeus Mk II CL · Participa con tus Tickets',
    subtitle: 'Gana QC estando en directo y canjea Tickets permanentes con !canjear.',
    cta: '!cartera · !canjear',
    tone: 'cyan',
    visible: true,
  };
}

export const DEFAULT_BANNER_CONFIG: BannerConfig = getDefaultBannerConfig('es');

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
/* TWITCH ALERTS PREVIEW QUEUE (Deterministic, Bounded Seen-ID Deduplication) */
/* ========================================================================== */

export type AlertPreviewKind = 'follow' | 'sub' | 'gift_sub' | 'bits' | 'raid';

export const ALERT_PREVIEW_KINDS: readonly AlertPreviewKind[] = [
  'follow',
  'sub',
  'gift_sub',
  'bits',
  'raid',
];

export const DEFAULT_MAX_VISIBLE_ALERTS = 5;
export const DEFAULT_MAX_SEEN_ALERT_IDS = 64;

export interface AlertPreviewItem {
  id: string;
  kind: AlertPreviewKind;
  actor: string;
  amount: number;
  tone: BannerTone;
}

export interface AlertPreviewQueueState {
  items: readonly AlertPreviewItem[];
  /** Bounded FIFO history of seen event IDs so dismissed or evicted alerts never replay. */
  seenIds: readonly string[];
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

export function createAlertPreviewQueue(
  initial: readonly AlertPreviewItem[] = [],
  maxVisible = DEFAULT_MAX_VISIBLE_ALERTS,
  maxSeen = DEFAULT_MAX_SEEN_ALERT_IDS,
): AlertPreviewQueueState {
  let state: AlertPreviewQueueState = { items: [], seenIds: [] };
  for (const item of initial) {
    state = enqueueAlertPreviewState(state, item, maxVisible, maxSeen);
  }
  return state;
}

/**
 * Enqueues a rehearsal alert while deduplicating against a bounded `seenIds`
 * history (so replaying a dismissed or capacity-evicted ID is still ignored).
 */
export function enqueueAlertPreviewState(
  state: AlertPreviewQueueState,
  next: AlertPreviewItem,
  maxVisible = DEFAULT_MAX_VISIBLE_ALERTS,
  maxSeen = DEFAULT_MAX_SEEN_ALERT_IDS,
): AlertPreviewQueueState {
  if (state.seenIds.includes(next.id)) {
    return state;
  }
  const visibleCap = Math.max(1, Math.floor(maxVisible));
  const seenCap = Math.max(visibleCap, Math.floor(maxSeen));
  const nextSeen = [...state.seenIds, next.id];
  const boundedSeen =
    nextSeen.length > seenCap ? nextSeen.slice(nextSeen.length - seenCap) : nextSeen;
  return {
    items: [next, ...state.items].slice(0, visibleCap),
    seenIds: boundedSeen,
  };
}

export function dismissAlertPreviewState(
  state: AlertPreviewQueueState,
  id: string,
): AlertPreviewQueueState {
  return {
    ...state,
    items: state.items.filter((item) => item.id !== id),
  };
}

export function clearVisibleAlertPreviewQueue(
  state: AlertPreviewQueueState,
): AlertPreviewQueueState {
  return {
    ...state,
    items: [],
  };
}
