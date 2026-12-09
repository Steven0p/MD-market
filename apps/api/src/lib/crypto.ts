import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { jwtVerify, SignJWT } from 'jose';

// Argon2id with OWASP-recommended parameters (19 MiB, 2 iterations).
const ARGON_OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export function hashSecret(plain: string): Promise<string> {
  return hash(plain, ARGON_OPTIONS);
}

export async function verifySecret(hashed: string, plain: string): Promise<boolean> {
  try {
    return await verify(hashed, plain);
  } catch {
    return false;
  }
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export const newId = (): string => randomUUID();

export type TokenSubject =
  | { kind: 'user'; sub: string }
  | { kind: 'device'; sub: string };

export class TokenService {
  private readonly key: Uint8Array;
  private readonly ttlSeconds: number;

  constructor(secret: string, ttlSeconds: number) {
    this.key = new TextEncoder().encode(secret);
    this.ttlSeconds = ttlSeconds;
  }

  get accessTokenTtlSeconds(): number {
    return this.ttlSeconds;
  }

  sign(subject: TokenSubject): Promise<string> {
    return new SignJWT({ kind: subject.kind })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(subject.sub)
      .setIssuedAt()
      .setIssuer('mdmarket-pos')
      .setExpirationTime(`${this.ttlSeconds}s`)
      .sign(this.key);
  }

  async verify(token: string): Promise<TokenSubject | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, { issuer: 'mdmarket-pos', algorithms: ['HS256'] });
      if (!payload.sub || (payload.kind !== 'user' && payload.kind !== 'device')) return null;
      return { kind: payload.kind, sub: payload.sub };
    } catch {
      return null;
    }
  }
}
