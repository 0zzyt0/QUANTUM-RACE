/** Twitch public-client Device Code Grant. Main-process only; no client secret. */
export type Role = 'broadcaster' | 'bot';

export const SCOPES: Readonly<Record<Role, readonly string[]>> = {
  broadcaster: [
    'channel:read:subscriptions',
    'moderator:read:chatters',
    'moderator:read:followers',
  ],
  bot: ['user:read:chat', 'user:write:chat'],
};

export type OAuthFailure = 'network' | 'invalid_response' | 'unauthorized' | 'denied' | 'expired';

export class OAuthError extends Error {
  constructor(readonly code: OAuthFailure) {
    super(code);
    this.name = 'OAuthError';
  }
}

export interface Tokens {
  access: string;
  refresh: string;
  expiresIn: number;
}

export interface Identity {
  userId: string;
  login: string;
  scopes: string[];
  expiresIn: number;
}

export interface DeviceGrant {
  secret: string;
  code: string;
  intervalMs: number;
  expiresIn: number;
  url: string;
}

export type Poll = { status: 'pending' | 'slow_down' } | { status: 'authorized'; tokens: Tokens };

const BASE = 'https://id.twitch.tv/oauth2/';
const GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const MAX_RESPONSE = 64 * 1024;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new OAuthError('invalid_response');
  }
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) {
    throw new OAuthError('invalid_response');
  }
  return value;
}

function seconds(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new OAuthError('invalid_response');
  }
  return value;
}

function token(value: unknown): string {
  const result = text(value);
  if (!/^[!-~]+$/.test(result) || /\s/.test(result)) {
    throw new OAuthError('invalid_response');
  }
  return result;
}

function parseTokens(value: Record<string, unknown>): Tokens {
  if (value.token_type !== 'bearer') throw new OAuthError('invalid_response');
  return {
    access: token(value.access_token),
    refresh: token(value.refresh_token),
    expiresIn: seconds(value.expires_in),
  };
}

export class TwitchOAuth {
  constructor(
    private readonly clientId: string,
    private readonly transport: typeof fetch = fetch,
  ) {
    if (!/^[a-zA-Z0-9]{10,100}$/.test(clientId) || /\s/.test(clientId)) {
      throw new OAuthError('invalid_response');
    }
  }

  private async request(
    endpoint: 'device' | 'token' | 'validate' | 'revoke',
    fields?: Record<string, string>,
    access?: string,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    let response: Response;
    try {
      response = await this.transport(BASE + endpoint, {
        method: fields ? 'POST' : 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
        headers: {
          ...(fields ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
          ...(access ? { Authorization: `OAuth ${access}` } : {}),
        },
        body: fields ? new URLSearchParams(fields) : undefined,
      });
      if (endpoint === 'revoke' && response.ok) return { status: response.status, body: {} };
      const reader = response.body?.getReader();
      if (!reader) throw new OAuthError('invalid_response');
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let size = 0;
      let content = '';
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > MAX_RESPONSE) throw new OAuthError('invalid_response');
          content += decoder.decode(chunk.value, { stream: true });
        }
        content += decoder.decode();
      } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
      return { status: response.status, body: record(JSON.parse(content)) };
    } catch (error) {
      // Never include raw provider bodies, request headers, tokens or codes in errors.
      if (error instanceof OAuthError) throw error;
      throw new OAuthError('network');
    }
  }

  async start(role: Role): Promise<DeviceGrant> {
    const { status, body } = await this.request('device', {
      client_id: this.clientId,
      scopes: SCOPES[role].join(' '),
    });
    if (status !== 200) throw new OAuthError('denied');
    const code = text(body.user_code);
    if (!/^[A-Z0-9-]{4,32}$/.test(code) || /\s/.test(code)) {
      throw new OAuthError('invalid_response');
    }
    const interval = seconds(body.interval);
    const expiresIn = seconds(body.expires_in);
    if (interval > 60 || expiresIn > 3600) throw new OAuthError('invalid_response');
    // Build the known Twitch URL ourselves rather than opening a provider-supplied URL.
    return {
      secret: token(body.device_code),
      code,
      intervalMs: Math.max(5, interval) * 1000,
      expiresIn,
      url: 'https://www.twitch.tv/activate?public=true&device-code=' + encodeURIComponent(code),
    };
  }

  async poll(role: Role, secret: string): Promise<Poll> {
    const { status, body } = await this.request('token', {
      client_id: this.clientId,
      scopes: SCOPES[role].join(' '),
      device_code: token(secret),
      grant_type: GRANT,
    });
    if (status === 200) return { status: 'authorized', tokens: parseTokens(body) };
    if (status === 429 || body.message === 'slow_down') return { status: 'slow_down' };
    if (status === 400 && body.message === 'authorization_pending') return { status: 'pending' };
    if (body.message === 'invalid device code' || body.message === 'expired_token') {
      throw new OAuthError('expired');
    }
    throw new OAuthError('denied');
  }

  async validate(access: string, role: Role): Promise<Identity> {
    const { status, body } = await this.request('validate', undefined, token(access));
    if (status === 401) throw new OAuthError('unauthorized');
    if (status !== 200 || body.client_id !== this.clientId || !Array.isArray(body.scopes)) {
      throw new OAuthError('invalid_response');
    }
    const scopes = body.scopes.map(text);
    if (!SCOPES[role].every((scope) => scopes.includes(scope))) {
      throw new OAuthError('denied');
    }
    const login = text(body.login);
    const userId = text(body.user_id);
    if (!/^[a-z0-9_]{1,25}$/.test(login) || /\s/.test(login)) {
      throw new OAuthError('invalid_response');
    }
    if (!/^[0-9]{1,32}$/.test(userId) || /\s/.test(userId)) {
      throw new OAuthError('invalid_response');
    }
    return { login, userId, scopes, expiresIn: seconds(body.expires_in) };
  }

  async refresh(refresh: string): Promise<Tokens> {
    const { status, body } = await this.request('token', {
      client_id: this.clientId,
      grant_type: 'refresh_token',
      refresh_token: token(refresh),
    });
    if (status === 400 || status === 401) throw new OAuthError('unauthorized');
    if (status !== 200) throw new OAuthError('network');
    return parseTokens(body);
  }

  async revoke(access: string): Promise<void> {
    const { status } = await this.request('revoke', {
      client_id: this.clientId,
      token: token(access),
    });
    if (status !== 200) throw new OAuthError('network');
  }
}
