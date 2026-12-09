import {
  CalcError,
  can,
  checkPayments,
  computeSale,
  refundShare,
  type SaleCreateInput,
  type SaleRefundInput,
} from '@mdmarket/shared';
import { and, count, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { DB } from '../../db/client.ts';
import { storeDayFilters } from '../../lib/dates.ts';
import {
  cashSessions,
  customers,
  payments,
  products,
  refundItems,
  refunds,
  saleItems,
  sales,
  stockMoves,
  users,
} from '../../db/schema.ts';
import { assertCan, audit, loadActiveActor, pageArgs, type ServiceContext, toDate } from '../../lib/context.ts';
import { newId } from '../../lib/crypto.ts';
import { badRequest, conflict, forbidden, isUniqueViolation, notFound } from '../../lib/errors.ts';
import { findOpenSession, getBalances, touchCustomerBalance } from '../customers/service.ts';
import { getSettings } from '../settings/service.ts';
import { getStockLevels } from '../stock/levels.ts';

// ---------------------------------------------------------------- read
export async function getSaleDetail(db: DB, id: string) {
  const sale = await db.query.sales.findFirst({
    where: eq(sales.id, id),
    with: {
      items: { orderBy: (t, { asc }) => [asc(t.id)] },
      payments: { orderBy: (t, { asc }) => [asc(t.id)] },
      refunds: { with: { items: true }, orderBy: (t, { asc }) => [asc(t.createdAt)] },
      user: { columns: { id: true, name: true } },
      customer: { columns: { id: true, name: true, phone: true } },
    },
  });
  if (!sale) throw notFound('Vant lan', 'SALE_NOT_FOUND');
  return sale;
}
export type SaleDetail = Awaited<ReturnType<typeof getSaleDetail>>;

export async function getSale(db: DB, id: string, ctx: ServiceContext) {
  const sale = await getSaleDetail(db, id);
  if (sale.userId !== ctx.actor.id && !can(ctx.actor.role, 'sale.read.all')) {
    throw forbidden('Ou ka wè sèlman pwòp vant ou');
  }
  return sale;
}

export interface SaleQuery {
  from?: string;
  to?: string;
  userId?: string;
  sessionId?: string;
  customerId?: string;
  status?: 'completed' | 'voided';
  number?: string;
  page: number;
  pageSize: number;
}

export async function listSales(db: DB, query: SaleQuery, ctx: ServiceContext) {
  const filters: SQL[] = [];
  // Cashiers only see their own sales.
  const userId = can(ctx.actor.role, 'sale.read.all') ? query.userId : ctx.actor.id;
  if (userId) filters.push(eq(sales.userId, userId));
  filters.push(...(await storeDayFilters(db, sales.createdAt, query)));
  if (query.sessionId) filters.push(eq(sales.sessionId, query.sessionId));
  if (query.customerId) filters.push(eq(sales.customerId, query.customerId));
  if (query.status) filters.push(eq(sales.status, query.status));
  if (query.number) filters.push(eq(sales.number, query.number));
  const where = filters.length ? and(...filters) : undefined;
  const { limit, offset } = pageArgs(query.page, query.pageSize);
  const [items, totalRows] = await Promise.all([
    db
      .select({
        id: sales.id,
        number: sales.number,
        status: sales.status,
        total: sales.total,
        discount: sales.discount,
        tax: sales.tax,
        userId: sales.userId,
        userName: users.name,
        customerId: sales.customerId,
        sessionId: sales.sessionId,
        deviceId: sales.deviceId,
        createdAt: sales.createdAt,
      })
      .from(sales)
      .innerJoin(users, eq(users.id, sales.userId))
      .where(where)
      .orderBy(desc(sales.createdAt), desc(sales.id))
      .limit(limit)
      .offset(offset),
    db.select({ n: count() }).from(sales).where(where),
  ]);
  return { items, total: totalRows[0]?.n ?? 0, page: query.page, pageSize: query.pageSize };
}

// ---------------------------------------------------------------- create
export interface CreateSaleResult {
  sale: SaleDetail;
  created: boolean;
}

/** SPEC §6.3. Idempotent on `input.id`. */
export async function createSale(db: DB, input: SaleCreateInput, ctx: ServiceContext): Promise<CreateSaleResult> {
  try {
    return await db.transaction((tx) => insertSale(tx, input, ctx));
  } catch (err) {
    // Two concurrent pushes of the same sale: the loser sees the winner's row.
    if (isUniqueViolation(err, 'sales_pkey')) return { sale: await getSaleDetail(db, input.id), created: false };
    if (isUniqueViolation(err, 'sales_number_unique')) throw saleNumberTaken(input.number);
    throw err;
  }
}

const saleNumberTaken = (number: string) =>
  conflict('SALE_NUMBER_TAKEN', 'Nimewo vant sa a deja itilize pa yon lòt vant', { number });

async function insertSale(tx: DB, input: SaleCreateInput, ctx: ServiceContext): Promise<CreateSaleResult> {
  const [existing] = await tx.select({ id: sales.id }).from(sales).where(eq(sales.id, input.id));
  if (existing) return { sale: await getSaleDetail(tx, input.id), created: false };

  assertCan(ctx.actor, 'sale.create');
  if (!ctx.deviceId) throw badRequest('DEVICE_REQUIRED', 'Yon vant dwe fèt sou yon aparèy anrejistre');

  // Pure checks first (totals, payments): an op that can never succeed must not
  // wait for its dependencies, or sync would retry it forever.
  let totals;
  try {
    totals = computeSale(
      input.items.map((i) => ({ unitPrice: i.unitPrice, qty: i.qty, discount: i.discount ?? 0, taxRate: i.taxRate })),
      input.cartDiscount ?? 0,
      { pricesIncludeTax: input.pricesIncludeTax },
    );
  } catch (err) {
    if (err instanceof CalcError) throw badRequest(err.code, err.message);
    throw err;
  }
  const sent = input.totals;
  if (
    sent.subtotal !== totals.subtotal ||
    sent.discount !== totals.discount ||
    sent.tax !== totals.tax ||
    sent.total !== totals.total
  ) {
    throw badRequest('TOTALS_MISMATCH', 'Total vant lan pa koresponn ak kalkil sèvè a', {
      expected: { subtotal: totals.subtotal, discount: totals.discount, tax: totals.tax, total: totals.total },
      received: sent,
    });
  }

  const check = checkPayments(totals.total, input.payments, input.changeDue);
  if (!check.ok) throw badRequest('PAYMENT_INVALID', 'Peman yo pa kòrèk', { errors: check.errors });
  if (input.payments.some((p) => p.method === 'credit') && !input.customerId) {
    throw badRequest('CUSTOMER_REQUIRED', 'Fòk ou chwazi yon kliyan pou vann a kredi');
  }

  const [dup] = await tx.select({ id: sales.id }).from(sales).where(eq(sales.number, input.number));
  if (dup) throw saleNumberTaken(input.number);

  // Session ------------------------------------------------------------------
  const [session] = await tx.select().from(cashSessions).where(eq(cashSessions.id, input.sessionId));
  if (!session) throw notFound('Sesyon kès la', 'SESSION_NOT_FOUND', true);
  if (session.deviceId !== ctx.deviceId) {
    throw conflict('SESSION_DEVICE_MISMATCH', 'Sesyon kès la pa pou aparèy sa a');
  }
  const createdAt = new Date(input.createdAt);
  if (session.closedAt && createdAt > session.closedAt) {
    throw conflict('SESSION_CLOSED', 'Kès la te deja fèmen lè vant sa a fèt');
  }

  // Products & customer -----------------------------------------------------
  const productIds = [...new Set(input.items.map((i) => i.productId))];
  const productRows = await tx.select().from(products).where(inArray(products.id, productIds));
  if (productRows.length !== productIds.length) {
    const known = new Set(productRows.map((p) => p.id));
    throw badRequest('PRODUCT_NOT_FOUND', 'Gen pwodwi nan vant lan ki pa egziste', {
      missing: productIds.filter((id) => !known.has(id)),
    });
  }
  const productById = new Map(productRows.map((p) => [p.id, p]));

  let customer: typeof customers.$inferSelect | undefined;
  if (input.customerId) {
    [customer] = await tx.select().from(customers).where(eq(customers.id, input.customerId));
    if (!customer) throw notFound('Kliyan an', 'CUSTOMER_NOT_FOUND', true);
  }

  // Discount authorisation -----------------------------------------------------
  let discountApprovedBy: string | null = null;
  if (totals.discount > 0 && !can(ctx.actor.role, 'sale.discount.unlimited')) {
    const settings = await getSettings(tx);
    const pct = totals.subtotal > 0 ? (totals.discount * 100) / totals.subtotal : 0;
    if (pct > settings.cashierMaxDiscountPct + 1e-9) {
      const approver = input.discountApprovedBy ? await loadActiveActor(tx, input.discountApprovedBy) : undefined;
      if (!approver || !can(approver.role, 'sale.discount.unlimited')) {
        throw forbidden('Rabè sa a depase limit ou; fòk yon manadjè otorize l', 'DISCOUNT_NOT_ALLOWED', {
          maxPct: settings.cashierMaxDiscountPct,
          pct: Math.round(pct * 100) / 100,
        });
      }
      discountApprovedBy = approver.id;
    }
  } else if (totals.discount > 0 && input.discountApprovedBy) {
    discountApprovedBy = input.discountApprovedBy;
  }

  // Write -------------------------------------------------------------------
  await tx.insert(sales).values({
    id: input.id,
    number: input.number,
    deviceId: ctx.deviceId,
    sessionId: session.id,
    userId: ctx.actor.id,
    customerId: customer?.id ?? null,
    subtotal: totals.subtotal,
    lineDiscount: totals.lineDiscount,
    cartDiscount: totals.cartDiscount,
    discount: totals.discount,
    tax: totals.tax,
    total: totals.total,
    changeDue: input.changeDue,
    pricesIncludeTax: input.pricesIncludeTax,
    discountApprovedBy,
    note: input.note ?? null,
    createdAt,
  });
  await tx.insert(saleItems).values(
    input.items.map((item, idx) => {
      const product = productById.get(item.productId)!;
      const line = totals.lines[idx]!;
      return {
        id: item.id,
        saleId: input.id,
        productId: item.productId,
        name: product.name,
        qty: item.qty,
        unitPrice: item.unitPrice,
        unitCost: product.costPrice,
        taxRate: item.taxRate,
        discount: line.discount,
        cartDiscountShare: line.cartDiscountShare,
        tax: line.tax,
        total: line.total,
      };
    }),
  );
  await tx.insert(payments).values(
    input.payments.map((p) => ({
      id: p.id,
      saleId: input.id,
      method: p.method,
      currency: p.currency,
      amount: p.amount,
      rate: p.rate,
      amountBase: p.amountBase,
      reference: p.reference ?? null,
    })),
  );
  await tx.insert(stockMoves).values(
    input.items.map((item) => ({
      id: newId(),
      productId: item.productId,
      qty: -item.qty,
      type: 'out' as const,
      sourceType: 'sale' as const,
      sourceId: input.id,
      userId: ctx.actor.id,
      deviceId: ctx.deviceId,
      createdAt,
    })),
  );

  // Alerts & journal ---------------------------------------------------------
  if (totals.discount > 0) {
    await audit(tx, ctx, {
      action: 'sale.discount',
      entity: 'sale',
      entityId: input.id,
      detail: { discount: totals.discount, subtotal: totals.subtotal, approvedBy: discountApprovedBy },
    });
  }
  const mismatched = input.items.filter((i) => productById.get(i.productId)!.salePrice !== i.unitPrice);
  if (mismatched.length > 0) {
    await audit(tx, ctx, {
      action: 'sale.price_mismatch',
      entity: 'sale',
      entityId: input.id,
      detail: {
        items: mismatched.map((i) => ({
          productId: i.productId,
          soldAt: i.unitPrice,
          catalogue: productById.get(i.productId)!.salePrice,
        })),
      },
    });
  }
  const levels = await getStockLevels(tx, productIds);
  const negative = productIds.filter((id) => (levels.get(id) ?? 0) < 0);
  if (negative.length > 0) {
    await audit(tx, ctx, {
      action: 'stock.negative',
      entity: 'sale',
      entityId: input.id,
      detail: { products: negative.map((id) => ({ productId: id, stock: levels.get(id) })) },
    });
  }
  if (customer) await touchCustomerBalance(tx, customer.id);
  if (customer && input.payments.some((p) => p.method === 'credit')) {
    const balance = (await getBalances(tx, [customer.id])).get(customer.id) ?? 0;
    if (balance > customer.creditLimit) {
      await audit(tx, ctx, {
        action: 'customer.credit_limit_exceeded',
        entity: 'customer',
        entityId: customer.id,
        detail: { saleId: input.id, balance, creditLimit: customer.creditLimit },
      });
    }
  }

  return { sale: await getSaleDetail(tx, input.id), created: true };
}

// ---------------------------------------------------------------- void
/** SPEC §6.4. Idempotent: voiding an already voided sale returns it. */
export async function voidSale(db: DB, saleId: string, reason: string, ctx: ServiceContext) {
  assertCan(ctx.actor, 'sale.void');
  return db.transaction(async (tx) => {
    const [sale] = await tx.select().from(sales).where(eq(sales.id, saleId)).for('update');
    if (!sale) throw notFound('Vant lan', 'SALE_NOT_FOUND', true);
    if (sale.status === 'voided') return getSaleDetail(tx, saleId);
    const [refunded] = await tx.select({ n: count() }).from(refunds).where(eq(refunds.saleId, saleId));
    if ((refunded?.n ?? 0) > 0) throw conflict('SALE_HAS_REFUNDS', 'Vant sa a gen retou deja; li pa ka anile');

    const now = new Date();
    await tx
      .update(sales)
      .set({ status: 'voided', voidReason: reason, voidedBy: ctx.actor.id, voidedAt: now })
      .where(eq(sales.id, saleId));
    const items = await tx.select().from(saleItems).where(eq(saleItems.saleId, saleId));
    await tx.insert(stockMoves).values(
      items.map((item) => ({
        id: newId(),
        productId: item.productId,
        qty: item.qty,
        type: 'in' as const,
        sourceType: 'void' as const,
        sourceId: saleId,
        reason,
        userId: ctx.actor.id,
        deviceId: ctx.deviceId,
        createdAt: now,
      })),
    );
    if (sale.customerId) await touchCustomerBalance(tx, sale.customerId);
    await audit(tx, ctx, {
      action: 'sale.void',
      entity: 'sale',
      entityId: saleId,
      detail: { number: sale.number, total: sale.total, reason },
    });
    return getSaleDetail(tx, saleId);
  });
}

// ---------------------------------------------------------------- refund
/** SPEC §6.5. Idempotent on `input.id`. */
export async function refundSale(db: DB, saleId: string, input: SaleRefundInput, ctx: ServiceContext) {
  assertCan(ctx.actor, 'sale.refund');
  return db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: refunds.id, saleId: refunds.saleId }).from(refunds).where(eq(refunds.id, input.id));
    if (existing) {
      if (existing.saleId !== saleId) throw conflict('REFUND_EXISTS', 'Retou sa a egziste deja pou yon lòt vant');
      return getSaleDetail(tx, saleId);
    }

    const [sale] = await tx.select().from(sales).where(eq(sales.id, saleId)).for('update');
    if (!sale) throw notFound('Vant lan', 'SALE_NOT_FOUND', true);
    if (sale.status !== 'completed') throw conflict('SALE_VOIDED', 'Vant sa a anile; pa ka gen retou');
    if (input.method === 'credit' && !sale.customerId) {
      throw badRequest('CUSTOMER_REQUIRED', 'Retou sou kredi mande yon vant ki gen kliyan');
    }

    const ids = input.items.map((i) => i.saleItemId);
    if (new Set(ids).size !== ids.length) throw badRequest('DUPLICATE_ITEM', 'Yon liy parèt plizyè fwa nan retou a');
    const items = await tx
      .select()
      .from(saleItems)
      .where(and(eq(saleItems.saleId, saleId), inArray(saleItems.id, ids)));
    if (items.length !== ids.length) throw badRequest('SALE_ITEM_NOT_FOUND', 'Gen liy ki pa fè pati vant sa a');
    const already = await tx
      .select({ saleItemId: refundItems.saleItemId, qty: sql<number>`sum(${refundItems.qty})::int` })
      .from(refundItems)
      .where(inArray(refundItems.saleItemId, ids))
      .groupBy(refundItems.saleItemId);
    const alreadyBy = new Map(already.map((r) => [r.saleItemId, Number(r.qty)]));
    const itemById = new Map(items.map((i) => [i.id, i]));

    const lines = input.items.map((req) => {
      const item = itemById.get(req.saleItemId)!;
      const remaining = item.qty - (alreadyBy.get(item.id) ?? 0);
      if (req.qty > remaining) {
        throw conflict('REFUND_QTY_EXCEEDED', 'Kantite retou a depase sa ki rete sou liy lan', {
          saleItemId: item.id,
          remaining,
        });
      }
      const before = item.qty - remaining;
      const amount = refundShare(item.total, item.qty, before, req.qty);
      const tax = refundShare(item.tax, item.qty, before, req.qty);
      return { item, qty: req.qty, amount, tax };
    });
    const amount = lines.reduce((sum, l) => sum + l.amount, 0);

    const session = ctx.deviceId ? await findOpenSession(tx, ctx.deviceId) : undefined;
    if (input.method === 'cash' && !session) {
      throw conflict('SESSION_REQUIRED', 'Fòk gen yon kès louvri sou aparèy la pou remèt lajan kach');
    }
    const restock = input.restock ?? true;
    const createdAt = toDate(input.createdAt);
    await tx.insert(refunds).values({
      id: input.id,
      saleId,
      sessionId: session?.id ?? null,
      userId: ctx.actor.id,
      deviceId: ctx.deviceId,
      reason: input.reason,
      method: input.method,
      amount,
      restock,
      createdAt,
    });
    await tx.insert(refundItems).values(
      lines.map((l) => ({
        id: newId(),
        refundId: input.id,
        saleItemId: l.item.id,
        productId: l.item.productId,
        qty: l.qty,
        amount: l.amount,
        tax: l.tax,
      })),
    );
    if (restock) {
      await tx.insert(stockMoves).values(
        lines.map((l) => ({
          id: newId(),
          productId: l.item.productId,
          qty: l.qty,
          type: 'in' as const,
          sourceType: 'refund' as const,
          sourceId: input.id,
          reason: input.reason,
          userId: ctx.actor.id,
          deviceId: ctx.deviceId,
          createdAt,
        })),
      );
    }
    if (sale.customerId) await touchCustomerBalance(tx, sale.customerId);
    await audit(tx, ctx, {
      action: 'sale.refund',
      entity: 'sale',
      entityId: saleId,
      detail: { refundId: input.id, amount, method: input.method, restock, reason: input.reason },
    });
    return getSaleDetail(tx, saleId);
  });
}
