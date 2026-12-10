import type { UserCreateInput, UserUpdateInput } from '@mdmarket/shared';
import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';
import type { DB } from '../../db/client.ts';
import { cashSessions, users } from '../../db/schema.ts';
import { audit, type ServiceContext } from '../../lib/context.ts';
import { hashSecret, newId } from '../../lib/crypto.ts';
import { conflict, isUniqueViolation, notFound } from '../../lib/errors.ts';
import { revokeAllForUser } from '../auth/service.ts';

const publicColumns = {
  id: users.id,
  name: users.name,
  email: users.email,
  role: users.role,
  active: users.active,
  hasPin: sql<boolean>`${users.pinHash} is not null`,
  lockedUntil: users.lockedUntil,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
};

export function listUsers(db: DB) {
  return db.select(publicColumns).from(users).where(isNull(users.deletedAt)).orderBy(asc(users.name));
}

export async function getUser(db: DB, id: string) {
  const [row] = await db.select(publicColumns).from(users).where(and(eq(users.id, id), isNull(users.deletedAt)));
  if (!row) throw notFound('Itilizatè a', 'USER_NOT_FOUND');
  return row;
}

export async function createUser(db: DB, input: UserCreateInput, ctx: ServiceContext) {
  const id = newId();
  try {
    await db.insert(users).values({
      id,
      name: input.name,
      email: input.email.trim().toLowerCase(),
      passwordHash: await hashSecret(input.password),
      pinHash: input.pin ? await hashSecret(input.pin) : null,
      role: input.role,
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('EMAIL_TAKEN', 'Gen yon lòt itilizatè ki gen email sa a deja');
    throw err;
  }
  await audit(db, ctx, { action: 'user.create', entity: 'user', entityId: id, detail: { role: input.role } });
  return getUser(db, id);
}

export async function updateUser(db: DB, id: string, input: UserUpdateInput, ctx: ServiceContext) {
  const [current] = await db.select().from(users).where(and(eq(users.id, id), isNull(users.deletedAt)));
  if (!current) throw notFound('Itilizatè a', 'USER_NOT_FOUND');

  const losesAdmin =
    current.role === 'admin' &&
    current.active &&
    ((input.role !== undefined && input.role !== 'admin') || input.active === false);
  if (losesAdmin) {
    const [other] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(users)
      .where(and(eq(users.role, 'admin'), eq(users.active, true), ne(users.id, id)));
    if ((other?.n ?? 0) === 0) throw conflict('LAST_ADMIN', 'Fòk gen omwen yon administratè aktif');
  }

  const patch: Partial<typeof users.$inferInsert> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.email !== undefined) patch.email = input.email.trim().toLowerCase();
  if (input.role !== undefined) patch.role = input.role;
  if (input.active !== undefined) patch.active = input.active;
  if (input.password !== undefined) {
    patch.passwordHash = await hashSecret(input.password);
    patch.failedLogins = 0;
    patch.lockedUntil = null;
  }
  if (input.pin !== undefined) patch.pinHash = input.pin === null ? null : await hashSecret(input.pin);

  if (Object.keys(patch).length > 0) {
    try {
      await db.update(users).set(patch).where(eq(users.id, id));
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict('EMAIL_TAKEN', 'Gen yon lòt itilizatè ki gen email sa a deja');
      throw err;
    }
  }
  if (input.password !== undefined || input.active === false || input.role !== undefined) {
    await revokeAllForUser(db, id);
  }

  const changed = Object.keys(input).filter((k) => k !== 'password' && k !== 'pin');
  await audit(db, ctx, {
    action: 'user.update',
    entity: 'user',
    entityId: id,
    detail: {
      changed,
      passwordReset: input.password !== undefined,
      pinChanged: input.pin !== undefined,
      ...(input.role !== undefined ? { role: { from: current.role, to: input.role } } : {}),
    },
  });
  return getUser(db, id);
}

/** The account disappears everywhere; what the person sold or changed keeps their name. */
export async function deleteUser(db: DB, id: string, ctx: ServiceContext) {
  // The admin who deletes stays, so there is always one left.
  if (id === ctx.actor.id) throw conflict('SELF_DELETE', 'Ou pa ka efase pwòp kont ou');
  await db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(and(eq(users.id, id), isNull(users.deletedAt))).for('update');
    if (!user) throw notFound('Itilizatè a', 'USER_NOT_FOUND');
    const [open] = await tx
      .select({ id: cashSessions.id })
      .from(cashSessions)
      .where(and(eq(cashSessions.userId, id), isNull(cashSessions.closedAt)))
      .limit(1);
    if (open) throw conflict('USER_SESSION_OPEN', 'Moun sa a gen yon kès ki louvri. Fèmen kès la anvan ou efase kont lan.');
    await tx
      .update(users)
      .set({ deletedAt: new Date(), active: false, pinHash: null, failedLogins: 0, lockedUntil: null })
      .where(eq(users.id, id));
    await revokeAllForUser(tx, id);
    await audit(tx, ctx, {
      action: 'user.delete',
      entity: 'user',
      entityId: id,
      detail: { name: user.name, email: user.email, role: user.role },
    });
  });
  return { id };
}
