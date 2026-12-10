import type { PurchaseCreateInput, PurchaseReceiveInput } from '@mdmarket/shared';
import { and, asc, count, desc, eq, ilike, inArray, isNull, type SQL } from 'drizzle-orm';
import type { DB } from '../../db/client.ts';
import { storeDayFilters } from '../../lib/dates.ts';
import { products, purchaseItems, purchases, stockMoves, suppliers } from '../../db/schema.ts';
import { audit, pageArgs, type ServiceContext } from '../../lib/context.ts';
import { newId } from '../../lib/crypto.ts';
import { badRequest, conflict, isUniqueViolation, notFound } from '../../lib/errors.ts';
import { escapeLike } from '../catalog/service.ts';

// ---------------------------------------------------------------- suppliers
type SupplierInput = { name?: string; phone?: string | null; email?: string | null; address?: string | null; active?: boolean };

export function listSuppliers(db: DB, q?: string, active?: boolean) {
  const filters: SQL[] = [isNull(suppliers.deletedAt)];
  if (q) filters.push(ilike(suppliers.name, `%${escapeLike(q)}%`));
  if (active !== undefined) filters.push(eq(suppliers.active, active));
  return db
    .select()
    .from(suppliers)
    .where(and(...filters))
    .orderBy(asc(suppliers.name));
}

export async function createSupplier(db: DB, input: SupplierInput & { name: string }, ctx: ServiceContext) {
  const id = newId();
  const [row] = await db
    .insert(suppliers)
    .values({ id, name: input.name, phone: input.phone ?? null, email: input.email ?? null, address: input.address ?? null })
    .returning();
  await audit(db, ctx, { action: 'supplier.create', entity: 'supplier', entityId: id });
  return row!;
}

export async function updateSupplier(db: DB, id: string, input: SupplierInput, ctx: ServiceContext) {
  const [row] = await db
    .update(suppliers)
    .set(input)
    .where(and(eq(suppliers.id, id), isNull(suppliers.deletedAt)))
    .returning();
  if (!row) throw notFound('Founisè a', 'SUPPLIER_NOT_FOUND');
  await audit(db, ctx, { action: 'supplier.update', entity: 'supplier', entityId: id, detail: { changed: Object.keys(input) } });
  return row;
}

/** Received orders keep the supplier's name; one that is still a draft has to be settled first. */
export async function deleteSupplier(db: DB, id: string, ctx: ServiceContext) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(suppliers).where(and(eq(suppliers.id, id), isNull(suppliers.deletedAt))).for('update');
    if (!row) throw notFound('Founisè a', 'SUPPLIER_NOT_FOUND');
    const [draft] = await tx
      .select({ id: purchases.id })
      .from(purchases)
      .where(and(eq(purchases.supplierId, id), eq(purchases.status, 'draft')))
      .limit(1);
    if (draft) throw conflict('SUPPLIER_IN_DRAFT', 'Founisè sa a gen yon bon d’achte ki poko resevwa. Resevwa l oswa efase l anvan.');
    await tx.update(suppliers).set({ deletedAt: new Date(), active: false }).where(eq(suppliers.id, id));
    await audit(tx, ctx, { action: 'supplier.delete', entity: 'supplier', entityId: id, detail: { name: row.name } });
  });
  return { id };
}

// ---------------------------------------------------------------- purchases
export interface PurchaseQuery {
  status?: 'draft' | 'received' | 'cancelled';
  supplierId?: string;
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}

export async function listPurchases(db: DB, query: PurchaseQuery) {
  const filters: SQL[] = [];
  if (query.status) filters.push(eq(purchases.status, query.status));
  if (query.supplierId) filters.push(eq(purchases.supplierId, query.supplierId));
  filters.push(...(await storeDayFilters(db, purchases.createdAt, query)));
  const where = filters.length ? and(...filters) : undefined;
  const { limit, offset } = pageArgs(query.page, query.pageSize);
  const [items, totalRows] = await Promise.all([
    db
      .select({
        id: purchases.id,
        supplierId: purchases.supplierId,
        supplierName: suppliers.name,
        status: purchases.status,
        total: purchases.total,
        note: purchases.note,
        createdAt: purchases.createdAt,
        receivedAt: purchases.receivedAt,
      })
      .from(purchases)
      .innerJoin(suppliers, eq(suppliers.id, purchases.supplierId))
      .where(where)
      .orderBy(desc(purchases.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ n: count() }).from(purchases).where(where),
  ]);
  return { items, total: totalRows[0]?.n ?? 0, page: query.page, pageSize: query.pageSize };
}

export async function getPurchase(db: DB, id: string) {
  const row = await db.query.purchases.findFirst({
    where: eq(purchases.id, id),
    with: { supplier: true, items: { orderBy: (t, { asc }) => [asc(t.id)] } },
  });
  if (!row) throw notFound('Bon d’achte a', 'PURCHASE_NOT_FOUND');
  return row;
}

async function assertProductsExist(db: DB, ids: string[]) {
  const unique = [...new Set(ids)];
  const rows = await db.select({ id: products.id }).from(products).where(and(inArray(products.id, unique), isNull(products.deletedAt)));
  if (rows.length !== unique.length) {
    const known = new Set(rows.map((r) => r.id));
    throw badRequest('PRODUCT_NOT_FOUND', 'Gen pwodwi ki pa egziste', { missing: unique.filter((id) => !known.has(id)) });
  }
}

async function assertSupplier(db: DB, id: string) {
  const [row] = await db.select({ id: suppliers.id }).from(suppliers).where(and(eq(suppliers.id, id), isNull(suppliers.deletedAt)));
  if (!row) throw badRequest('SUPPLIER_NOT_FOUND', 'Founisè a pa egziste');
}

const itemsTotal = (items: PurchaseCreateInput['items']) => items.reduce((sum, i) => sum + i.qty * i.unitCost, 0);

export async function createPurchase(db: DB, input: PurchaseCreateInput, ctx: ServiceContext) {
  const id = input.id ?? newId();
  await db.transaction(async (tx) => {
    await assertSupplier(tx, input.supplierId);
    await assertProductsExist(
      tx,
      input.items.map((i) => i.productId),
    );
    try {
      await tx.insert(purchases).values({
        id,
        supplierId: input.supplierId,
        note: input.note ?? null,
        total: itemsTotal(input.items),
        createdBy: ctx.actor.id,
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict('PURCHASE_EXISTS', 'Bon d’achte sa a egziste deja');
      throw err;
    }
    await tx.insert(purchaseItems).values(
      input.items.map((i) => ({
        id: newId(),
        purchaseId: id,
        productId: i.productId,
        qty: i.qty,
        unitCost: i.unitCost,
        expiryDate: i.expiryDate ?? null,
      })),
    );
    await audit(tx, ctx, { action: 'purchase.create', entity: 'purchase', entityId: id, detail: { items: input.items.length } });
  });
  return getPurchase(db, id);
}

async function loadDraft(db: DB, id: string) {
  const [row] = await db.select().from(purchases).where(eq(purchases.id, id)).for('update');
  if (!row) throw notFound('Bon d’achte a', 'PURCHASE_NOT_FOUND');
  if (row.status !== 'draft') {
    throw conflict('PURCHASE_NOT_DRAFT', 'Bon d’achte a pa yon brouyon ankò', { status: row.status });
  }
  return row;
}

export async function updatePurchase(
  db: DB,
  id: string,
  input: Partial<Omit<PurchaseCreateInput, 'id'>>,
  ctx: ServiceContext,
) {
  await db.transaction(async (tx) => {
    await loadDraft(tx, id);
    const patch: Partial<typeof purchases.$inferInsert> = {};
    if (input.supplierId) {
      await assertSupplier(tx, input.supplierId);
      patch.supplierId = input.supplierId;
    }
    if (input.note !== undefined) patch.note = input.note ?? null;
    if (input.items) {
      await assertProductsExist(
        tx,
        input.items.map((i) => i.productId),
      );
      await tx.delete(purchaseItems).where(eq(purchaseItems.purchaseId, id));
      await tx.insert(purchaseItems).values(
        input.items.map((i) => ({
          id: newId(),
          purchaseId: id,
          productId: i.productId,
          qty: i.qty,
          unitCost: i.unitCost,
          expiryDate: i.expiryDate ?? null,
        })),
      );
      patch.total = itemsTotal(input.items);
    }
    if (Object.keys(patch).length) await tx.update(purchases).set(patch).where(eq(purchases.id, id));
    await audit(tx, ctx, { action: 'purchase.update', entity: 'purchase', entityId: id });
  });
  return getPurchase(db, id);
}

/** Receiving goods creates `in` moves and updates the product's last cost (SPEC §6.8). */
export async function receivePurchase(db: DB, id: string, input: PurchaseReceiveInput, ctx: ServiceContext) {
  await db.transaction(async (tx) => {
    await loadDraft(tx, id);
    const items = await tx.select().from(purchaseItems).where(eq(purchaseItems.purchaseId, id));
    const overrides = new Map((input.items ?? []).map((i) => [i.purchaseItemId, i]));
    for (const key of overrides.keys()) {
      if (!items.some((i) => i.id === key)) {
        throw badRequest('PURCHASE_ITEM_NOT_FOUND', 'Gen yon liy ki pa fè pati bon d’achte sa a', { purchaseItemId: key });
      }
    }

    const now = new Date();
    let total = 0;
    for (const item of items) {
      const o = overrides.get(item.id);
      const received = o ? o.receivedQty : item.qty;
      total += received * item.unitCost;
      await tx
        .update(purchaseItems)
        .set({ receivedQty: received, expiryDate: o?.expiryDate ?? item.expiryDate })
        .where(eq(purchaseItems.id, item.id));
      if (received > 0) {
        await tx.insert(stockMoves).values({
          id: newId(),
          productId: item.productId,
          qty: received,
          type: 'in',
          sourceType: 'purchase',
          sourceId: id,
          reason: 'Resepsyon machandiz',
          userId: ctx.actor.id,
          deviceId: ctx.deviceId,
          createdAt: now,
        });
        await tx.update(products).set({ costPrice: item.unitCost }).where(eq(products.id, item.productId));
      }
    }
    await tx
      .update(purchases)
      .set({ status: 'received', total, receivedBy: ctx.actor.id, receivedAt: now })
      .where(eq(purchases.id, id));
    await audit(tx, ctx, { action: 'purchase.receive', entity: 'purchase', entityId: id, detail: { total } });
  });
  return getPurchase(db, id);
}

export async function cancelPurchase(db: DB, id: string, ctx: ServiceContext) {
  await db.transaction(async (tx) => {
    await loadDraft(tx, id);
    await tx.update(purchases).set({ status: 'cancelled' }).where(eq(purchases.id, id));
    await audit(tx, ctx, { action: 'purchase.cancel', entity: 'purchase', entityId: id });
  });
  return getPurchase(db, id);
}

/** A draft or a cancelled order never moved stock: it is really removed. The journal remembers it. */
export async function deletePurchase(db: DB, id: string, ctx: ServiceContext) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(purchases).where(eq(purchases.id, id)).for('update');
    if (!row) throw notFound('Bon d’achte a', 'PURCHASE_NOT_FOUND');
    if (row.status === 'received') {
      throw conflict('PURCHASE_RECEIVED', 'Machandiz bon sa a deja antre nan stock: li pa ka efase ankò');
    }
    const [supplier] = await tx.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, row.supplierId));
    await tx.delete(purchases).where(eq(purchases.id, id)); // its lines follow (on delete cascade)
    await audit(tx, ctx, {
      action: 'purchase.delete',
      entity: 'purchase',
      entityId: id,
      detail: { supplier: supplier?.name ?? null, total: row.total, status: row.status },
    });
  });
  return { id };
}
