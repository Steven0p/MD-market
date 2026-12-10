import { can, type ProductImportRow } from '@mdmarket/shared';
import { and, eq, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import type { DB } from '../../db/client.ts';
import { auditLog, categories, products, stockMoves } from '../../db/schema.ts';
import type { ServiceContext } from '../../lib/context.ts';
import { newId } from '../../lib/crypto.ts';
import { conflict, isUniqueViolation } from '../../lib/errors.ts';
import { getSettings } from '../settings/service.ts';

/**
 * Product import from a spreadsheet (SPEC §6.11). Each row is matched to an existing product by
 * barcode, then SKU, then (only for a row with neither) by name without case; otherwise it is
 * created. A dry run returns the same plan without writing. Rows in error are skipped, the others
 * are written in one transaction.
 */

export type ImportAction = 'create' | 'update' | 'unchanged' | 'error';

export interface ImportRowResult {
  row: number;
  name: string;
  action: ImportAction;
  productId?: string;
  /** Fields that change on an existing product. */
  changes?: string[];
  /** Their values before the import (categoryId as an id), for the preview. */
  before?: Record<string, unknown>;
  /** Opening stock added (new products only). */
  stock?: number;
  /** A remark that does not stop the row, e.g. a stock given for an existing product. */
  note?: string;
  error?: { code: string; message: string };
}

export interface ImportResult {
  dryRun: boolean;
  created: number;
  updated: number;
  unchanged: number;
  failed: number;
  /** Categories that the import creates (or would create). */
  newCategories: string[];
  rows: ImportRowResult[];
}

type ProductRow = typeof products.$inferSelect;
type ProductPatch = Partial<typeof products.$inferInsert>;

const OPENING_STOCK_REASON = 'Stock inisyal (enpòtasyon)';
const key = (s: string) => s.trim().toLowerCase();
const chunks = <T>(items: T[], size = 200): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));

export async function importProducts(
  db: DB,
  input: { dryRun: boolean; rows: ProductImportRow[] },
  ctx: ServiceContext,
): Promise<ImportResult> {
  if (input.dryRun) return { ...(await plan(db, input.rows, ctx)).result, dryRun: true };
  try {
    return await db.transaction(async (tx) => {
      const p = await plan(tx, input.rows, ctx);
      await write(tx, p, ctx);
      return p.result;
    });
  } catch (err) {
    // Another user created the same barcode/SKU between the plan and the write.
    if (isUniqueViolation(err)) throw conflict('IMPORT_CONFLICT', 'Yon lòt moun chanje pwodwi yo an menm tan: eseye ankò');
    throw err;
  }
}

interface Plan {
  result: ImportResult;
  categories: { id: string; name: string }[];
  creates: (typeof products.$inferInsert)[];
  updates: { id: string; patch: ProductPatch; before: ProductRow }[];
  openingStock: { productId: string; qty: number }[];
}

async function plan(db: DB, rows: ProductImportRow[], ctx: ServiceContext): Promise<Plan> {
  const settings = await getSettings(db);
  const canPrice = can(ctx.actor.role, 'price.change');
  const canStock = can(ctx.actor.role, 'stock.manage');

  // Existing products that a row could match.
  const barcodes = [...new Set(rows.flatMap((r) => (r.barcode ? [r.barcode] : [])))];
  const skus = [...new Set(rows.flatMap((r) => (r.sku ? [r.sku] : [])))];
  const names = [...new Set(rows.filter((r) => !r.barcode && !r.sku).map((r) => key(r.name)))];
  const conditions: SQL[] = [];
  if (barcodes.length) conditions.push(inArray(products.barcode, barcodes));
  if (skus.length) conditions.push(inArray(products.sku, skus));
  if (names.length) conditions.push(inArray(sql`lower(${products.name})`, names));
  const existing = conditions.length ? await db.select().from(products).where(and(isNull(products.deletedAt), or(...conditions))) : [];
  const byBarcode = new Map(existing.filter((p) => p.barcode).map((p) => [p.barcode!, p]));
  const bySku = new Map(existing.filter((p) => p.sku).map((p) => [p.sku!, p]));
  const byName = new Map<string, ProductRow[]>();
  for (const p of existing) byName.set(key(p.name), [...(byName.get(key(p.name)) ?? []), p]);

  const categoryIds = new Map((await db.select().from(categories).where(isNull(categories.deletedAt))).map((c) => [key(c.name), c.id]));
  const newCategories = new Map<string, { id: string; name: string }>();

  const seenBarcode = new Map<string, number>();
  const seenSku = new Map<string, number>();
  const seenProduct = new Map<string, number>();
  const out: Plan = {
    result: { dryRun: false, created: 0, updated: 0, unchanged: 0, failed: 0, newCategories: [], rows: [] },
    categories: [],
    creates: [],
    updates: [],
    openingStock: [],
  };
  const fail = (row: ProductImportRow, code: string, message: string) => {
    out.result.failed++;
    out.result.rows.push({ row: row.row, name: row.name, action: 'error', error: { code, message } });
  };

  for (const row of rows) {
    const barcode = row.barcode || null;
    const sku = row.sku || null;
    if (barcode && seenBarcode.has(barcode)) {
      fail(row, 'DUPLICATE_IN_FILE', `Kòd ba sa a deja sou liy ${seenBarcode.get(barcode)}`);
      continue;
    }
    if (sku && seenSku.has(sku)) {
      fail(row, 'DUPLICATE_IN_FILE', `SKU sa a deja sou liy ${seenSku.get(sku)}`);
      continue;
    }

    const matchB = barcode ? byBarcode.get(barcode) : undefined;
    const matchS = sku ? bySku.get(sku) : undefined;
    if (matchB && matchS && matchB.id !== matchS.id) {
      fail(row, 'BARCODE_SKU_MISMATCH', `Kòd ba a se pou « ${matchB.name} », SKU a se pou « ${matchS.name} »`);
      continue;
    }
    let target = matchB ?? matchS;
    if (!target && !barcode && !sku) {
      const same = byName.get(key(row.name)) ?? [];
      if (same.length > 1) {
        fail(row, 'AMBIGUOUS_NAME', 'Plizyè pwodwi gen non sa a: mete kòd ba a oswa SKU a');
        continue;
      }
      target = same[0];
    }
    if (target && seenProduct.has(target.id)) {
      fail(row, 'DUPLICATE_IN_FILE', `Menm pwodwi a deja sou liy ${seenProduct.get(target.id)}`);
      continue;
    }

    let categoryId: string | undefined;
    if (row.category) {
      const k = key(row.category);
      categoryId = categoryIds.get(k) ?? newCategories.get(k)?.id;
      if (!categoryId) {
        categoryId = newId();
        newCategories.set(k, { id: categoryId, name: row.category.trim() });
      }
    }

    if (!target) {
      if (row.stock && !canStock) {
        fail(row, 'FORBIDDEN', 'Ou pa gen dwa pou mete stock');
        continue;
      }
      const id = newId();
      out.creates.push({
        id,
        name: row.name,
        sku,
        barcode,
        categoryId: categoryId ?? null,
        salePrice: row.salePrice,
        costPrice: row.costPrice ?? 0,
        taxRate: row.taxRate ?? settings.defaultTaxRate,
        minStock: row.minStock ?? 0,
        quickKey: row.quickKey ?? false,
        active: true,
      });
      if (row.stock) out.openingStock.push({ productId: id, qty: row.stock });
      out.result.created++;
      out.result.rows.push({ row: row.row, name: row.name, action: 'create', productId: id, ...(row.stock ? { stock: row.stock } : {}) });
    } else {
      const patch: ProductPatch = {};
      const set = <K extends keyof ProductPatch>(field: K, value: ProductPatch[K] | undefined) => {
        if (value !== undefined && value !== target[field as keyof ProductRow]) patch[field] = value;
      };
      set('name', row.name);
      set('sku', sku ?? undefined);
      set('barcode', barcode ?? undefined);
      set('categoryId', categoryId);
      set('salePrice', row.salePrice);
      set('costPrice', row.costPrice);
      set('taxRate', row.taxRate);
      set('minStock', row.minStock);
      set('quickKey', row.quickKey);
      if (!target.active) patch.active = true; // importing it again puts it back on sale
      const changes = Object.keys(patch);
      if (!canPrice && ('salePrice' in patch || 'costPrice' in patch)) {
        fail(row, 'FORBIDDEN', 'Ou pa gen dwa pou chanje pri');
        continue;
      }
      const note = row.stock ? 'Stock la pa chanje pou yon pwodwi ki egziste (fè yon envantè)' : undefined;
      if (changes.length === 0) {
        out.result.unchanged++;
        out.result.rows.push({ row: row.row, name: row.name, action: 'unchanged', productId: target.id, ...(note ? { note } : {}) });
      } else {
        out.updates.push({ id: target.id, patch, before: target });
        out.result.updated++;
        const before = Object.fromEntries(changes.map((f) => [f, target[f as keyof ProductRow]]));
        out.result.rows.push({ row: row.row, name: row.name, action: 'update', productId: target.id, changes, before, ...(note ? { note } : {}) });
      }
      seenProduct.set(target.id, row.row);
    }
    if (barcode) seenBarcode.set(barcode, row.row);
    if (sku) seenSku.set(sku, row.row);
  }

  // Only the categories a kept row uses.
  const used = new Set([...out.creates.map((c) => c.categoryId), ...out.updates.map((u) => u.patch.categoryId)]);
  out.categories = [...newCategories.values()].filter((c) => used.has(c.id));
  out.result.newCategories = out.categories.map((c) => c.name);
  return out;
}

async function write(tx: DB, p: Plan, ctx: ServiceContext): Promise<void> {
  const who = { userId: ctx.actor.id, deviceId: ctx.deviceId, ip: ctx.ip };
  const audits: (typeof auditLog.$inferInsert)[] = [];

  if (p.categories.length) {
    await tx.insert(categories).values(p.categories);
    for (const c of p.categories) audits.push({ ...who, action: 'category.create', entity: 'category', entityId: c.id });
  }
  for (const batch of chunks(p.creates)) await tx.insert(products).values(batch);
  for (const c of p.creates) {
    audits.push({
      ...who,
      action: 'product.create',
      entity: 'product',
      entityId: c.id,
      detail: { name: c.name, salePrice: c.salePrice, costPrice: c.costPrice, import: true },
    });
  }
  for (const u of p.updates) {
    await tx.update(products).set(u.patch).where(eq(products.id, u.id));
    if ('salePrice' in u.patch || 'costPrice' in u.patch) {
      audits.push({
        ...who,
        action: 'product.price_change',
        entity: 'product',
        entityId: u.id,
        detail: {
          salePrice: { from: u.before.salePrice, to: u.patch.salePrice ?? u.before.salePrice },
          costPrice: { from: u.before.costPrice, to: u.patch.costPrice ?? u.before.costPrice },
          import: true,
        },
      });
    }
    const others = Object.keys(u.patch).filter((k) => k !== 'salePrice' && k !== 'costPrice');
    if (others.length) audits.push({ ...who, action: 'product.update', entity: 'product', entityId: u.id, detail: { changed: others, import: true } });
  }
  const moves = p.openingStock.map((s) => ({
    id: newId(),
    productId: s.productId,
    qty: s.qty,
    type: 'in' as const,
    sourceType: 'manual' as const,
    reason: OPENING_STOCK_REASON,
    userId: ctx.actor.id,
    deviceId: ctx.deviceId,
  }));
  for (const batch of chunks(moves)) await tx.insert(stockMoves).values(batch);
  for (const m of moves) {
    audits.push({
      ...who,
      action: 'stock.move',
      entity: 'product',
      entityId: m.productId,
      detail: { moveId: m.id, type: 'in', qty: m.qty, reason: OPENING_STOCK_REASON },
    });
  }
  const { created, updated, unchanged, failed } = p.result;
  audits.push({ ...who, action: 'product.import', entity: 'product', detail: { created, updated, unchanged, failed, rows: p.result.rows.length } });
  for (const batch of chunks(audits, 500)) await tx.insert(auditLog).values(batch);
}
