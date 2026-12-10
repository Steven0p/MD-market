import { permissionsFor, type Role } from '@mdmarket/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { DB } from '../../db/client.ts';
import { devices, refreshTokens, users } from '../../db/schema.ts';
import { type Actor, writeAudit } from '../../lib/context.ts';
import { hashSecret, newId, randomToken, sha256, verifySecret } from '../../lib/crypto.ts';
import { unauthorized } from '../../lib/errors.ts';
import type { Deps } from '../../lib/http.ts';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: PublicUser & { permissions: string[] };
}

const INVALID = () => unauthorized('Email oswa modpas pa bon', 'INVALID_CREDENTIALS');
// Used when the email is unknown, so the response time does not reveal it.
let dummyHash: Promise<string> | undefined;

async function issueTokens(deps: Deps, user: PublicUser, familyId = newId()): Promise<TokenPair> {
  const refreshToken = randomToken(32);
  await deps.db.insert(refreshTokens).values({
    id: newId(),
    userId: user.id,
    tokenHash: sha256(refreshToken),
    familyId,
    expiresAt: new Date(Date.now() + deps.config.refreshTokenTtlDays * 86_400_000),
  });
  return {
    accessToken: await deps.tokens.sign({ kind: 'user', sub: user.id }),
    refreshToken,
    expiresIn: deps.tokens.accessTokenTtlSeconds,
    user: { ...user, permissions: permissionsFor(user.role) },
  };
}

export async function login(deps: Deps, input: { email: string; password: string }, ip: string | null) {
  const { db, config } = deps;
  const email = input.email.trim().toLowerCase();
  const [user] = await db.select().from(users).where(and(eq(users.email, email), isNull(users.deletedAt)));

  if (!user) {
    dummyHash ??= hashSecret('dummy-password-for-timing');
    await verifySecret(await dummyHash, input.password);
    await writeAudit(db, { ip }, { action: 'auth.login_failed', detail: { email, reason: 'unknown_email' } });
    throw INVALID();
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    await writeAudit(db, { userId: user.id, ip }, { action: 'auth.login_failed', detail: { reason: 'locked' } });
    const minutes = Math.max(1, Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000));
    throw unauthorized(`Kont lan bloke apre twòp echèk. Eseye ankò nan ${minutes} minit.`, 'ACCOUNT_LOCKED', { minutes });
  }

  const ok = await verifySecret(user.passwordHash, input.password);
  if (!ok) {
    const failures = user.failedLogins + 1;
    const lock = failures >= config.loginMaxFailures;
    await db
      .update(users)
      .set({
        failedLogins: lock ? 0 : failures,
        lockedUntil: lock ? new Date(Date.now() + config.loginLockMinutes * 60_000) : user.lockedUntil,
      })
      .where(eq(users.id, user.id));
    await writeAudit(
      db,
      { userId: user.id, ip },
      { action: 'auth.login_failed', detail: { reason: 'bad_password', failures, locked: lock } },
    );
    throw INVALID();
  }

  if (!user.active) {
    await writeAudit(db, { userId: user.id, ip }, { action: 'auth.login_failed', detail: { reason: 'disabled' } });
    throw unauthorized('Kont lan dezaktive', 'ACCOUNT_DISABLED');
  }

  if (user.failedLogins > 0 || user.lockedUntil) {
    await db.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, user.id));
  }
  await writeAudit(db, { userId: user.id, ip }, { action: 'auth.login' });
  return issueTokens(deps, { id: user.id, name: user.name, email: user.email, role: user.role });
}

export async function refresh(deps: Deps, refreshToken: string, ip: string | null) {
  const { db } = deps;
  const [row] = await db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, sha256(refreshToken)));
  if (!row) throw unauthorized('Refresh token envalid', 'INVALID_REFRESH_TOKEN');

  if (row.revokedAt) {
    // A rotated token was reused: assume theft and revoke the whole family.
    await db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.familyId, row.familyId), isNull(refreshTokens.revokedAt)));
    await writeAudit(db, { userId: row.userId, ip }, { action: 'auth.refresh_reuse', detail: { familyId: row.familyId } });
    throw unauthorized('Refresh token deja itilize', 'INVALID_REFRESH_TOKEN');
  }
  if (row.expiresAt <= new Date()) throw unauthorized('Refresh token ekspire', 'INVALID_REFRESH_TOKEN');

  const [user] = await db
    .select({ id: users.id, name: users.name, email: users.email, role: users.role, active: users.active })
    .from(users)
    .where(eq(users.id, row.userId));
  if (!user || !user.active) throw unauthorized('Kont lan dezaktive', 'ACCOUNT_DISABLED');

  const pair = await issueTokens(deps, { id: user.id, name: user.name, email: user.email, role: user.role }, row.familyId);
  const [next] = await db
    .select({ id: refreshTokens.id })
    .from(refreshTokens)
    .where(eq(refreshTokens.tokenHash, sha256(pair.refreshToken)));
  await db
    .update(refreshTokens)
    .set({ revokedAt: new Date(), replacedBy: next?.id ?? null })
    .where(eq(refreshTokens.id, row.id));
  return pair;
}

export async function logout(db: DB, refreshToken: string): Promise<void> {
  await db
    .update(refreshTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(refreshTokens.tokenHash, sha256(refreshToken)), isNull(refreshTokens.revokedAt)));
}

export async function revokeAllForUser(db: DB, userId: string): Promise<void> {
  await db
    .update(refreshTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
}

export async function changePassword(
  db: DB,
  actor: Actor,
  input: { currentPassword: string; newPassword: string },
  ip: string | null,
): Promise<void> {
  const [user] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, actor.id));
  if (!user || !(await verifySecret(user.passwordHash, input.currentPassword))) {
    throw unauthorized('Modpas aktyèl la pa bon', 'INVALID_CREDENTIALS');
  }
  await db
    .update(users)
    .set({ passwordHash: await hashSecret(input.newPassword) })
    .where(eq(users.id, actor.id));
  await revokeAllForUser(db, actor.id);
  await writeAudit(db, { userId: actor.id, ip }, { action: 'auth.password_change', entity: 'user', entityId: actor.id });
}

export async function deviceToken(deps: Deps, input: { deviceId: string; secret: string }, ip: string | null) {
  const { db } = deps;
  const [device] = await db.select().from(devices).where(eq(devices.id, input.deviceId));
  const ok = device?.active ? await verifySecret(device.secretHash, input.secret) : false;
  if (!device || !ok) {
    await writeAudit(db, { ip }, { action: 'auth.device_failed', detail: { deviceId: input.deviceId } });
    throw unauthorized('Aparèy oswa sekrè pa bon', 'INVALID_DEVICE_CREDENTIALS');
  }
  await db.update(devices).set({ lastSeenAt: sql`now()` }).where(eq(devices.id, device.id));
  return {
    accessToken: await deps.tokens.sign({ kind: 'device', sub: device.id }),
    expiresIn: deps.tokens.accessTokenTtlSeconds,
    device: { id: device.id, name: device.name, prefix: device.prefix },
  };
}
