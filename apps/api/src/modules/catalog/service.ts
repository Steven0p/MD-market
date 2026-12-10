import type { ProductCreateInput, ProductUpdateInput } from '@mdmarket/shared';
import { and, asc, count, eq, ilike, isNull, or, type SQL } from 'drizzle-orm';
import type { DB } from '../../db/client.ts';
import { categories, products, purchaseItems, purchases } from '../../db/schema.ts';
import { assertCan, audit, type Page, pageArgs, type ServiceContext } from '../../lib/context.ts';
import { newId } from '../../lib/crypto.ts';
import { badRequest, conflict, isForeignKeyViolation, isUniqueViolation, notFound } from '../../lib/errors.ts';
import { getSettings } from '../settings/service.ts';
import { getStockLevels } from '../stock/levels.ts';

// ---------------------------------------------------------------- categories
export function listCategories(db: DB, active?: boolean) {
  return db
    .select()
    .from(categories)
    .where(and(isNull(categories.deletedAt), active === undefined ? undefined : eq(categories.active, active)))
    .orderBy(asc(categories.name));
}

export async function createCategory(db: DB, input: { id?: string; name: string }, ctx: ServiceContext) {
  const id = input.id ?? newId();
  try {
    await db.insert(categories).values({ id, name: input.name });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('CATEGORY_EXISTS', 'Kategori sa a egziste deja');
    throw err;
  }
  await audit(db, ctx, { action: 'category.create', entity: 'category', entityId: id });
  const [row] = await db.select().from(categories).where(eq(categories.id, id));
  return row!;
}

export async function updateCategory(
  db: DB,
  id: string,
  input: { name?: string; active?: boolean },
  ctx: ServiceContext,
) {
  let rows;
  try {
    rows = await db.update(categories).set(input).where(and(eq(categories.id, id), isNull(categories.deletedAt))).returning();
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('CATEGORY_EXISTS', 'Kategori sa a egziste deja');
    throw err;
  }
  if (!rows[0]) throw notFound('Kategori a', 'CATEGORY_NOT_FOUND');
  await audit(db, ctx, { action: 'category.update', entity: 'category', entityId: id, detail: input });
  return rows[0];
}

/** Its products are kept, without a category. */
export async function deleteCategory(db: DB, id: string, ctx: ServiceContext) {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(categories)
      .set({ deletedAt: new Date(), active: false })
      .where(and(eq(categories.id, id), isNull(categories.deletedAt)))
      .returning({ name: categories.name });
    if (!row) throw notFound('Kategori a', 'CATEGORY_NOT_FOUND');
    const moved = await tx.update(products).set({ categoryId: null }).where(eq(products.categoryId, id)).returning({ id: products.id });
    await audit(tx, ctx, { action: 'category.delete', entity: 'category', entityId: id, detail: { name: row.name, products: moved.length } });
  });
  return { id };
}

// ---------------------------------------------------------------- products
export type ProductRow = typeof products.$inferSelect;
export type ProductWithStock = ProductRow & { stock: number };

export interface ProductQuery {
  q?: string;
  barcode?: string;
  categoryId?: string;
  active?: boolean;
  /** Deleted products too (names on old purchases and inventories). */
  deleted?: boolean;
  page: number;
  pageSize: number;
}

async function withStock(db: DB, rows: ProductRow[]): Promise<ProductWithStock[]> {
  const levels = await getStockLevels(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => ({ ...r, stock: levels.get(r.id) ?? 0 }));
}

export async function listProducts(db: DB, query: ProductQuery): Promise<Page<ProductWithStock>> {
  const filters: SQL[] = [];
  if (!query.deleted) filters.push(isNull(products.deletedAt));
  if (query.q) {
    const q = query.q.trim();
    filters.push(or(ilike(products.name, `%${escapeLike(q)}%`), eq(products.sku, q), eq(products.barcode, q))!);
  }
  if (query.barcode) filters.push(eq(products.barcode, query.barcode));
  if (query.categoryId) filters.push(eq(products.categoryId, query.categoryId));
  if (query.active !== undefined) filters.push(eq(products.active, query.active));
  const where = filters.length ? and(...filters) : undefined;
  const { limit, offset } = pageArgs(query.page, query.pageSize);

  const [rows, totalRows] = await Promise.all([
    db.select().from(products).where(where).orderBy(asc(products.name), asc(products.id)).limit(limit).offset(offset),
    db.select({ n: count() }).from(products).where(where),
  ]);
  return { items: await withStock(db, rows), total: totalRows[0]?.n ?? 0, page: query.page, pageSize: query.pageSize };
}

export async function getProduct(db: DB, id: string): Promise<ProductWithStock> {
  const [row] = await db.select().from(products).where(and(eq(products.id, id), isNull(products.deletedAt)));
  if (!row) throw notFound('Pwodwi a', 'PRODUCT_NOT_FOUND');
  const [withLevel] = await withStock(db, [row]);
  return withLevel!;
}

function mapProductWriteError(err: unknown): never {
  if (isUniqueViolation(err, 'products_barcode_unique')) throw conflict('BARCODE_TAKEN', 'Kòd ba sa a deja itilize');
  if (isUniqueViolation(err, 'products_sku_unique')) throw conflict('SKU_TAKEN', 'SKU sa a deja itilize');
  if (isUniqueViolation(err)) throw conflict('PRODUCT_EXISTS', 'Pwodwi sa a egziste deja');
  if (isForeignKeyViolation(err)) throw badRequest('CATEGORY_NOT_FOUND', 'Kategori a pa egziste');
  throw err;
}

export async function createProduct(db: DB, input: ProductCreateInput, ctx: ServiceContext) {
  const id = input.id ?? newId();
  const taxRate = input.taxRate ?? (await getSettings(db)).defaultTaxRate;
  try {
    await db.insert(products).values({
      id,
      sku: input.sku || null,
      barcode: input.barcode || null,
      name: input.name,
      categoryId: input.categoryId ?? null,
      costPrice: input.costPrice ?? 0,
      salePrice: input.salePrice,
      taxRate,
      minStock: input.minStock ?? 0,
      quickKey: input.quickKey ?? false,
      active: input.active ?? true,
    });
  } catch (err) {
    mapProductWriteError(err);
  }
  await audit(db, ctx, {
    action: 'product.create',
    entity: 'product',
    entityId: id,
    detail: { name: input.name, salePrice: input.salePrice, costPrice: input.costPrice ?? 0 },
  });
  return getProduct(db, id);
}

export async function updateProduct(db: DB, id: string, input: ProductUpdateInput, ctx: ServiceContext) {
  const [current] = await db.select().from(products).where(and(eq(products.id, id), isNull(products.deletedAt)));
  if (!current) throw notFound('Pwodwi a', 'PRODUCT_NOT_FOUND');

  const priceChanged =
    (input.salePrice !== undefined && input.salePrice !== current.salePrice) ||
    (input.costPrice !== undefined && input.costPrice !== current.costPrice);
  if (priceChanged) assertCan(ctx.actor, 'price.change');

  const patch: Partial<typeof products.$inferInsert> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    (patch as Record<string, unknown>)[key] = (key === 'sku' || key === 'barcode') && value === '' ? null : value;
  }
  if (Object.keys(patch).length > 0) {
    try {
      await db.update(products).set(patch).where(eq(products.id, id));
    } catch (err) {
      mapProductWriteError(err);
    }
  }

  if (priceChanged) {
    await audit(db, ctx, {
      action: 'product.price_change',
      entity: 'product',
      entityId: id,
      detail: {
        salePrice: { from: current.salePrice, to: input.salePrice ?? current.salePrice },
        costPrice: { from: current.costPrice, to: input.costPrice ?? current.costPrice },
      },
    });
  }
  const others = Object.keys(patch).filter((k) => k !== 'salePrice' && k !== 'costPrice');
  if (others.length > 0) {
    await audit(db, ctx, { action: 'product.update', entity: 'product', entityId: id, detail: { changed: others } });
  }
  return getProduct(db, id);
}

/** Gone from the lists and the registers; past sales keep it. Its codes can be used again. */
export async function deleteProduct(db: DB, id: string, ctx: ServiceContext) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(products).where(and(eq(products.id, id), isNull(products.deletedAt))).for('update');
    if (!row) throw notFound('Pwodwi a', 'PRODUCT_NOT_FOUND');
    const [draft] = await tx
      .select({ id: purchases.id })
      .from(purchaseItems)
      .innerJoin(purchases, eq(purchases.id, purchaseItems.purchaseId))
      .where(and(eq(purchaseItems.productId, id), eq(purchases.status, 'draft')))
      .limit(1);
    if (draft) throw conflict('PRODUCT_IN_DRAFT', 'Pwodwi sa a nan yon bon d’achte ki poko resevwa. Retire l nan bon an anvan.');
    const stock = (await getStockLevels(tx, [id])).get(id) ?? 0;
    await tx.update(products).set({ deletedAt: new Date(), active: false, quickKey: false }).where(eq(products.id, id));
    await audit(tx, ctx, {
      action: 'product.delete',
      entity: 'product',
      entityId: id,
      detail: { name: row.name, barcode: row.barcode, sku: row.sku, stock },
    });
  });
  return { id };
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}
