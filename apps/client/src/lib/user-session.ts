import type { Role } from '@mdmarket/shared';
import { type ApiClient, ApiError, type RequestOptions } from './api.ts';

/**
 * Online session of a person (email + password) for back-office calls (SPEC §8.1).
 * The register's PIN never authenticates against the server.
 */

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  /** Seconds. */
  expiresIn: number;
  user: SessionUser;
}

/** The refresh token was refused: the person must type their password again. */
export class SessionExpiredError extends ApiError {
  constructor() {
    super(401, 'SESSION_EXPIRED', 'Sesyon an fini. Antre modpas ou ankò.');
    this.name = 'SessionExpiredError';
  }
}

export class UserSession {
  readonly user: SessionUser;
  private accessToken: string;
  private refreshToken: string;
  private expiresAt: number;
  private refreshing: Promise<void> | null = null;
  private expired = false;

  constructor(
    private readonly api: ApiClient,
    tokens: TokenPair,
    /** Sent as x-device-id so the journal knows which register made the change. */
    private readonly deviceId?: string,
    private readonly now: () => number = Date.now,
  ) {
    this.user = tokens.user;
    this.accessToken = tokens.accessToken;
    this.refreshToken = tokens.refreshToken;
    this.expiresAt = this.now() + tokens.expiresIn * 1000;
  }

  static async login(api: ApiClient, email: string, password: string, deviceId?: string): Promise<UserSession> {
    const tokens = await api.request<TokenPair>('POST', '/auth/login', { body: { email, password } });
    return new UserSession(api, tokens, deviceId);
  }

  get isExpired(): boolean {
    return this.expired;
  }

  /**
   * One refresh at a time: the server revokes the whole token family when a rotated
   * refresh token is presented twice, so parallel 401s must share the same refresh.
   */
  private refresh(): Promise<void> {
    this.refreshing ??= (async () => {
      try {
        const tokens = await this.api.request<TokenPair>('POST', '/auth/refresh', {
          body: { refreshToken: this.refreshToken },
        });
        this.accessToken = tokens.accessToken;
        this.refreshToken = tokens.refreshToken;
        this.expiresAt = this.now() + tokens.expiresIn * 1000;
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          this.expired = true;
          throw new SessionExpiredError();
        }
        throw err;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  async request<T>(method: string, path: string, opts: Omit<RequestOptions, 'token'> = {}): Promise<T> {
    if (this.expired) throw new SessionExpiredError();
    if (this.refreshing) await this.refreshing;
    // Renew a little before expiry rather than collecting a 401 first.
    if (this.expiresAt - this.now() < 30_000) await this.refresh();
    const send = (token: string) => this.api.request<T>(method, path, { ...opts, token, deviceId: opts.deviceId ?? this.deviceId });
    const used = this.accessToken;
    try {
      return await send(used);
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 401) throw err;
      // Another call may already have renewed the token while this one was in flight.
      if (this.accessToken === used) await this.refresh();
      return send(this.accessToken);
    }
  }

  /** Best effort: the token is forgotten locally whatever the server answers. */
  async logout(): Promise<void> {
    const refreshToken = this.refreshToken;
    this.expired = true;
    try {
      await this.api.request('POST', '/auth/logout', { body: { refreshToken }, timeoutMs: 5_000 });
    } catch {
      // offline or already revoked
    }
  }
}
