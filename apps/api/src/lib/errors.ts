export interface ErrorBody {
  error: { code: string; message: string; details?: unknown };
}

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  /**
   * For sync: a retryable error is reported as `failed` (the device retries later,
   * e.g. a dependency has not arrived yet). Others are reported as `conflict`.
   */
  readonly retryable: boolean;

  constructor(status: number, code: string, message: string, details?: unknown, retryable = false) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryable = retryable;
  }

  toBody(): ErrorBody {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details === undefined ? {} : { details: this.details }),
      },
    };
  }
}

export const badRequest = (code: string, message: string, details?: unknown) =>
  new AppError(400, code, message, details);
export const unauthorized = (message = 'Ou pa konekte oswa token an ekspire', code = 'UNAUTHORIZED', details?: unknown) =>
  new AppError(401, code, message, details);
export const forbidden = (message = 'Ou pa gen dwa pou aksyon sa a', code = 'FORBIDDEN', details?: unknown) =>
  new AppError(403, code, message, details);
export const notFound = (what: string, code = 'NOT_FOUND', retryable = false) =>
  new AppError(404, code, `${what} pa egziste`, undefined, retryable);
export const conflict = (code: string, message: string, details?: unknown) => new AppError(409, code, message, details);

/** Postgres unique violation (works for node-postgres and PGlite). */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const e = findPgError(err);
  return !!e && e.code === '23505' && (!constraint || e.constraint === constraint);
}

export function isForeignKeyViolation(err: unknown): boolean {
  return findPgError(err)?.code === '23503';
}

/** Drizzle wraps driver errors; walk the `cause` chain to the Postgres error. */
function findPgError(err: unknown): { code?: string; constraint?: string } | undefined {
  let current: unknown = err;
  for (let i = 0; i < 5 && current && typeof current === 'object'; i++) {
    const c = current as { code?: unknown; constraint?: string; cause?: unknown };
    if (typeof c.code === 'string' && /^[0-9A-Z]{5}$/.test(c.code)) {
      return { code: c.code, constraint: c.constraint };
    }
    current = c.cause;
  }
  return undefined;
}
