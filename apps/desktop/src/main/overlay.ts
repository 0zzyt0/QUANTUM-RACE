import { appNow } from './clock.js';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';
import {
  BannerHub,
  QuizHub,
  LeaderboardHub,
  SubAlertHub,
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
  /** QR-043 giveaway banner source: sanitized public giveaway info only. */
  bannerToken: string;
  /** QR-027 STAR CITIZEN QUIZ! source: sanitized public quiz state only. */
  quizToken: string;
  /** QR-054 leaderboard source: names and numbers only. */
  boardToken: string;
  /** QR-055 sub/gift alerts source. */
  alertToken: string;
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
  readonly banner = new BannerHub();
  /** Quiz times are on the app clock (QR-027 re-review L2). */
  readonly quiz = new QuizHub(appNow);
  readonly leaderboard = new LeaderboardHub(appNow);
  readonly subalerts = new SubAlertHub(appNow);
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
        // Keep every valid, distinct key; add the ones an older build did not have
        // (single-key file → race key; before QR-042 → coin; before QR-043 → banner).
        const used = new Set<string>();
        const keep = (k: unknown): string | null => {
          if (!isKey(k) || used.has(k)) return null;
          used.add(k);
          return k;
        };
        const raceToken = keep(c.raceToken) ?? keep(c.token);
        const hudToken = keep(c.hudToken);
        const coinToken = keep(c.coinToken);
        const bannerToken = keep(c.bannerToken);
        const quizToken = keep(c.quizToken);
        const boardToken = keep(c.boardToken);
        const alertToken = keep(c.alertToken);
        if (raceToken) {
          const next: OverlayConfig = {
            raceToken,
            hudToken: hudToken ?? newToken(),
            coinToken: coinToken ?? newToken(),
            bannerToken: bannerToken ?? newToken(),
            quizToken: quizToken ?? newToken(),
            boardToken: boardToken ?? newToken(),
            alertToken: alertToken ?? newToken(),
            port,
          };
          const changed =
            !hudToken ||
            !coinToken ||
            !bannerToken ||
            !quizToken ||
            !boardToken ||
            !alertToken ||
            raceToken !== c.raceToken;
          return changed ? this.saveConfig(next) : next;
        }
      }
    } catch {
      /* regenerate below */
    }
    return this.saveConfig({
      raceToken: newToken(),
      hudToken: newToken(),
      coinToken: newToken(),
      bannerToken: newToken(),
      quizToken: newToken(),
      boardToken: newToken(),
      alertToken: newToken(),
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
        banner: this.banner,
        quiz: this.quiz,
        leaderboard: this.leaderboard,
        subalerts: this.subalerts,
        tokens: {
          race: this.config.raceToken,
          hud: this.config.hudToken,
          coin: this.config.coinToken,
          banner: this.config.bannerToken,
          quiz: this.config.quizToken,
          leaderboard: this.config.boardToken,
          subalerts: this.config.alertToken,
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
              .replaceAll(this.config.bannerToken, '***')
              .replaceAll(this.config.quizToken, '***')
              .replaceAll(this.config.boardToken, '***')
              .replaceAll(this.config.alertToken, '***')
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
      bannerToken: newToken(),
      quizToken: newToken(),
      boardToken: newToken(),
      alertToken: newToken(),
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
      bannerToken: this.config.bannerToken,
      bannerClients: this.banner.clientCount(),
      quizToken: this.config.quizToken,
      quizClients: this.quiz.clientCount(),
      boardToken: this.config.boardToken,
      boardClients: this.leaderboard.clientCount(),
      alertToken: this.config.alertToken,
      alertClients: this.subalerts.clientCount(),
    };
  }
}
