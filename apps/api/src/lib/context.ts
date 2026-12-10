import { can, type Permission, type Role } from '@mdmarket/shared';
import { eq } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { auditLog, users } from '../db/schema.ts';
import { forbidden } from './errors.ts';

export interface Actor {
  id: string;
  name: string;
  email: string;
  role: Role;
}

/** Everything a service needs to know about who is acting, from where. */
export interface ServiceContext {
  actor: Actor;
  deviceId: string | null;
  ip: string | null;
}

export function assertCan(actor: Actor, permission: Permission, message?: string): void {
  if (!can(actor.role, permission)) {
    throw forbidden(message ?? 'Ou pa gen dwa pou aksyon sa a', 'FORBIDDEN', { permission });
  }
}

export async function loadActiveActor(db: DB, userId: string): Promise<Actor | undefined> {
  const [row] = await db
    .select({ id: users.id, name: users.name, email: users.email, role: users.role, active: users.active })
    .from(users)
    .where(eq(users.id, userId));
  if (!row || !row.active) return undefined;
  return { id: row.id, name: row.name, email: row.email, role: row.role };
}

/**
 * The person behind something a register did while offline. Someone deleted since then still counts
 * for what they did before: nobody could bring the account back to let those sales in.
 */
export async function loadActorAt(db: DB, userId: string, when: string | undefined): Promise<Actor | undefined> {
  const active = await loadActiveActor(db, userId);
  if (active || !when) return active;
  const [row] = await db
    .select({ id: users.id, name: users.name, email: users.email, role: users.role, deletedAt: users.deletedAt })
    .from(users)
    .where(eq(users.id, userId));
  if (!row?.deletedAt || !(new Date(when) <= row.deletedAt)) return undefined;
  return { id: row.id, name: row.name, email: row.email, role: row.role };
}

export interface AuditEntry {
  action: string;
  entity?: string;
  entityId?: string;
  detail?: Record<string, unknown>;
}

export async function writeAudit(
  db: DB,
  who: { userId?: string | null; deviceId?: string | null; ip?: string | null },
  entry: AuditEntry,
): Promise<void> {
  await db.insert(auditLog).values({
    userId: who.userId ?? null,
    deviceId: who.deviceId ?? null,
    ip: who.ip ?? null,
    action: entry.action,
    entity: entry.entity ?? null,
    entityId: entry.entityId ?? null,
    detail: entry.detail ?? null,
  });
}

export function audit(db: DB, ctx: ServiceContext, entry: AuditEntry): Promise<void> {
  return writeAudit(db, { userId: ctx.actor.id, deviceId: ctx.deviceId, ip: ctx.ip }, entry);
}

export function toDate(value: string | null | undefined, fallback = new Date()): Date {
  return value ? new Date(value) : fallback;
}

export function pageArgs(page: number, pageSize: number): { limit: number; offset: number } {
  return { limit: pageSize, offset: (page - 1) * pageSize };
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
