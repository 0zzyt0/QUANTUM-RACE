import {
  DEFAULT_BANNER_TEMPLATE,
  isBannerImageId,
  normalizeBannerTemplate,
  type BannerTemplate,
} from '@quantum-race/suit-renderers/banner-template';
import type {
  GiveawayView,
  IpcError,
  LiveBannerConfig,
  LiveBannerFormat,
  LiveBannerTone,
} from '../ipc';

export const LIVE_BANNER_FORMATS: readonly LiveBannerFormat[] = ['bar', 'card', 'hero', 'ticker'];
export const LIVE_BANNER_TONES: readonly LiveBannerTone[] = ['cyan', 'amber', 'violet', 'emerald'];

export const LIVE_BANNER_BOUNDS = {
  tagMaxLen: 36,
  titleMaxLen: 80,
  prizeLabelMaxLen: 120,
  prizeValueMaxLen: 60,
  subtitleMaxLen: 240,
  entryCommandMaxLen: 36,
  templateNameMaxLen: 40,
} as const;

export type LiveBannerValidation =
  | { ok: true; config: LiveBannerConfig }
  | {
      ok: false;
      field: 'tag' | 'title' | 'prizeLabel' | 'prizeValue' | 'subtitle' | 'entryCommand';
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
    prizeValue: '',
    drawAtMs: null,
    participantCount: null,
    totalTickets: null,
    prizeImage: null,
    logoImage: null,
    template: { ...DEFAULT_BANNER_TEMPLATE },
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

export function resolveBannerTemplate(config: LiveBannerConfig): BannerTemplate {
  return normalizeBannerTemplate(config.template);
}

export function validateLiveBannerConfig(draft: LiveBannerConfig): LiveBannerValidation {
  const tag = sanitizeLine(draft.tag);
  const title = sanitizeLine(draft.title);
  const prizeLabel = sanitizeLine(draft.prizeLabel);
  const prizeValue = sanitizeLine(draft.prizeValue ?? '');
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
  if (prizeValue.length > LIVE_BANNER_BOUNDS.prizeValueMaxLen) {
    return {
      ok: false,
      field: 'prizeValue',
      reason: 'tooLong',
      max: LIVE_BANNER_BOUNDS.prizeValueMaxLen,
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

  const template = normalizeBannerTemplate({
    ...(draft.template ?? DEFAULT_BANNER_TEMPLATE),
    hologram: draft.template ? draft.template.hologram : Boolean(draft.hologram),
  });
  const prizeImage = isBannerImageId(draft.prizeImage) ? draft.prizeImage : null;
  const logoImage = isBannerImageId(draft.logoImage) ? draft.logoImage : null;

  return {
    ok: true,
    config: {
      visible: Boolean(draft.visible),
      format: LIVE_BANNER_FORMATS.includes(draft.format) ? draft.format : 'bar',
      tone: LIVE_BANNER_TONES.includes(draft.tone) ? draft.tone : 'cyan',
      transparentBg: template.backgroundOpacity === 0 || Boolean(draft.transparentBg),
      hologram: template.hologram,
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
      prizeValue,
      drawAtMs:
        typeof draft.drawAtMs === 'number' && Number.isFinite(draft.drawAtMs) && draft.drawAtMs > 0
          ? Math.floor(draft.drawAtMs)
          : null,
      participantCount:
        typeof draft.participantCount === 'number' &&
        Number.isFinite(draft.participantCount) &&
        draft.participantCount >= 0
          ? Math.floor(draft.participantCount)
          : null,
      totalTickets:
        typeof draft.totalTickets === 'number' &&
        Number.isFinite(draft.totalTickets) &&
        draft.totalTickets >= 0
          ? Math.floor(draft.totalTickets)
          : null,
      prizeImage,
      logoImage,
      template,
    },
  };
}

/** Pulls active giveaway metadata into the banner draft while keeping visual & image choices intact. */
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
    participantCount: giveaway.participantCount,
    totalTickets: giveaway.totalWeight,
  };
}

/** Maps Rust `banner_pick_image` IPC error codes into actionable i18n keys. */
export function mapBannerImageErrorKey(err: IpcError): string {
  const details =
    err.details && typeof err.details === 'object'
      ? (err.details as Record<string, unknown>)
      : null;
  switch (details?.bannerImage) {
    case 'TOO_LARGE':
      return 'giveawayHub.banner.errors.imageTooLarge';
    case 'UNSUPPORTED_FORMAT':
      return 'giveawayHub.banner.errors.imageFormat';
    case 'INVALID_DIMENSIONS':
      return 'giveawayHub.banner.errors.imageDimensions';
    default:
      return 'giveawayHub.banner.errors.imagePickFailed';
  }
}
