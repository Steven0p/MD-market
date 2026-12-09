import type { InventoryCreateInput, StockMoveCreateInput } from '@mdmarket/shared';
import { and, asc, count, desc, eq, ilike, inArray, sql, type SQL } from 'drizzle-orm';
import type { DB } from '../../db/client.ts';
import { inventories, inventoryItems, products, stockMoves, users } from '../../db/schema.ts';
import { audit, type Page, pageArgs, type ServiceContext, toDate } from '../../lib/context.ts';
import { newId } from '../../lib/crypto.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { escapeLike } from '../catalog/service.ts';
import { getStockLevels } from './levels.ts';

// Correlated subqueries are written with explicit aliases: in a one-table select Drizzle leaves
// columns unqualified, and a bare "id" inside the subquery would bind to the inner table.
const stockExpr = sql<number>`coalesce((select sum(sm.qty) from ${stockMoves} sm where sm.product_id = ${sql.raw('"products"."id"')}), 0)::int`;

export interface StockQuery {
  q?: string;
  categoryId?: string;
  belowMin?: boolean;
  page: number;
  pageSize: number;
}

export async function listStock(db: DB, query: StockQuery) {
  const filters: SQL[] = [eq(products.active, true)];
  if (query.q) filters.push(ilike(products.name, `%${escapeLike(query.q)}%`));
  if (query.categoryId) filters.push(eq(products.categoryId, query.categoryId));
  if (query.belowMin) filters.push(sql`${stockExpr} <= ${products.minStock}`);
  const where = and(...filters);
  const { limit, offset } = pageArgs(query.page, query.pageSize);
  const [items, totalRows] = await Promise.all([
    db
      .select({
        productId: products.id,
        name: products.name,
        sku: products.sku,
        barcode: products.barcode,
        categoryId: products.categoryId,
        minStock: products.minStock,
        costPrice: products.costPrice,
        stock: stockExpr,
      })
      .from(products)
      .where(where)
      .orderBy(query.belowMin ? asc(stockExpr) : asc(products.name), asc(products.id))
      .limit(limit)
      .offset(offset),
    db.select({ n: count() }).from(products).where(where),
  ]);
  return { items, total: totalRows[0]?.n ?? 0, page: query.page, pageSize: query.pageSize };
}

export async function listMoves(db: DB, productId: string, page: number, pageSize: number) {
  const { limit, offset } = pageArgs(page, pageSize);
  const where = eq(stockMoves.productId, productId);
  const [items, totalRows] = await Promise.all([
    db
      .select({
        id: stockMoves.id,
        qty: stockMoves.qty,
        type: stockMoves.type,
        sourceType: stockMoves.sourceType,
        sourceId: stockMoves.sourceId,
        reason: stockMoves.reason,
        userId: stockMoves.userId,
        userName: users.name,
        deviceId: stockMoves.deviceId,
        createdAt: stockMoves.createdAt,
      })
      .from(stockMoves)
      .leftJoin(users, eq(users.id, stockMoves.userId))
      .where(where)
      .orderBy(desc(stockMoves.createdAt), desc(stockMoves.id))
      .limit(limit)
      .offset(offset),
    db.select({ n: count() }).from(stockMoves).where(where),
  ]);
  return { items, total: totalRows[0]?.n ?? 0, page, pageSize } satisfies Page<unknown>;
}

/** Locks the product rows so concurrent stock checks on them are serialised. */
async function lockProducts(db: DB, ids: string[]) {
  if (ids.length === 0) return [];
  return db
    .select({ id: products.id, name: products.name, minStock: products.minStock })
    .from(products)
    .where(inArray(products.id, ids))
    .orderBy(asc(products.id))
    .for('update');
}

export async function createMove(db: DB, input: StockMoveCreateInput, ctx: ServiceContext) {
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(stockMoves).where(eq(stockMoves.id, input.id));
    if (existing) return existing;

    const [product] = await lockProducts(tx, [input.productId]);
    if (!product) throw notFound('Pwodwi a', 'PRODUCT_NOT_FOUND');

    const delta = input.type === 'in' ? input.qty : input.type === 'adjust' ? input.qty : -input.qty;
    if (input.type === 'out' || input.type === 'loss') {
      const available = (await getStockLevels(tx, [input.productId])).get(input.productId) ?? 0;
      if (available < input.qty) {
        throw conflict('STOCK_INSUFFICIENT', 'Stock pa ase pou pwodwi sa a', {
          productId: input.productId,
          available,
        });
      }
    }

    const [move] = await tx
      .insert(stockMoves)
      .values({
        id: input.id,
        productId: input.productId,
        qty: delta,
        type: input.type,
        sourceType: 'manual',
        reason: input.reason ?? null,
        userId: ctx.actor.id,
        deviceId: ctx.deviceId,
        createdAt: toDate(input.createdAt),
      })
      .returning();
    await audit(tx, ctx, {
      action: 'stock.move',
      entity: 'product',
      entityId: input.productId,
      detail: { moveId: input.id, type: input.type, qty: delta, reason: input.reason ?? null },
    });
    return move!;
  });
}

export async function getInventory(db: DB, id: string) {
  const row = await db.query.inventories.findFirst({ where: eq(inventories.id, id), with: { items: true } });
  if (!row) throw notFound('Envantè a', 'INVENTORY_NOT_FOUND');
  return row;
}

export async function listInventories(db: DB, page: number, pageSize: number) {
  const { limit, offset } = pageArgs(page, pageSize);
  const [items, totalRows] = await Promise.all([
    db
      .select({
        id: inventories.id,
        note: inventories.note,
        userId: inventories.userId,
        userName: users.name,
        createdAt: inventories.createdAt,
        lines: sql<number>`(select count(*) from ${inventoryItems} ii where ii.inventory_id = ${sql.raw('"inventories"."id"')})::int`,
        adjustments: sql<number>`(select count(*) from ${inventoryItems} ii where ii.inventory_id = ${sql.raw('"inventories"."id"')} and ii.diff <> 0)::int`,
      })
      .from(inventories)
      .leftJoin(users, eq(users.id, inventories.userId))
      .orderBy(desc(inventories.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ n: count() }).from(inventories),
  ]);
  return { items, total: totalRows[0]?.n ?? 0, page, pageSize };
}

/** Validates a physical count: one `adjust` move per product whose count differs (SPEC §6.7). */
export async function createInventory(db: DB, input: InventoryCreateInput, ctx: ServiceContext) {
  const ids = input.counts.map((c) => c.productId);
  if (new Set(ids).size !== ids.length) {
    throw badRequest('DUPLICATE_PRODUCT', 'Yon pwodwi parèt plizyè fwa nan envantè a');
  }
  await db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: inventories.id }).from(inventories).where(eq(inventories.id, input.id));
    if (existing) return;

    const found = await lockProducts(tx, ids);
    if (found.length !== ids.length) {
      const known = new Set(found.map((p) => p.id));
      throw badRequest('PRODUCT_NOT_FOUND', 'Gen pwodwi ki pa egziste', { missing: ids.filter((id) => !known.has(id)) });
    }
    const levels = await getStockLevels(tx, ids);
    const now = new Date();
    await tx.insert(inventories).values({
      id: input.id,
      userId: ctx.actor.id,
      deviceId: ctx.deviceId,
      note: input.note ?? null,
      createdAt: now,
    });

    const items = input.counts.map((c) => {
      const expected = levels.get(c.productId) ?? 0;
      return { id: newId(), inventoryId: input.id, productId: c.productId, expected, counted: c.counted, diff: c.counted - expected };
    });
    for (let i = 0; i < items.length; i += 1000) {
      await tx.insert(inventoryItems).values(items.slice(i, i + 1000));
    }
    const moves = items
      .filter((it) => it.diff !== 0)
      .map((it) => ({
        id: newId(),
        productId: it.productId,
        qty: it.diff,
        type: 'adjust' as const,
        sourceType: 'inventory' as const,
        sourceId: input.id,
        reason: input.note ? `Envantè: ${input.note}` : 'Envantè fizik',
        userId: ctx.actor.id,
        deviceId: ctx.deviceId,
        createdAt: now,
      }));
    for (let i = 0; i < moves.length; i += 1000) {
      await tx.insert(stockMoves).values(moves.slice(i, i + 1000));
    }
    await audit(tx, ctx, {
      action: 'stock.inventory',
      entity: 'inventory',
      entityId: input.id,
      detail: { lines: items.length, adjustments: moves.length },
    });
  });
  return getInventory(db, input.id);
}
