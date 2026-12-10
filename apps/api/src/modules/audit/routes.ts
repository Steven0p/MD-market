import { dateSchema, paginationSchema, uuidSchema } from '@mdmarket/shared';
import { and, count, desc, eq, inArray, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../../db/client.ts';
import { storeDayFilters } from '../../lib/dates.ts';
import { auditLog, categories, customers, devices, products, purchases, sales, suppliers, users } from '../../db/schema.ts';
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

/** What the entries are about, in words ("which product?"): entity + id → its name today, deleted or not. */
async function entityNames(db: DB, entries: { entity: string | null; entityId: string | null }[]): Promise<Map<string, string>> {
  const named = {
    product: (ids: string[]) => db.select({ id: products.id, name: products.name }).from(products).where(inArray(products.id, ids)),
    category: (ids: string[]) => db.select({ id: categories.id, name: categories.name }).from(categories).where(inArray(categories.id, ids)),
    customer: (ids: string[]) => db.select({ id: customers.id, name: customers.name }).from(customers).where(inArray(customers.id, ids)),
    supplier: (ids: string[]) => db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(inArray(suppliers.id, ids)),
    user: (ids: string[]) => db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids)),
    device: (ids: string[]) => db.select({ id: devices.id, name: devices.name }).from(devices).where(inArray(devices.id, ids)),
    sale: (ids: string[]) => db.select({ id: sales.id, name: sales.number }).from(sales).where(inArray(sales.id, ids)),
    purchase: (ids: string[]) =>
      db.select({ id: purchases.id, name: suppliers.name }).from(purchases).innerJoin(suppliers, eq(suppliers.id, purchases.supplierId)).where(inArray(purchases.id, ids)),
  };
  const names = new Map<string, string>();
  for (const [entity, find] of Object.entries(named)) {
    // `entity_id` is free text: only real ids can be looked up.
    const ids = entries.flatMap((e) => (e.entity === entity && uuidSchema.safeParse(e.entityId).success ? [e.entityId!] : []));
    if (ids.length === 0) continue;
    for (const row of await find([...new Set(ids)])) names.set(`${entity} ${row.id}`, row.name);
  }
  return names;
}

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
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(limit)
      .offset(offset),
    db.select({ n: count() }).from(auditLog).where(where),
  ]);
  const names = await entityNames(db, items);
  return {
    items: items.map((e) => ({ ...e, entityName: names.get(`${e.entity} ${e.entityId}`) ?? null })),
    total: totalRows[0]?.n ?? 0,
    page: q.page,
    pageSize: q.pageSize,
  };
}

export async function auditRoutes(app: App) {
  zod(app).get(
    '/audit',
    { schema: { tags: ['audit'], querystring: auditQuery }, preHandler: userAuth('audit.read') },
    async (req) => listAudit(app.deps.db, req.query),
  );
}
