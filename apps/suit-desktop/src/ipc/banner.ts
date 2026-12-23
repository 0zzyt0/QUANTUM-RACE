/** SQP-068. Live OBS Giveaway Banner config persisted per profile and pushed to `/overlay/banner`. */
import { invoke } from './core';

export type LiveBannerFormat = 'bar' | 'card' | 'hero' | 'ticker';
export type LiveBannerTone = 'cyan' | 'amber' | 'violet' | 'emerald';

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
}

export const bannerIpc = {
  getConfig: () => invoke<LiveBannerConfig>('banner_get_config'),
  saveConfig: (config: LiveBannerConfig) =>
    invoke<LiveBannerConfig>('banner_save_config', { config }),
};
