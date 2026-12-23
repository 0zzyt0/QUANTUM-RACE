import type { GiveawayView, LiveBannerConfig, LiveBannerFormat, LiveBannerTone } from '../ipc';

export const LIVE_BANNER_FORMATS: readonly LiveBannerFormat[] = ['bar', 'card', 'hero', 'ticker'];
export const LIVE_BANNER_TONES: readonly LiveBannerTone[] = ['cyan', 'amber', 'violet', 'emerald'];

export const LIVE_BANNER_BOUNDS = {
  tagMaxLen: 36,
  titleMaxLen: 80,
  prizeLabelMaxLen: 120,
  subtitleMaxLen: 140,
  entryCommandMaxLen: 36,
} as const;

export type LiveBannerValidation =
  | { ok: true; config: LiveBannerConfig }
  | {
      ok: false;
      field: 'tag' | 'title' | 'prizeLabel' | 'subtitle' | 'entryCommand';
      reason: 'required' | 'tooLong';
      max?: number;
    };

export function createDefaultLiveBannerConfig(copy: {
  tag: string;
  title: string;
  prizeLabel: string;
  subtitle: string;
  entryCommand: string;
}): LiveBannerConfig {
  return {
    visible: true,
    format: 'bar',
    tone: 'cyan',
    transparentBg: false,
    hologram: true,
    tag: copy.tag,
    title: copy.title,
    prizeLabel: copy.prizeLabel,
    subtitle: copy.subtitle,
    entryCommand: copy.entryCommand,
    isPublic: false,
    closesAtMs: null,
  };
}

function sanitizeLine(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    out += code >= 32 && code !== 127 ? raw[i] : ' ';
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function validateLiveBannerConfig(draft: LiveBannerConfig): LiveBannerValidation {
  const tag = sanitizeLine(draft.tag);
  const title = sanitizeLine(draft.title);
  const prizeLabel = sanitizeLine(draft.prizeLabel);
  const subtitle = sanitizeLine(draft.subtitle);
  const entryCommand = sanitizeLine(draft.entryCommand);

  if (!title) {
    return { ok: false, field: 'title', reason: 'required' };
  }
  if (tag.length > LIVE_BANNER_BOUNDS.tagMaxLen) {
    return { ok: false, field: 'tag', reason: 'tooLong', max: LIVE_BANNER_BOUNDS.tagMaxLen };
  }
  if (title.length > LIVE_BANNER_BOUNDS.titleMaxLen) {
    return { ok: false, field: 'title', reason: 'tooLong', max: LIVE_BANNER_BOUNDS.titleMaxLen };
  }
  if (prizeLabel.length > LIVE_BANNER_BOUNDS.prizeLabelMaxLen) {
    return {
      ok: false,
      field: 'prizeLabel',
      reason: 'tooLong',
      max: LIVE_BANNER_BOUNDS.prizeLabelMaxLen,
    };
  }
  if (subtitle.length > LIVE_BANNER_BOUNDS.subtitleMaxLen) {
    return {
      ok: false,
      field: 'subtitle',
      reason: 'tooLong',
      max: LIVE_BANNER_BOUNDS.subtitleMaxLen,
    };
  }
  if (entryCommand.length > LIVE_BANNER_BOUNDS.entryCommandMaxLen) {
    return {
      ok: false,
      field: 'entryCommand',
      reason: 'tooLong',
      max: LIVE_BANNER_BOUNDS.entryCommandMaxLen,
    };
  }

  return {
    ok: true,
    config: {
      visible: Boolean(draft.visible),
      format: LIVE_BANNER_FORMATS.includes(draft.format) ? draft.format : 'bar',
      tone: LIVE_BANNER_TONES.includes(draft.tone) ? draft.tone : 'cyan',
      transparentBg: Boolean(draft.transparentBg),
      hologram: Boolean(draft.hologram),
      tag,
      title,
      prizeLabel,
      subtitle,
      entryCommand,
      isPublic: Boolean(draft.isPublic),
      closesAtMs:
        typeof draft.closesAtMs === 'number' &&
        Number.isFinite(draft.closesAtMs) &&
        draft.closesAtMs > 0
          ? Math.floor(draft.closesAtMs)
          : null,
    },
  };
}

/** Pulls active giveaway metadata into the banner draft while keeping visual choices intact. */
export function syncBannerFromGiveaway(
  current: LiveBannerConfig,
  giveaway: GiveawayView,
  labels: { publicTag: string; monthlyTag: string },
): LiveBannerConfig {
  const command = giveaway.isPublic ? giveaway.entryCommand : `${giveaway.entryCommand} N`;
  return {
    ...current,
    visible: true,
    tag: giveaway.isPublic ? labels.publicTag : labels.monthlyTag,
    title: giveaway.name.slice(0, LIVE_BANNER_BOUNDS.titleMaxLen),
    prizeLabel: giveaway.prizeLabel.slice(0, LIVE_BANNER_BOUNDS.prizeLabelMaxLen),
    entryCommand: command.slice(0, LIVE_BANNER_BOUNDS.entryCommandMaxLen),
    isPublic: giveaway.isPublic,
    closesAtMs: giveaway.state === 'open' ? giveaway.closesAtMs : null,
  };
}
