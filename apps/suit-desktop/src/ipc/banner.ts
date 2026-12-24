/**
 * SQP-068 + SQP-081 — Live OBS Giveaway Banner IPC contract.
 * Persists banner config, managed prize/logo images, and named saved templates
 * per profile in Rust and publishes live snapshots to `/overlay/banner`.
 */
import type { BannerTemplate } from '@quantum-race/suit-renderers/banner-template';
import { invoke } from './core';

export type LiveBannerFormat = 'bar' | 'card' | 'hero' | 'ticker';
export type LiveBannerTone = 'cyan' | 'amber' | 'violet' | 'emerald';
export type BannerImageSlot = 'prize' | 'logo';

export interface LiveBannerConfig {
  visible: boolean;
  format: LiveBannerFormat;
  tone: LiveBannerTone;
  transparentBg: boolean;
  hologram: boolean;
  tag: string;
  title: string;
  prizeLabel: string;
  subtitle: string;
  entryCommand: string;
  isPublic: boolean;
  closesAtMs: number | null;
  prizeValue?: string;
  drawAtMs?: number | null;
  participantCount?: number | null;
  totalTickets?: number | null;
  prizeImage?: string | null;
  logoImage?: string | null;
  template?: BannerTemplate;
}

export interface PickedBannerImage {
  slot: BannerImageSlot;
  id: string;
  dataUrl: string;
  width: number;
  height: number;
  bytes: number;
}

export interface SavedBannerTemplate {
  id: string;
  name: string;
  template: BannerTemplate;
  updatedAtMs: number;
}

export const bannerIpc = {
  getConfig: () => invoke<LiveBannerConfig>('banner_get_config'),
  saveConfig: (config: LiveBannerConfig) =>
    invoke<LiveBannerConfig>('banner_save_config', { config }),
  pickImage: (slot: BannerImageSlot) =>
    invoke<PickedBannerImage | null>('banner_pick_image', { slot }),
  getImagePreview: (id: string) => invoke<string | null>('banner_get_image_preview', { id }),
  listTemplates: () => invoke<SavedBannerTemplate[]>('banner_list_templates'),
  saveTemplate: (input: { id?: string | null; name: string; template: BannerTemplate }) =>
    invoke<SavedBannerTemplate[]>('banner_save_template', {
      id: input.id ?? null,
      name: input.name,
      template: input.template,
    }),
  deleteTemplate: (id: string) => invoke<SavedBannerTemplate[]>('banner_delete_template', { id }),
};
