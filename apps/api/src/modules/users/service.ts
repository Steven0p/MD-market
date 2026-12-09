import type { UserCreateInput, UserUpdateInput } from '@mdmarket/shared';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import type { DB } from '../../db/client.ts';
import { users } from '../../db/schema.ts';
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
  return db.select(publicColumns).from(users).orderBy(asc(users.name));
}

export async function getUser(db: DB, id: string) {
  const [row] = await db.select(publicColumns).from(users).where(eq(users.id, id));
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
  const [current] = await db.select().from(users).where(eq(users.id, id));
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
