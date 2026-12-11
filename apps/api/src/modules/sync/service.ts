import { DEFAULT_SETTINGS, localDateKey, type Permission, type SyncOpType, syncOpDataSchemas, type SyncPushInput } from '@mdmarket/shared';
import { asc, eq, gt, inArray, like, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import type { DB } from '../../db/client.ts';
import { categories, customers, devices, products, sales, settings, stockMoves, syncOps, users } from '../../db/schema.ts';
import { assertCan, loadActorAt, type ServiceContext } from '../../lib/context.ts';
import { AppError, notFound } from '../../lib/errors.ts';
import type { DeviceInfo } from '../../lib/http.ts';
import { closeSession, openSession } from '../cash-sessions/service.ts';
import { createCustomerPayment, getBalances, upsertCustomer } from '../customers/service.ts';
import { createSale, getSaleDetail, refundSale, voidSale } from '../sales/service.ts';
import { getSettings } from '../settings/service.ts';
import { getStockLevels } from '../stock/levels.ts';
import { createMove } from '../stock/service.ts';

// ---------------------------------------------------------------- push
type Data<T extends SyncOpType> = z.infer<(typeof syncOpDataSchemas)[T]>;
type Handler<T extends SyncOpType> = (db: DB, data: Data<T>, ctx: ServiceContext) => Promise<Record<string, unknown>>;

/** Permission checked for the actor before the op runs (services check more). */
const OP_PERMISSION: Record<SyncOpType, Permission> = {
  'cash_session.open': 'sale.create',
  'cash_session.close': 'sale.create',
  'sale.create': 'sale.create',
  'sale.void': 'sale.void',
  'sale.refund': 'sale.refund',
  'stock_move.create': 'stock.manage',
  'customer.upsert': 'customer.write',
  'customer_payment.create': 'customer.write',
};

const handlers: { [T in SyncOpType]: Handler<T> } = {
  'cash_session.open': async (db, d, ctx) => ({ id: (await openSession(db, d, ctx)).id }),
  'cash_session.close': async (db, { sessionId, ...rest }, ctx) => {
    const s = await closeSession(db, sessionId, rest, ctx);
    return { id: s.id, diffHtg: s.diffHtg, diffUsd: s.diffUsd };
  },
  'sale.create': async (db, d, ctx) => {
    const r = await createSale(db, d, ctx);
    return { id: r.sale.id, number: r.sale.number, created: r.created };
  },
  'sale.void': async (db, d, ctx) => ({ id: (await voidSale(db, d.saleId, d.reason, ctx)).id }),
  'sale.refund': async (db, { saleId, ...rest }, ctx) => {
    await refundSale(db, saleId, rest, ctx);
    return { id: rest.id };
  },
  'stock_move.create': async (db, d, ctx) => ({ id: (await createMove(db, d, ctx)).id }),
  'customer.upsert': async (db, d, ctx) => ({ id: (await upsertCustomer(db, d, ctx)).id }),
  'customer_payment.create': async (db, { customerId, ...rest }, ctx) => ({
    id: (await createCustomerPayment(db, customerId, rest, ctx)).id,
  }),
};

export type OpStatus = 'done' | 'failed' | 'conflict';
export interface OpResult {
  opId: string;
  status: OpStatus;
  result?: Record<string, unknown>;
  error?: { code: string; message: string; details?: unknown };
}

function classify(err: unknown, log: FastifyBaseLogger): Omit<OpResult, 'opId'> {
  if (err instanceof z.ZodError) {
    return { status: 'conflict', error: { code: 'VALIDATION_ERROR', message: 'Done operasyon an envalid', details: err.issues } };
  }
  if (err instanceof AppError) {
    const status: OpStatus = err.retryable || err.status >= 500 ? 'failed' : 'conflict';
    return { status, error: err.toBody().error };
  }
  log.error({ err }, 'sync op failed');
  return { status: 'failed', error: { code: 'INTERNAL_ERROR', message: 'Erè sèvè; n ap eseye ankò' } };
}

/** SPEC §9.2: ops are applied in order, each on its own; results are per op. */
export async function push(db: DB, device: DeviceInfo, input: SyncPushInput, ip: string | null, log: FastifyBaseLogger) {
  const results: OpResult[] = [];
  const known = await db
    .select()
    .from(syncOps)
    .where(
      inArray(
        syncOps.opId,
        input.ops.map((o) => o.opId),
      ),
    );
  const knownById = new Map(known.map((k) => [k.opId, k]));

  for (const op of input.ops) {
    const previous = knownById.get(op.opId);
    if (previous) {
      results.push({ opId: op.opId, status: previous.status as OpStatus, ...(previous.result as object) });
      continue;
    }
    let outcome: Omit<OpResult, 'opId'>;
    try {
      const when = op.data.createdAt ?? op.data.openedAt ?? op.data.closedAt;
      const actor = await loadActorAt(db, op.actorId, typeof when === 'string' ? when : undefined);
      if (!actor) throw new AppError(403, 'ACTOR_INVALID', 'Itilizatè ki fè aksyon an pa egziste oswa li pa aktif');
      assertCan(actor, OP_PERMISSION[op.type]);
      const data = syncOpDataSchemas[op.type].parse(op.data);
      const ctx: ServiceContext = { actor, deviceId: device.id, ip };
      const handler = handlers[op.type] as Handler<typeof op.type>;
      outcome = { status: 'done', result: await handler(db, data as never, ctx) };
    } catch (err) {
      outcome = classify(err, log);
    }
    if (outcome.status !== 'failed') {
      const stored = outcome.status === 'done' ? { result: outcome.result } : { error: outcome.error };
      await db
        .insert(syncOps)
        .values({ opId: op.opId, deviceId: device.id, type: op.type, status: outcome.status, result: stored })
        .onConflictDoNothing();
    }
    results.push({ opId: op.opId, ...outcome });
  }
  await db.update(devices).set({ lastSeenAt: sql`now()` }).where(eq(devices.id, device.id));
  return { results };
}

// ---------------------------------------------------------------- pull
/** Same number as in drizzle/0003_sync_barrier.sql. */
const SYNC_LOCK = 7305;

/**
 * The highest version that no transaction is still writing: the cursor must not go past it.
 * Null when writers were busy all along; the register then keeps its cursor and asks again later.
 */
async function settledVersion(db: DB): Promise<number | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 40));
    // The sequence is read before the lock is tried, and the lock goes with this one statement.
    const res = (await db.execute(
      sql`select last_value, pg_try_advisory_xact_lock(${SYNC_LOCK}::bigint) as settled from sync_version_seq`,
    )) as unknown as { rows: { last_value: string; settled: boolean }[] };
    const row = res.rows[0];
    if (row?.settled) return Number(row.last_value);
  }
  return null;
}

/** SPEC §9.3: everything that changed since `since` (a global version cursor). */
export async function pull(db: DB, device: DeviceInfo, since: number, limit: number) {
  const settled = (await settledVersion(db)) ?? since;
  const [productRows, categoryRows, userRows, customerRows, deviceRows, settingsRows, moveMax] = await Promise.all([
    db.select().from(products).where(gt(products.version, since)).orderBy(asc(products.version)).limit(limit),
    db.select().from(categories).where(gt(categories.version, since)).orderBy(asc(categories.version)).limit(limit),
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        active: users.active,
        pinHash: users.pinHash,
        updatedAt: users.updatedAt,
        version: users.version,
      })
      .from(users)
      .where(gt(users.version, since))
      .orderBy(asc(users.version))
      .limit(limit),
    db.select().from(customers).where(gt(customers.version, since)).orderBy(asc(customers.version)).limit(limit),
    db
      .select({ id: devices.id, name: devices.name, prefix: devices.prefix, active: devices.active, version: devices.version })
      .from(devices)
      .where(gt(devices.version, since))
      .orderBy(asc(devices.version))
      .limit(limit),
    db.select().from(settings).where(gt(settings.version, since)),
    db
      .select({ max: sql<number | null>`max(${stockMoves.version})` })
      .from(stockMoves)
      .where(gt(stockMoves.version, since)),
  ]);

  const lists = [productRows, categoryRows, userRows, customerRows, deviceRows];
  const full = lists.filter((l) => l.length === limit);
  let cursor: number;
  if (full.length > 0) {
    // Resume from the least advanced truncated list; others may resend a few rows (idempotent upserts).
    cursor = Math.min(...full.map((l) => Number(l[l.length - 1]!.version)));
  } else {
    const versions = [
      ...lists.flatMap((l) => l.map((r) => Number(r.version))),
      ...settingsRows.map((r) => Number(r.version)),
      Number(moveMax[0]?.max ?? 0),
    ];
    cursor = Math.max(since, ...versions);
  }
  // Rows above `settled` are sent now and again next time (idempotent upserts).
  cursor = Math.max(since, Math.min(cursor, settled));
  const hasMore = full.length > 0 && cursor > since;
  // Cut short with nowhere to resume from (someone is still writing): the register must ask again soon.
  const incomplete = full.length > 0 && !hasMore;

  // Stock levels for products that moved since the cursor.
  const moved = await db
    .selectDistinct({ productId: stockMoves.productId })
    .from(stockMoves)
    .where(gt(stockMoves.version, since));
  const levels = await getStockLevels(
    db,
    moved.map((m) => m.productId),
  );
  const balances = await getBalances(
    db,
    customerRows.map((c) => c.id),
  );

  // Today's last sale number for this register: a register whose local data was wiped
  // (reinstall, cleared browser) resumes after it instead of reusing numbers (SPEC §4.1).
  const today = localDateKey(new Date(), (await getSettings(db)).timezone);
  const [seqRow] = await db
    .select({ seq: sql<number | null>`max(cast(split_part(${sales.number}, '-', 3) as int))` })
    .from(sales)
    .where(like(sales.number, `${device.prefix}-${today}-%`));

  await db.update(devices).set({ lastSeenAt: sql`now()` }).where(eq(devices.id, device.id));
  return {
    cursor,
    hasMore,
    incomplete,
    serverTime: new Date().toISOString(),
    changes: {
      products: productRows,
      categories: categoryRows,
      users: userRows,
      customers: customerRows.map((c) => ({ ...c, balance: balances.get(c.id) ?? 0 })),
      devices: deviceRows,
      settings: settingsRows[0] ? { ...DEFAULT_SETTINGS, ...(settingsRows[0].data as object) } : null,
    },
    stock: [...levels.entries()].map(([productId, qty]) => ({ productId, qty })),
    saleSeq: { date: today, seq: Number(seqRow?.seq ?? 0) },
  };
}

// ---------------------------------------------------------------- refund lookup
/**
 * A register looks up a sale made on another device so it can refund it (online only).
 * Device auth is enough to read it: the refund itself still needs a manager (sale.refund).
 * Costs are left out on purpose.
 */
export async function lookupSaleForRefund(db: DB, number: string) {
  const [row] = await db.select({ id: sales.id }).from(sales).where(eq(sales.number, number.trim().toUpperCase()));
  if (!row) throw notFound('Vant lan', 'SALE_NOT_FOUND');
  const sale = await getSaleDetail(db, row.id);
  const refunded = new Map<string, number>();
  for (const r of sale.refunds) for (const i of r.items) refunded.set(i.saleItemId, (refunded.get(i.saleItemId) ?? 0) + i.qty);
  return {
    id: sale.id,
    number: sale.number,
    createdAt: sale.createdAt,
    status: sale.status,
    customerId: sale.customerId,
    customerName: sale.customer?.name ?? null,
    userName: sale.user?.name ?? null,
    total: sale.total,
    items: sale.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      name: i.name,
      qty: i.qty,
      unitPrice: i.unitPrice,
      total: i.total,
      refundedQty: refunded.get(i.id) ?? 0,
    })),
  };
}
