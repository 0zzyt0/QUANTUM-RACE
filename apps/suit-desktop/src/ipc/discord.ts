import { invoke } from './core';

export interface DiscordFlags {
  giveawayCreated: boolean;
  giveawayWinner: boolean;
  streamLive: boolean;
}

export interface DiscordDeliveryOutcome {
  delivered: boolean;
  simulated: boolean;
  statusCode: number | null;
  message: string;
  atMs: number;
}

export interface DiscordStatus {
  environment: 'demo' | 'production';
  vaultSupported: boolean;
  configured: boolean;
  maskedWebhook: string | null;
  flags: DiscordFlags;
  sendingEnabled: boolean;
  lastDelivery: DiscordDeliveryOutcome | null;
  lastError: string | null;
}

export const discordIpc = {
  getStatus: () => invoke<DiscordStatus>('discord_get_status'),
  saveWebhook: (webhookUrl: string) =>
    invoke<DiscordStatus>('discord_save_webhook', { webhookUrl }),
  deleteWebhook: () => invoke<DiscordStatus>('discord_delete_webhook'),
  setFlags: (flags: DiscordFlags) => invoke<DiscordStatus>('discord_set_flags', { flags }),
  sendTest: () => invoke<DiscordDeliveryOutcome>('discord_send_test'),
};
