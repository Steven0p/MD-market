import { dateSchema, paginationSchema, uuidSchema } from '@mdmarket/shared';
import { and, count, desc, eq, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../../db/client.ts';
import { storeDayFilters } from '../../lib/dates.ts';
import { auditLog, users } from '../../db/schema.ts';
import { pageArgs } from '../../lib/context.ts';
import { type App, userAuth, zod } from '../../lib/http.ts';

const auditQuery = paginationSchema.extend({
  action: z.string().max(60).optional(),
  entity: z.string().max(40).optional(),
  entityId: z.string().max(60).optional(),
  userId: uuidSchema.optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
});

export async function listAudit(db: DB, q: z.infer<typeof auditQuery>) {
  const filters: SQL[] = [];
  if (q.action) filters.push(eq(auditLog.action, q.action));
  if (q.entity) filters.push(eq(auditLog.entity, q.entity));
  if (q.entityId) filters.push(eq(auditLog.entityId, q.entityId));
  if (q.userId) filters.push(eq(auditLog.userId, q.userId));
  filters.push(...(await storeDayFilters(db, auditLog.createdAt, q)));
  const where = filters.length ? and(...filters) : undefined;
  const { limit, offset } = pageArgs(q.page, q.pageSize);
  const [items, totalRows] = await Promise.all([
    db
      .select({
        id: auditLog.id,
        action: auditLog.action,
        entity: auditLog.entity,
        entityId: auditLog.entityId,
        detail: auditLog.detail,
        userId: auditLog.userId,
        userName: users.name,
        deviceId: auditLog.deviceId,
        ip: auditLog.ip,
        createdAt: auditLog.createdAt,
      })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.userId))
      .where(where)
      .orderBy(desc(auditLog.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ n: count() }).from(auditLog).where(where),
  ]);
  return { items, total: totalRows[0]?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

export async function auditRoutes(app: App) {
  zod(app).get(
    '/audit',
    { schema: { tags: ['audit'], querystring: auditQuery }, preHandler: userAuth('audit.read') },
    async (req) => listAudit(app.deps.db, req.query),
  );
}
