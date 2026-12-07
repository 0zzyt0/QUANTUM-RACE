/**
 * QR-043: giveaway announcement banner — template (cosmetic, owner-editable)
 * and the sanitized public state an OBS source may receive. Nothing here can
 * change the draw: prize text and dates come from the season, not the template.
 */
import { z } from 'zod';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const BANNER_FONTS = ['orbitron', 'exo2', 'mono', 'system'] as const;
export const BANNER_LAYOUTS = ['futuristic', 'clean', 'compact'] as const;

export const bannerTemplateSchema = z
  .object({
    layout: z.enum(BANNER_LAYOUTS),
    /** Headline shown on the banner (defaults to the giveaway name). */
    headline: z.string().trim().max(80),
    font: z.enum(BANNER_FONTS),
    /** Optional font installed on this PC; the preset is the fallback. Never a file. */
    customFont: z
      .string()
      .trim()
      .max(40)
      .regex(/^[A-Za-z0-9 _-]*$/),
    titleSize: z.number().int().min(28).max(140),
    weight: z.union([z.literal(400), z.literal(500), z.literal(600), z.literal(700)]),
    textColor: hex,
    accent: hex,
    background: hex,
    /** 0 = transparent card, 100 = solid. */
    backgroundOpacity: z.number().int().min(0).max(100),
    align: z.enum(['left', 'center']),
    imageFit: z.enum(['cover', 'contain']),
    showCountdown: z.boolean(),
    showTotals: z.boolean(),
    showInstructions: z.boolean(),
  })
  .strict();

export type BannerTemplate = z.infer<typeof bannerTemplateSchema>;

export const DEFAULT_BANNER_TEMPLATE: BannerTemplate = {
  layout: 'futuristic',
  headline: '',
  font: 'orbitron',
  customFont: '',
  titleSize: 72,
  weight: 700,
  textColor: '#E8F4FF',
  accent: '#00D9FF',
  background: '#050B14',
  backgroundOpacity: 82,
  align: 'center',
  imageFit: 'cover',
  showCountdown: true,
  showTotals: true,
  showInstructions: true,
};

/** Managed image name: SHA-256 of the bytes + checked extension. */
export const BANNER_IMAGE_ID_RE = /^[0-9a-f]{64}\.(png|jpg|webp)$/;

export type BannerPhase = 'open' | 'closed' | 'ready' | 'drawn' | 'cancelled';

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
  timezone: string;
  cutoffAt: number | null;
  drawAt: number | null;
  participants: number | null;
  totalTickets: string | null;
  /** Path on the overlay server for the image, or null. */
  imagePath: string | null;
  template: BannerTemplate;
}
