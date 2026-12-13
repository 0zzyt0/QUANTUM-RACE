/**
 * QR-043: giveaway announcement banner — template (cosmetic, owner-editable)
 * and the sanitized public state an OBS source may receive. Nothing here can
 * change the draw: prize text and dates come from the giveaway, not the template.
 *
 * Template v2 (owner spec 2026-12-07): text, image and visual customisation,
 * per-element visibility and presets. Every field has a default, so templates
 * saved by an earlier build still parse.
 */
import { z } from 'zod';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const pct = z.number().int().min(0).max(100);

export const BANNER_FONTS = ['orbitron', 'exo2', 'mono', 'system', 'serif'] as const;
export const BANNER_LAYOUTS = ['futuristic', 'clean', 'compact'] as const;
export const BANNER_FRAMES = ['brackets', 'hud', 'plain', 'none'] as const;
export const BANNER_IMAGE_SIDES = ['left', 'right', 'top', 'background'] as const;
export const BANNER_TEXT_POSITIONS = ['top', 'center', 'bottom'] as const;
export const BANNER_ANIMATIONS = ['fade', 'slide', 'hologram', 'none'] as const;

export const bannerTemplateSchema = z
  .object({
    layout: z.enum(BANNER_LAYOUTS).default('futuristic'),
    /** Headline shown on the banner (defaults to the giveaway name). */
    headline: z.string().trim().max(80).default(''),
    // --- text
    font: z.enum(BANNER_FONTS).default('orbitron'),
    /** Optional font installed on this PC; the preset is the fallback. Never a file. */
    customFont: z
      .string()
      .trim()
      .max(40)
      .regex(/^[A-Za-z0-9 _-]*$/)
      .default(''),
    titleSize: z.number().int().min(28).max(140).default(72),
    weight: z.union([z.literal(400), z.literal(500), z.literal(600), z.literal(700)]).default(700),
    textColor: hex.default('#E8F4FF'),
    align: z.enum(['left', 'center', 'right']).default('center'),
    textPosition: z.enum(BANNER_TEXT_POSITIONS).default('center'),
    letterSpacing: z.number().min(-2).max(20).default(0),
    outline: z.number().int().min(0).max(6).default(0),
    outlineColor: hex.default('#000000'),
    shadow: z.number().int().min(0).max(40).default(0),
    glow: z.number().int().min(0).max(60).default(24),
    // --- colours and frame
    accent: hex.default('#00D9FF'),
    secondary: hex.default('#8B5CF6'),
    background: hex.default('#050B14'),
    /** 0 = transparent card, 100 = solid. */
    backgroundOpacity: pct.default(82),
    gradient: pct.default(35),
    frame: z.enum(BANNER_FRAMES).default('brackets'),
    borderWidth: z.number().int().min(0).max(8).default(2),
    radius: z.number().int().min(0).max(40).default(6),
    hologram: z.boolean().default(true),
    lightEffects: z.boolean().default(true),
    // --- image
    imageSide: z.enum(BANNER_IMAGE_SIDES).default('left'),
    imageFit: z.enum(['cover', 'contain']).default('cover'),
    imageZoom: z.number().min(1).max(3).default(1),
    imageX: pct.default(50),
    imageY: pct.default(50),
    brightness: z.number().int().min(50).max(150).default(100),
    contrast: z.number().int().min(50).max(150).default(100),
    // --- visible elements
    showTitle: z.boolean().default(true),
    showImage: z.boolean().default(true),
    showPrize: z.boolean().default(true),
    showDescription: z.boolean().default(true),
    showValue: z.boolean().default(false),
    showDate: z.boolean().default(true),
    showTime: z.boolean().default(true),
    showCountdown: z.boolean().default(true),
    showParticipants: z.boolean().default(true),
    showTickets: z.boolean().default(true),
    showInstructions: z.boolean().default(true),
    showLogo: z.boolean().default(true),
    showBranding: z.boolean().default(true),
    // --- OBS entrance / exit
    animation: z.enum(BANNER_ANIMATIONS).default('hologram'),
    /** v1 field, kept so v1 templates parse; superseded by showParticipants/showTickets. */
    showTotals: z.boolean().optional(),
  })
  .strict();

export type BannerTemplate = z.output<typeof bannerTemplateSchema>;
export type BannerTemplateInput = z.input<typeof bannerTemplateSchema>;

export const DEFAULT_BANNER_TEMPLATE: BannerTemplate = bannerTemplateSchema.parse({});

/** Ready-made looks. «custom» is whatever the owner changes afterwards. */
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

const PRESET_VALUES: Record<BannerPreset, Partial<BannerTemplate>> = {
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

/** Apply a preset, keeping the owner's headline and element choices. */
export function applyBannerPreset(base: BannerTemplate, preset: BannerPreset): BannerTemplate {
  return bannerTemplateSchema.parse({ ...base, ...PRESET_VALUES[preset] });
}

/** Managed image name: SHA-256 of the bytes + checked extension. */
export const BANNER_IMAGE_ID_RE = /^[0-9a-f]{64}\.(png|jpg|webp)$/;

export type BannerPhase = 'scheduled' | 'open' | 'closed' | 'ready' | 'drawn' | 'cancelled';

/** When the OBS announcement appears (presentation only). */
export const bannerDisplaySchema = z
  .object({
    mode: z.enum(['permanent', 'temporary', 'periodic']).default('permanent'),
    /** temporary / periodic: seconds on screen each time. */
    seconds: z.number().int().min(5).max(600).default(20),
    /** periodic: minutes between two appearances. */
    everyMinutes: z.number().int().min(1).max(240).default(15),
  })
  .strict();
export type BannerDisplay = z.output<typeof bannerDisplaySchema>;

/** What the OBS banner source receives (sanitized, read-only). */
export interface BannerPublicState {
  type: 'banner';
  scope: 'banner';
  v: 1;
  serverNow: number;
  epoch: string;
  seq: number;
  visible: boolean;
  mode: 'production' | 'demo' | null;
  phase: BannerPhase | null;
  name: string;
  prize: string;
  description: string;
  value: string;
  instructions: string;
  entryCommands?: { reserve: string; release: string };
  timezone: string;
  opensAt: number | null;
  cutoffAt: number | null;
  drawAt: number | null;
  participants: number | null;
  totalTickets: string | null;
  /** Paths on the overlay server for the images, or null. */
  imagePath: string | null;
  logoPath: string | null;
  template: BannerTemplate;
}
