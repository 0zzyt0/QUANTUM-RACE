import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';
import {
  DEFAULT_OVERLAY_PORT,
  SessionHub,
  startOverlayServer,
  type OverlayServer,
  type ReleasedEvent,
} from '@quantum-race/overlay-server';
import type { OverlayInfoDto } from '../shared/ipc.js';

interface OverlayConfig {
  token: string;
  port: number;
}

/**
 * Owns the shared race session and the localhost OBS server (QR-017, ADR-0009).
 * The access key lives in the app's data folder (owner-only file mode where the
 * OS supports it) and is never logged.
 */
export class OverlayRuntime {
  readonly hub: SessionHub;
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
        const c = JSON.parse(readFileSync(this.configFile, 'utf8')) as Partial<OverlayConfig>;
        if (typeof c.token === 'string' && c.token.length >= 32) {
          const port = Number.isInteger(c.port) ? (c.port as number) : DEFAULT_OVERLAY_PORT;
          return { token: c.token, port };
        }
      }
    } catch {
      /* regenerate below */
    }
    return this.saveConfig({
      token: randomBytes(32).toString('base64url'),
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
    try {
      this.server = await startOverlayServer({
        hub: this.hub,
        token: this.config.token,
        staticDir: OverlayRuntime.staticDir(),
        port: this.config.port,
      });
      this.error = null;
    } catch (e) {
      // The app keeps working without OBS (e.g. port taken); the OBS page shows why.
      this.server = null;
      this.error =
        e instanceof Error ? e.message.replaceAll(this.config.token, '***') : 'unknown error';
    }
  }

  async stop(): Promise<void> {
    this.hub.stop();
    await this.server?.close();
    this.server = null;
  }

  /** New access key: every OBS source must be updated with the new URL. */
  async rotateToken(): Promise<OverlayInfoDto> {
    this.config = this.saveConfig({ ...this.config, token: randomBytes(32).toString('base64url') });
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
      token: this.config.token,
    };
  }
}
