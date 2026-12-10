/** Thin client for the MD Market API (docs/SPEC.md §8). */

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** The server could not be reached (offline, DNS, timeout). */
export class NetworkError extends Error {
  constructor(message = 'Network unreachable') {
    super(message);
    this.name = 'NetworkError';
  }
}

export interface DeviceCredentials {
  deviceId: string;
  secret: string;
}

export interface RequestOptions {
  body?: unknown;
  token?: string;
  deviceId?: string;
  query?: Record<string, string | number | boolean | undefined>;
  timeoutMs?: number;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class ApiClient {
  private baseUrl: string;
  private credentials?: DeviceCredentials;
  private deviceToken?: { token: string; expiresAt: number };
  private readonly fetchImpl: FetchLike;

  constructor(baseUrl: string, credentials?: DeviceCredentials, fetchImpl?: FetchLike) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.credentials = credentials;
    // Wrap so `fetch` is never called with a foreign `this` (Illegal invocation in browsers).
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
  }

  setCredentials(credentials: DeviceCredentials | undefined): void {
    this.credentials = credentials;
    this.deviceToken = undefined;
  }

  private url(path: string, query?: RequestOptions['query']): string {
    const prefix = path === '/health' ? '' : '/api/v1';
    const qs = query
      ? new URLSearchParams(
          Object.entries(query)
            .filter(([, v]) => v !== undefined)
            .map(([k, v]) => [k, String(v)]),
        ).toString()
      : '';
    return `${this.baseUrl}${prefix}${path}${qs ? `?${qs}` : ''}`;
  }

  async request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = {};
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.deviceId) headers['x-device-id'] = opts.deviceId;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 20_000);
    let res: Response;
    let text = '';
    try {
      res = await this.fetchImpl(this.url(path, opts.query), {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: controller.signal,
      });
      // Still under the timer: the connection can drop between the headers and the body.
      if (res.status !== 204) text = await res.text();
    } catch (err) {
      throw new NetworkError((err as Error).message);
    } finally {
      clearTimeout(timer);
    }

    if (res.status === 204) return undefined as T;
    let data: unknown;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      // Not JSON: a proxy or captive portal answered. Treat as unreachable.
      throw new NetworkError(`Unexpected response (${res.status})`);
    }
    if (!res.ok) {
      const e = (data as { error?: { code?: string; message?: string; details?: unknown } } | undefined)?.error;
      throw new ApiError(res.status, e?.code ?? 'HTTP_ERROR', e?.message ?? `HTTP ${res.status}`, e?.details);
    }
    return data as T;
  }

  health(): Promise<{ status: string; db: string; version: string }> {
    return this.request('GET', '/health', { timeoutMs: 5_000 });
  }

  /** Device token for /sync (SPEC §9.1), cached until shortly before it expires. */
  async getDeviceToken(force = false): Promise<string> {
    if (!this.credentials) throw new ApiError(401, 'DEVICE_NOT_CONFIGURED', 'Aparèy la pa konfigire');
    if (!force && this.deviceToken && this.deviceToken.expiresAt > Date.now() + 60_000) {
      return this.deviceToken.token;
    }
    const res = await this.request<{ accessToken: string; expiresIn: number }>('POST', '/auth/device-token', {
      body: this.credentials,
    });
    this.deviceToken = { token: res.accessToken, expiresAt: Date.now() + res.expiresIn * 1000 };
    return res.accessToken;
  }

  /** A request authenticated as the device; re-authenticates once on 401. */
  async deviceRequest<T>(method: string, path: string, opts: Omit<RequestOptions, 'token'> = {}): Promise<T> {
    const token = await this.getDeviceToken();
    try {
      return await this.request<T>(method, path, { ...opts, token });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        return this.request<T>(method, path, { ...opts, token: await this.getDeviceToken(true) });
      }
      throw err;
    }
  }
}
