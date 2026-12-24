/**
 * SQP-081 — Shared v1-parity Giveaway Banner template schema, 7 presets, and
 * pure TypeScript validators (zero JSX, zero external URLs).
 *
 * Mirrors `packages/shared/src/banner.ts` (`bannerTemplateSchema`) and Rust's
 * `apps/suit-desktop/src-tauri/src/banner.rs` (`BannerTemplate`) 1-to-1.
 */

export const BANNER_FONTS = ['orbitron', 'exo2', 'mono', 'system', 'serif'] as const;
export type BannerFont = (typeof BANNER_FONTS)[number];

export const BANNER_LAYOUTS = ['futuristic', 'clean', 'compact'] as const;
export type BannerLayout = (typeof BANNER_LAYOUTS)[number];

export const BANNER_FRAMES = ['brackets', 'hud', 'plain', 'none'] as const;
export type BannerFrame = (typeof BANNER_FRAMES)[number];

export const BANNER_IMAGE_SIDES = ['left', 'right', 'top', 'background'] as const;
export type BannerImageSide = (typeof BANNER_IMAGE_SIDES)[number];

export const BANNER_IMAGE_FITS = ['cover', 'contain'] as const;
export type BannerImageFit = (typeof BANNER_IMAGE_FITS)[number];

export const BANNER_ALIGNS = ['left', 'center', 'right'] as const;
export type BannerAlign = (typeof BANNER_ALIGNS)[number];

export const BANNER_TEXT_POSITIONS = ['top', 'center', 'bottom'] as const;
export type BannerTextPosition = (typeof BANNER_TEXT_POSITIONS)[number];

export const BANNER_ANIMATIONS = ['fade', 'slide', 'hologram', 'none'] as const;
export type BannerAnimation = (typeof BANNER_ANIMATIONS)[number];

export const BANNER_WEIGHTS = [400, 500, 600, 700] as const;
export type BannerWeight = (typeof BANNER_WEIGHTS)[number];

export const BANNER_PRESETS = [
  'cinematic',
  'holographic',
  'mobiglas',
  'industrial',
  'gold',
  'neon',
  'minimal',
] as const;
export type BannerPreset = (typeof BANNER_PRESETS)[number];

export const BANNER_ELEMENT_KEYS = [
  'showTitle',
  'showImage',
  'showPrize',
  'showDescription',
  'showValue',
  'showDate',
  'showTime',
  'showCountdown',
  'showParticipants',
  'showTickets',
  'showInstructions',
  'showLogo',
  'showBranding',
] as const;
export type BannerElementKey = (typeof BANNER_ELEMENT_KEYS)[number];

/** Exact v1 managed image identifier: 64 lowercase hex chars + `.png`/`.jpg`/`.webp`. */
export const BANNER_IMAGE_ID_RE = /^[0-9a-f]{64}\.(png|jpg|webp)$/;

export const BANNER_HEX_RE = /^#[0-9a-fA-F]{6}$/;
export const BANNER_CUSTOM_FONT_RE = /^[A-Za-z0-9 _-]{0,40}$/;

export interface BannerTemplate {
  layout: BannerLayout;
  headline: string;
  // --- text
  font: BannerFont;
  customFont: string;
  titleSize: number;
  weight: BannerWeight;
  textColor: string;
  align: BannerAlign;
  textPosition: BannerTextPosition;
  letterSpacing: number;
  outline: number;
  outlineColor: string;
  shadow: number;
  glow: number;
  // --- colours and frame
  accent: string;
  secondary: string;
  background: string;
  backgroundOpacity: number;
  gradient: number;
  frame: BannerFrame;
  borderWidth: number;
  radius: number;
  hologram: boolean;
  lightEffects: boolean;
  // --- image
  imageSide: BannerImageSide;
  imageFit: BannerImageFit;
  imageZoom: number;
  imageX: number;
  imageY: number;
  brightness: number;
  contrast: number;
  // --- visible elements (13)
  showTitle: boolean;
  showImage: boolean;
  showPrize: boolean;
  showDescription: boolean;
  showValue: boolean;
  showDate: boolean;
  showTime: boolean;
  showCountdown: boolean;
  showParticipants: boolean;
  showTickets: boolean;
  showInstructions: boolean;
  showLogo: boolean;
  showBranding: boolean;
  // --- OBS entrance / exit
  animation: BannerAnimation;
  showTotals?: boolean;
}

export const DEFAULT_BANNER_TEMPLATE: BannerTemplate = {
  layout: 'futuristic',
  headline: '',
  font: 'orbitron',
  customFont: '',
  titleSize: 72,
  weight: 700,
  textColor: '#E8F4FF',
  align: 'center',
  textPosition: 'center',
  letterSpacing: 0,
  outline: 0,
  outlineColor: '#000000',
  shadow: 0,
  glow: 24,
  accent: '#00D9FF',
  secondary: '#8B5CF6',
  background: '#050B14',
  backgroundOpacity: 82,
  gradient: 35,
  frame: 'brackets',
  borderWidth: 2,
  radius: 6,
  hologram: true,
  lightEffects: true,
  imageSide: 'left',
  imageFit: 'cover',
  imageZoom: 1,
  imageX: 50,
  imageY: 50,
  brightness: 100,
  contrast: 100,
  showTitle: true,
  showImage: true,
  showPrize: true,
  showDescription: true,
  showValue: false,
  showDate: true,
  showTime: true,
  showCountdown: true,
  showParticipants: true,
  showTickets: true,
  showInstructions: true,
  showLogo: true,
  showBranding: true,
  animation: 'hologram',
};

export const BANNER_PRESET_VALUES: Record<BannerPreset, Partial<BannerTemplate>> = {
  cinematic: {
    layout: 'futuristic',
    font: 'orbitron',
    titleSize: 84,
    textColor: '#F4F1E8',
    accent: '#FFB547',
    secondary: '#FF6A3D',
    background: '#07070C',
    backgroundOpacity: 70,
    gradient: 70,
    frame: 'plain',
    borderWidth: 1,
    radius: 2,
    hologram: false,
    lightEffects: true,
    glow: 18,
    shadow: 18,
    letterSpacing: 2,
    imageSide: 'background',
    textPosition: 'bottom',
    align: 'left',
    animation: 'fade',
  },
  holographic: {
    layout: 'futuristic',
    font: 'orbitron',
    titleSize: 72,
    textColor: '#E8F4FF',
    accent: '#00D9FF',
    secondary: '#8B5CF6',
    background: '#050B14',
    backgroundOpacity: 78,
    gradient: 40,
    frame: 'brackets',
    borderWidth: 2,
    radius: 6,
    hologram: true,
    lightEffects: true,
    glow: 26,
    imageSide: 'left',
    textPosition: 'center',
    align: 'center',
    animation: 'hologram',
  },
  mobiglas: {
    layout: 'clean',
    font: 'exo2',
    titleSize: 64,
    textColor: '#DFF6FF',
    accent: '#2FE6C8',
    secondary: '#00D9FF',
    background: '#0B1626',
    backgroundOpacity: 66,
    gradient: 25,
    frame: 'hud',
    borderWidth: 1,
    radius: 14,
    hologram: true,
    lightEffects: false,
    glow: 10,
    letterSpacing: 1,
    imageSide: 'right',
    align: 'left',
    animation: 'slide',
  },
  industrial: {
    layout: 'clean',
    font: 'mono',
    titleSize: 60,
    weight: 600,
    textColor: '#E9E4DA',
    accent: '#FFAA00',
    secondary: '#5C6670',
    background: '#1A1C1F',
    backgroundOpacity: 92,
    gradient: 15,
    frame: 'plain',
    borderWidth: 4,
    radius: 0,
    hologram: false,
    lightEffects: false,
    glow: 0,
    shadow: 6,
    letterSpacing: 1,
    imageSide: 'left',
    align: 'left',
    animation: 'slide',
  },
  gold: {
    layout: 'futuristic',
    font: 'serif',
    titleSize: 76,
    weight: 700,
    textColor: '#FFF6DC',
    accent: '#E7B954',
    secondary: '#8A6420',
    background: '#120D04',
    backgroundOpacity: 86,
    gradient: 55,
    frame: 'brackets',
    borderWidth: 2,
    radius: 4,
    hologram: false,
    lightEffects: true,
    glow: 20,
    outline: 0,
    letterSpacing: 2,
    imageSide: 'left',
    align: 'center',
    animation: 'fade',
  },
  neon: {
    layout: 'futuristic',
    font: 'exo2',
    titleSize: 80,
    weight: 700,
    textColor: '#FFFFFF',
    accent: '#FF2BD6',
    secondary: '#00F0FF',
    background: '#0A0014',
    backgroundOpacity: 80,
    gradient: 60,
    frame: 'hud',
    borderWidth: 3,
    radius: 10,
    hologram: true,
    lightEffects: true,
    glow: 40,
    outline: 1,
    outlineColor: '#2A0033',
    imageSide: 'right',
    align: 'center',
    animation: 'hologram',
  },
  minimal: {
    layout: 'compact',
    font: 'system',
    titleSize: 56,
    weight: 600,
    textColor: '#FFFFFF',
    accent: '#00D9FF',
    secondary: '#FFFFFF',
    background: '#000000',
    backgroundOpacity: 60,
    gradient: 0,
    frame: 'none',
    borderWidth: 0,
    radius: 16,
    hologram: false,
    lightEffects: false,
    glow: 0,
    shadow: 8,
    letterSpacing: 0,
    imageSide: 'left',
    align: 'left',
    animation: 'fade',
  },
};

export const BANNER_FONT_STACKS: Record<BannerFont, string> = {
  orbitron: "'Orbitron', 'Exo 2', sans-serif",
  exo2: "'Exo 2', system-ui, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, monospace",
  system: "system-ui, 'Segoe UI', Roboto, sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
};

export function isBannerImageId(raw: string | null | undefined): raw is string {
  return typeof raw === 'string' && BANNER_IMAGE_ID_RE.test(raw);
}

export function bannerFontStack(t: Pick<BannerTemplate, 'font' | 'customFont'>): string {
  const custom = t.customFont.trim();
  const safeCustom =
    custom.length > 0 && custom.length <= 40 && BANNER_CUSTOM_FONT_RE.test(custom) ? custom : '';
  const base = BANNER_FONT_STACKS[t.font] ?? BANNER_FONT_STACKS.orbitron;
  return safeCustom ? `"${safeCustom}", ${base}` : base;
}

function clampInt(v: unknown, fallback: number, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, Math.round(v)));
}

function clampFloat(v: unknown, fallback: number, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
}

function pickHex(v: unknown, fallback: string): string {
  if (typeof v === 'string' && BANNER_HEX_RE.test(v.trim())) {
    return v.trim().toUpperCase();
  }
  return fallback;
}

function pickEnum<T extends string>(v: unknown, list: readonly T[], fallback: T): T {
  return typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : fallback;
}

function pickBool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

/** Normalizes any partial/legacy template into a validated `BannerTemplate`. */
export function normalizeBannerTemplate(raw?: Partial<BannerTemplate> | null): BannerTemplate {
  const src = raw ?? {};
  const d = DEFAULT_BANNER_TEMPLATE;
  const customFontRaw = typeof src.customFont === 'string' ? src.customFont.trim() : '';
  const customFont = customFontRaw.replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 40);
  const headline = typeof src.headline === 'string' ? src.headline.trim().slice(0, 80) : '';
  const weight: BannerWeight =
    src.weight === 400 || src.weight === 500 || src.weight === 600 || src.weight === 700
      ? src.weight
      : d.weight;

  return {
    layout: pickEnum(src.layout, BANNER_LAYOUTS, d.layout),
    headline,
    font: pickEnum(src.font, BANNER_FONTS, d.font),
    customFont,
    titleSize: clampInt(src.titleSize, d.titleSize, 28, 140),
    weight,
    textColor: pickHex(src.textColor, d.textColor),
    align: pickEnum(src.align, BANNER_ALIGNS, d.align),
    textPosition: pickEnum(src.textPosition, BANNER_TEXT_POSITIONS, d.textPosition),
    letterSpacing: clampFloat(src.letterSpacing, d.letterSpacing, -2, 20),
    outline: clampInt(src.outline, d.outline, 0, 6),
    outlineColor: pickHex(src.outlineColor, d.outlineColor),
    shadow: clampInt(src.shadow, d.shadow, 0, 40),
    glow: clampInt(src.glow, d.glow, 0, 60),
    accent: pickHex(src.accent, d.accent),
    secondary: pickHex(src.secondary, d.secondary),
    background: pickHex(src.background, d.background),
    backgroundOpacity: clampInt(src.backgroundOpacity, d.backgroundOpacity, 0, 100),
    gradient: clampInt(src.gradient, d.gradient, 0, 100),
    frame: pickEnum(src.frame, BANNER_FRAMES, d.frame),
    borderWidth: clampInt(src.borderWidth, d.borderWidth, 0, 8),
    radius: clampInt(src.radius, d.radius, 0, 40),
    hologram: pickBool(src.hologram, d.hologram),
    lightEffects: pickBool(src.lightEffects, d.lightEffects),
    imageSide: pickEnum(src.imageSide, BANNER_IMAGE_SIDES, d.imageSide),
    imageFit: pickEnum(src.imageFit, BANNER_IMAGE_FITS, d.imageFit),
    imageZoom: clampFloat(src.imageZoom, d.imageZoom, 1, 3),
    imageX: clampInt(src.imageX, d.imageX, 0, 100),
    imageY: clampInt(src.imageY, d.imageY, 0, 100),
    brightness: clampInt(src.brightness, d.brightness, 50, 150),
    contrast: clampInt(src.contrast, d.contrast, 50, 150),
    showTitle: pickBool(src.showTitle, d.showTitle),
    showImage: pickBool(src.showImage, d.showImage),
    showPrize: pickBool(src.showPrize, d.showPrize),
    showDescription: pickBool(src.showDescription, d.showDescription),
    showValue: pickBool(src.showValue, d.showValue),
    showDate: pickBool(src.showDate, d.showDate),
    showTime: pickBool(src.showTime, d.showTime),
    showCountdown: pickBool(src.showCountdown, d.showCountdown),
    showParticipants: pickBool(src.showParticipants, d.showParticipants),
    showTickets: pickBool(src.showTickets, d.showTickets),
    showInstructions: pickBool(src.showInstructions, d.showInstructions),
    showLogo: pickBool(src.showLogo, d.showLogo),
    showBranding: pickBool(src.showBranding, d.showBranding),
    animation: pickEnum(src.animation, BANNER_ANIMATIONS, d.animation),
    ...(typeof src.showTotals === 'boolean' ? { showTotals: src.showTotals } : {}),
  };
}

/** Applies a v1 preset while preserving the streamer's headline and element toggles. */
export function applyBannerPreset(base: BannerTemplate, preset: BannerPreset): BannerTemplate {
  return normalizeBannerTemplate({ ...base, ...BANNER_PRESET_VALUES[preset] });
}

/** Formats countdown remaining milliseconds as `"3 d 04:12:05"` or `"04:12:05"`. */
export function formatBannerCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86_400);
  const hh = String(Math.floor((s % 86_400) / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return d > 0 ? `${d} d ${hh}:${mm}:${ss}` : `${hh}:${mm}:${ss}`;
}
