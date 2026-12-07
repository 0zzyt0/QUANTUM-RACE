import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';
import {
  CoinHub,
  DEFAULT_OVERLAY_PORT,
  SessionHub,
  startOverlayServer,
  type OverlayServer,
  type ReleasedEvent,
} from '@quantum-race/overlay-server';
import type { OverlayInfoDto } from '../shared/ipc.js';

interface OverlayConfig {
  /** Trusted OBS race source: receives the race input (including the winner). */
  raceToken: string;
  /** HUD-only sources: redacted live state and released events only. */
  hudToken: string;
  /** QR-042 Heads or Tails source: sanitized coin aggregates only. */
  coinToken: string;
  port: number;
}

const newToken = () => randomBytes(32).toString('base64url');
const isKey = (k: unknown): k is string => typeof k === 'string' && k.length >= 32;

/**
 * Owns the shared race session and the localhost OBS server (QR-017, ADR-0009).
 * The access keys live in the app's data folder (owner-only file mode where the
 * OS supports it) and are never logged.
 */
export class OverlayRuntime {
  readonly hub: SessionHub;
  readonly coin = new CoinHub();
  private coinTimer: NodeJS.Timeout | null = null;
  private server: OverlayServer | null = null;
  private error: string | null = null;
  private config: OverlayConfig;

  constructor(
    private readonly dataDir: string,
    onEvent?: (e: ReleasedEvent) => void,
  ) {
    this.hub = new SessionHub({ onEvent });
    this.config = this.loadConfig();
  }

  private get configFile(): string {
    return join(this.dataDir, 'overlay.json');
  }

  private loadConfig(): OverlayConfig {
    try {
      if (existsSync(this.configFile)) {
        const c = JSON.parse(readFileSync(this.configFile, 'utf8')) as Partial<OverlayConfig> & {
          token?: unknown;
        };
        const port = Number.isInteger(c.port) ? (c.port as number) : DEFAULT_OVERLAY_PORT;
        if (isKey(c.raceToken) && isKey(c.hudToken) && c.raceToken !== c.hudToken) {
          const ok =
            isKey(c.coinToken) && c.coinToken !== c.raceToken && c.coinToken !== c.hudToken;
          if (ok)
            return { raceToken: c.raceToken, hudToken: c.hudToken, coinToken: c.coinToken!, port };
          // File from before QR-042: keep the race/HUD keys, add a coin key.
          return this.saveConfig({
            raceToken: c.raceToken,
            hudToken: c.hudToken,
            coinToken: newToken(),
            port,
          });
        }
        // Single-key file from an earlier build: keep it for the race source, add the others.
        if (isKey(c.token))
          return this.saveConfig({
            raceToken: c.token,
            hudToken: newToken(),
            coinToken: newToken(),
            port,
          });
      }
    } catch {
      /* regenerate below */
    }
    return this.saveConfig({
      raceToken: newToken(),
      hudToken: newToken(),
      coinToken: newToken(),
      port: DEFAULT_OVERLAY_PORT,
    });
  }

  private saveConfig(c: OverlayConfig): OverlayConfig {
    writeFileSync(this.configFile, JSON.stringify(c), { mode: 0o600 });
    try {
      chmodSync(this.configFile, 0o600);
    } catch {
      /* not supported on every file system */
    }
    return c;
  }

  /** Where the built overlay app lives (packaged resources or the workspace build). */
  static staticDir(): string {
    return app.isPackaged
      ? join(process.resourcesPath, 'overlay')
      : join(app.getAppPath(), '..', 'overlay', 'dist');
  }

  async start(): Promise<void> {
    this.hub.start();
    if (!this.coinTimer) {
      // Phase changes (end of the 10-second spin, end of the result) go out on time.
      this.coinTimer = setInterval(() => this.coin.tick(), 250);
      this.coinTimer.unref?.();
    }
    try {
      this.server = await startOverlayServer({
        hub: this.hub,
        coin: this.coin,
        tokens: {
          race: this.config.raceToken,
          hud: this.config.hudToken,
          coin: this.config.coinToken,
        },
        staticDir: OverlayRuntime.staticDir(),
        port: this.config.port,
      });
      this.error = null;
    } catch (e) {
      // The app keeps working without OBS (e.g. port taken); the OBS page shows why.
      this.server = null;
      this.error =
        e instanceof Error
          ? e.message
              .replaceAll(this.config.raceToken, '***')
              .replaceAll(this.config.hudToken, '***')
              .replaceAll(this.config.coinToken, '***')
          : 'unknown error';
    }
  }

  async stop(): Promise<void> {
    this.hub.stop();
    if (this.coinTimer) clearInterval(this.coinTimer);
    this.coinTimer = null;
    await this.server?.close();
    this.server = null;
  }

  /** New access keys: every OBS source must be updated with the new URLs. */
  async rotateToken(): Promise<OverlayInfoDto> {
    this.config = this.saveConfig({
      ...this.config,
      raceToken: newToken(),
      hudToken: newToken(),
      coinToken: newToken(),
    });
    await this.server?.close();
    this.server = null;
    await this.start();
    return this.info();
  }

  info(): OverlayInfoDto {
    const port = this.server?.port ?? this.config.port;
    return {
      running: this.server !== null,
      error: this.error,
      port,
      baseUrl: `http://127.0.0.1:${port}`,
      raceToken: this.config.raceToken,
      hudToken: this.config.hudToken,
      coinToken: this.config.coinToken,
      coinClients: this.coin.clientCount(),
    };
  }
}
