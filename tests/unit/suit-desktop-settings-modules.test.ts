import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AUDIO_BUS_ORDER,
  AUDIO_CUES,
  applyDiscordWebhookPreviewSave,
  audioBadgeKind,
  backupBadgeKind,
  checkRestoreEligibility,
  clampAudioLevel,
  clampDuckingDb,
  createAudioPreviewState,
  createBackupPreviewState,
  createDiscordPreviewState,
  discordBadgeKind,
  formatBusDb,
  isRestoreConfirmationPhraseValid,
  isValidDiscordWebhookUrl,
  maskDiscordWebhookUrl,
} from '../../apps/suit-desktop/src/components/settingsModulesModels';

describe('SQP-022 Audio Mixer, Discord & Backup/Restore settings models', () => {
  describe('Audio Mixer model', () => {
    it('clamps bus levels (0..100) and NOVA ducking (-24..0 dB) safely', () => {
      expect(clampAudioLevel(-10)).toBe(0);
      expect(clampAudioLevel(140)).toBe(100);
      expect(clampAudioLevel(63.6)).toBe(64);
      expect(clampAudioLevel(Number.NaN)).toBe(0);

      expect(clampDuckingDb(-40)).toBe(-24);
      expect(clampDuckingDb(6)).toBe(0);
      expect(clampDuckingDb(-11.7)).toBe(-12);
      expect(clampDuckingDb(Number.POSITIVE_INFINITY)).toBe(-12);
    });

    it('formats decibel readouts accurately and reports -∞ dB when muted or zero', () => {
      expect(formatBusDb(100, false)).toBe('0.0 dB');
      expect(formatBusDb(50, false)).toBe('-6.0 dB');
      expect(formatBusDb(0, false)).toBe('-∞ dB');
      expect(formatBusDb(85, true)).toBe('-∞ dB');
    });

    it('builds deterministic preview scenarios across all 4 buses and 5 cues', () => {
      expect(AUDIO_BUS_ORDER).toEqual(['master', 'music', 'sfx', 'voice']);
      expect(AUDIO_CUES).toHaveLength(5);

      const ready = createAudioPreviewState('ready');
      expect(ready.previewMode).toBe(true);
      expect(ready.buses.master.muted).toBe(false);
      expect(audioBadgeKind(ready.status)).toBe('online');

      const ducking = createAudioPreviewState('ducking');
      expect(ducking.novaDuckingEnabled).toBe(true);
      expect(ducking.activeCue).toBe('sub_alert');
      expect(audioBadgeKind(ducking.status)).toBe('online');

      const muted = createAudioPreviewState('muted');
      expect(muted.buses.master.muted).toBe(true);
      expect(audioBadgeKind(muted.status)).toBe('standby');

      const err = createAudioPreviewState('error');
      expect(err.errorKey).toBe('settingsModules.audio.errors.engineNotConnected');
      expect(audioBadgeKind(err.status)).toBe('error');
    });
  });

  describe('Discord Announcements & Webhook Masking model', () => {
    const validWebhook =
      'https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';

    it('accepts only strict HTTPS Discord webhook URLs', () => {
      expect(isValidDiscordWebhookUrl(validWebhook)).toBe(true);
      expect(
        isValidDiscordWebhookUrl(
          'https://discordapp.com/api/webhooks/987654321098765432/token_value_1234567890_ok',
        ),
      ).toBe(true);
      expect(isValidDiscordWebhookUrl(validWebhook.replace('https://', 'http://'))).toBe(false);
      expect(
        isValidDiscordWebhookUrl(
          'https://evil.example/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz',
        ),
      ).toBe(false);
      expect(isValidDiscordWebhookUrl('https://discord.com/api/webhooks/123/short')).toBe(false);
      expect(isValidDiscordWebhookUrl('')).toBe(false);
    });

    it('masks webhook secret tokens and fully redacts unrecognized strings', () => {
      expect(maskDiscordWebhookUrl(validWebhook)).toBe(
        'https://discord.com/api/webhooks/123456789012345678/••••••••',
      );
      expect(maskDiscordWebhookUrl(validWebhook)).not.toContain('AbCdEfGh');
      expect(maskDiscordWebhookUrl('raw-secret-token-should-never-echo')).toBe('••••••••');
      expect(maskDiscordWebhookUrl(null)).toBe('—');
      expect(maskDiscordWebhookUrl('   ')).toBe('—');
    });

    it('discards raw webhook tokens on rehearsal save and never retains them in renderer state', () => {
      const syntheticMarker = 'SYNTHETIC_TOKEN_MARKER_DO_NOT_RETAIN_9999';
      const pasted = `https://discord.com/api/webhooks/987654321098765432/${syntheticMarker}`;

      const empty = createDiscordPreviewState('empty');
      expect(empty.configured).toBe(false);
      expect(empty.maskedWebhook).toBeNull();

      const saved = applyDiscordWebhookPreviewSave(empty, pasted);
      expect(saved.ok).toBe(true);
      if (saved.ok) {
        expect(saved.nextState.configured).toBe(true);
        expect(saved.nextState.maskedWebhook).toBe(
          'https://discord.com/api/webhooks/987654321098765432/••••••••',
        );
        expect(JSON.stringify(saved.nextState)).not.toContain(syntheticMarker);
      }

      // Invalid URLs fail cleanly without altering state.
      expect(applyDiscordWebhookPreviewSave(empty, 'http://discord.com/api/webhooks/1/x')).toEqual({
        ok: false,
        errorKey: 'settingsModules.discord.errors.invalidWebhook',
      });

      // Scenario fixtures themselves never store unmasked secret tokens either.
      const configured = createDiscordPreviewState('configured');
      expect(configured.configured).toBe(true);
      expect(configured.maskedWebhook).toMatch(/\/••••••••$/);
    });

    it('maps Discord scenarios to deterministic states and LED badges', () => {
      expect(discordBadgeKind(createDiscordPreviewState('empty').status)).toBe('offline');
      expect(discordBadgeKind(createDiscordPreviewState('configured').status)).toBe('online');
      expect(discordBadgeKind(createDiscordPreviewState('sending').status)).toBe('standby');
      const sent = createDiscordPreviewState('sent');
      expect(discordBadgeKind(sent.status)).toBe('online');
      expect(sent.lastReceiptId).toBe('preview-msg-8841');
      const err = createDiscordPreviewState('error');
      expect(discordBadgeKind(err.status)).toBe('error');
      expect(err.errorKey).toBe('settingsModules.discord.errors.engineNotConnected');
    });

    it('SQP-060: wires DiscordControlPanel to real discordIpc with profile awareness and draft-only reveal', () => {
      const root = resolve(import.meta.dirname, '..', '..');
      const settingsSrc = readFileSync(
        resolve(root, 'apps/suit-desktop/src/pages/SettingsPage.tsx'),
        'utf8',
      );
      const panelSrc = readFileSync(
        resolve(root, 'apps/suit-desktop/src/components/DiscordControlPanel.tsx'),
        'utf8',
      );

      expect(settingsSrc).toContain('<DiscordControlPanel appStatus={status} />');
      expect(panelSrc).toContain('discordIpc.getStatus()');
      expect(panelSrc).toContain('discordIpc.saveWebhook(');
      expect(panelSrc).toContain('discordIpc.deleteWebhook()');
      expect(panelSrc).toContain('discordIpc.setFlags(');
      expect(panelSrc).toContain('discordIpc.sendTest()');
      // Never mounts with fake preview/configured webhook state
      expect(panelSrc).not.toContain('createDiscordPreviewState');
      expect(panelSrc).not.toContain('applyDiscordWebhookPreviewSave');
      // PR #108 invariant: Reveal stays strictly disabled when unsaved draft is empty
      expect(panelSrc).toContain('disabled={!webhookInput}');
      expect(panelSrc).toContain('data-masked="true"');
    });
  });

  describe('Backup & Restore safety model', () => {
    it('blocks cross-profile restores and unverified checksums before modal confirmation', () => {
      const ready = createBackupPreviewState('ready', 'demo');
      expect(ready.snapshots).toHaveLength(3);

      const [sameVerified, sameUnverified, otherProfile] = ready.snapshots;
      if (!sameVerified || !sameUnverified || !otherProfile) {
        throw new Error('Expected 3 demo preview snapshots');
      }
      expect(checkRestoreEligibility(sameVerified, 'demo')).toEqual({ allowed: true });
      expect(checkRestoreEligibility(sameUnverified, 'demo')).toEqual({
        allowed: false,
        reasonKey: 'settingsModules.backup.errors.unverifiedChecksum',
      });
      expect(checkRestoreEligibility(otherProfile, 'demo')).toEqual({
        allowed: false,
        reasonKey: 'settingsModules.backup.errors.profileMismatch',
      });

      // Production profile mirrors the exact same isolation invariant.
      const prodReady = createBackupPreviewState('ready', 'production');
      const prodSame = prodReady.snapshots[0];
      const prodOther = prodReady.snapshots[2];
      if (!prodSame || !prodOther) {
        throw new Error('Expected production preview snapshots');
      }
      expect(checkRestoreEligibility(prodSame, 'production')).toEqual({
        allowed: true,
      });
      expect(checkRestoreEligibility(prodOther, 'production')).toEqual({
        allowed: false,
        reasonKey: 'settingsModules.backup.errors.profileMismatch',
      });
    });

    it('requires an explicit RESTORE or RESTAURAR confirmation phrase', () => {
      expect(isRestoreConfirmationPhraseValid('RESTORE')).toBe(true);
      expect(isRestoreConfirmationPhraseValid('  restaurar  ')).toBe(true);
      expect(isRestoreConfirmationPhraseValid('yes')).toBe(false);
      expect(isRestoreConfirmationPhraseValid('')).toBe(false);
    });

    it('maps backup scenarios to deterministic snapshots and LED badges', () => {
      const empty = createBackupPreviewState('empty', 'demo');
      expect(empty.snapshots).toHaveLength(0);
      expect(backupBadgeKind(empty.status)).toBe('offline');
      expect(backupBadgeKind(createBackupPreviewState('ready', 'demo').status)).toBe('online');
      expect(backupBadgeKind(createBackupPreviewState('creating', 'demo').status)).toBe('standby');
      expect(backupBadgeKind(createBackupPreviewState('verifying', 'demo').status)).toBe('standby');
      const err = createBackupPreviewState('error', 'demo');
      expect(backupBadgeKind(err.status)).toBe('error');
      expect(err.errorKey).toBe('settingsModules.backup.errors.engineNotConnected');
    });

    it('SQP-066: wires BackupRestorePanel to real backupIpc without invented preview snapshots', () => {
      const root = resolve(import.meta.dirname, '..', '..');
      const panelSrc = readFileSync(
        resolve(root, 'apps/suit-desktop/src/components/BackupRestorePanel.tsx'),
        'utf8',
      );

      expect(panelSrc).toContain('backupIpc.list()');
      expect(panelSrc).toContain('backupIpc.create()');
      expect(panelSrc).toContain('backupIpc.scheduleRestore(');
      expect(panelSrc).toContain('backupIpc.cancelRestore()');
      expect(panelSrc).toContain('backupIpc.exportSqlite(');
      expect(panelSrc).toContain('backupIpc.exportJson()');
      expect(panelSrc).toContain('backupIpc.restartApp()');
      expect(panelSrc).not.toContain('createBackupPreviewState');
      expect(panelSrc).not.toContain('previewBadge');
    });
  });
});
