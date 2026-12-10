import type { CashSessionCloseInput, CashSessionOpenInput } from '@mdmarket/shared';
import { can } from '@mdmarket/shared';
import { and, count, desc, eq, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import type { DB } from '../../db/client.ts';
import { storeDayFilters } from '../../lib/dates.ts';
import { cashSessions, customerPayments, devices, payments, refunds, sales, users } from '../../db/schema.ts';
import { assertCan, audit, pageArgs, type ServiceContext, toDate } from '../../lib/context.ts';
import { badRequest, conflict, forbidden, isUniqueViolation, notFound } from '../../lib/errors.ts';
import { findOpenSession } from '../customers/service.ts';

export type CashSession = typeof cashSessions.$inferSelect;

export interface SessionSummary {
  salesCount: number;
  salesTotal: number;
  voidedCount: number;
  byMethod: Record<'cash' | 'card' | 'mobile' | 'credit', number>;
  cashHtg: number;
  cashUsd: number;
  changeDue: number;
  refundsCash: number;
  refundsTotal: number;
  customerPaymentsCash: number;
  expectedHtg: number;
  expectedUsd: number;
}

const n = (v: unknown) => Number(v ?? 0);

/** SPEC §6.6: what should be in the drawer, per currency. */
export async function summarizeSession(db: DB, session: CashSession): Promise<SessionSummary> {
  const sid = session.id;
  // One after the other: inside a transaction (closeSession) they share a single connection.
  const salesAgg = await db
    .select({
      completed: sql<number>`count(*) filter (where ${sales.status} = 'completed')::int`,
      voided: sql<number>`count(*) filter (where ${sales.status} = 'voided')::int`,
      total: sql<number>`coalesce(sum(${sales.total}) filter (where ${sales.status} = 'completed'), 0)::bigint`,
      change: sql<number>`coalesce(sum(${sales.changeDue}) filter (where ${sales.status} = 'completed'), 0)::bigint`,
    })
    .from(sales)
    .where(eq(sales.sessionId, sid));
  const payAgg = await db
    .select({
      method: payments.method,
      currency: payments.currency,
      amount: sql<number>`coalesce(sum(${payments.amount}), 0)::bigint`,
      amountBase: sql<number>`coalesce(sum(${payments.amountBase}), 0)::bigint`,
    })
    .from(payments)
    .innerJoin(sales, eq(sales.id, payments.saleId))
    .where(and(eq(sales.sessionId, sid), eq(sales.status, 'completed')))
    .groupBy(payments.method, payments.currency);
  const refundAgg = await db
    .select({
      cash: sql<number>`coalesce(sum(${refunds.amount}) filter (where ${refunds.method} = 'cash'), 0)::bigint`,
      total: sql<number>`coalesce(sum(${refunds.amount}), 0)::bigint`,
    })
    .from(refunds)
    .where(eq(refunds.sessionId, sid));
  const custAgg = await db
    .select({ cash: sql<number>`coalesce(sum(${customerPayments.amount}), 0)::bigint` })
    .from(customerPayments)
    .where(and(eq(customerPayments.sessionId, sid), eq(customerPayments.method, 'cash')));

  const byMethod = { cash: 0, card: 0, mobile: 0, credit: 0 };
  let cashHtg = 0;
  let cashUsd = 0;
  for (const p of payAgg) {
    byMethod[p.method] += n(p.amountBase);
    if (p.method === 'cash' && p.currency === 'HTG') cashHtg += n(p.amount);
    if (p.method === 'cash' && p.currency === 'USD') cashUsd += n(p.amount);
  }
  const s = salesAgg[0];
  const changeDue = n(s?.change);
  const refundsCash = n(refundAgg[0]?.cash);
  const customerPaymentsCash = n(custAgg[0]?.cash);
  return {
    salesCount: n(s?.completed),
    salesTotal: n(s?.total),
    voidedCount: n(s?.voided),
    byMethod,
    cashHtg,
    cashUsd,
    changeDue,
    refundsCash,
    refundsTotal: n(refundAgg[0]?.total),
    customerPaymentsCash,
    expectedHtg: session.openingHtg + cashHtg - changeDue - refundsCash + customerPaymentsCash,
    expectedUsd: session.openingUsd + cashUsd,
  };
}

function requireDevice(ctx: ServiceContext): string {
  if (!ctx.deviceId) throw badRequest('DEVICE_REQUIRED', 'Aksyon sa a dwe fèt sou yon aparèy anrejistre (X-Device-Id)');
  return ctx.deviceId;
}

export async function openSession(db: DB, input: CashSessionOpenInput, ctx: ServiceContext) {
  assertCan(ctx.actor, 'sale.create');
  const deviceId = requireDevice(ctx);
  const [existing] = await db.select().from(cashSessions).where(eq(cashSessions.id, input.id));
  if (existing) {
    if (existing.deviceId !== deviceId) throw conflict('SESSION_DEVICE_MISMATCH', 'Sesyon sa a pa pou aparèy sa a');
    return existing;
  }
  const open = await findOpenSession(db, deviceId);
  if (open) {
    throw conflict('SESSION_ALREADY_OPEN', 'Gen yon kès ki louvri deja sou aparèy sa a', { sessionId: open.id });
  }
  let row: CashSession | undefined;
  try {
    [row] = await db
      .insert(cashSessions)
      .values({
        id: input.id,
        userId: ctx.actor.id,
        deviceId,
        openingHtg: input.openingHtg,
        openingUsd: input.openingUsd ?? 0,
        openedAt: toDate(input.openedAt),
      })
      .returning();
  } catch (err) {
    if (isUniqueViolation(err, 'cash_sessions_one_open_per_device')) {
      throw conflict('SESSION_ALREADY_OPEN', 'Gen yon kès ki louvri deja sou aparèy sa a');
    }
    throw err;
  }
  await audit(db, ctx, {
    action: 'cash_session.open',
    entity: 'cash_session',
    entityId: input.id,
    detail: { openingHtg: input.openingHtg, openingUsd: input.openingUsd ?? 0 },
  });
  return row!;
}

export async function currentSession(db: DB, ctx: ServiceContext) {
  const deviceId = requireDevice(ctx);
  const session = await findOpenSession(db, deviceId);
  if (!session) throw notFound('Okenn kès louvri', 'NO_OPEN_SESSION');
  return { ...session, summary: await summarizeSession(db, session) };
}

async function loadSession(db: DB, id: string, ctx: ServiceContext, retryable = false) {
  const [session] = await db.select().from(cashSessions).where(eq(cashSessions.id, id));
  if (!session) throw notFound('Sesyon kès la', 'SESSION_NOT_FOUND', retryable);
  if (session.userId !== ctx.actor.id && !can(ctx.actor.role, 'cash.session.manage')) {
    throw forbidden('Ou ka wè oswa fèmen sèlman pwòp kès ou');
  }
  return session;
}

export async function getSession(db: DB, id: string, ctx: ServiceContext) {
  const session = await loadSession(db, id, ctx);
  return { ...session, summary: await summarizeSession(db, session) };
}

export async function closeSession(db: DB, id: string, input: CashSessionCloseInput, ctx: ServiceContext) {
  return db.transaction(async (tx) => {
    // Lock the row so two closes cannot race.
    await tx.select({ id: cashSessions.id }).from(cashSessions).where(eq(cashSessions.id, id)).for('update');
    const session = await loadSession(tx, id, ctx, true);
    if (session.closedAt) {
      // Idempotent replay of the same close (e.g. from the sync queue).
      if (session.countedHtg === input.countedHtg && session.countedUsd === (input.countedUsd ?? 0)) {
        return { ...session, summary: await summarizeSession(tx, session) };
      }
      throw conflict('SESSION_CLOSED', 'Kès sa a fèmen deja');
    }
    const summary = await summarizeSession(tx, session);
    const countedUsd = input.countedUsd ?? 0;
    const closedAt = toDate(input.closedAt);
    if (closedAt < session.openedAt) throw badRequest('INVALID_DATE', 'Dat fèmti a pa ka anvan dat ouvèti a');
    const [row] = await tx
      .update(cashSessions)
      .set({
        expectedHtg: summary.expectedHtg,
        expectedUsd: summary.expectedUsd,
        countedHtg: input.countedHtg,
        countedUsd,
        diffHtg: input.countedHtg - summary.expectedHtg,
        diffUsd: countedUsd - summary.expectedUsd,
        closedAt,
        closedBy: ctx.actor.id,
        note: input.note ?? null,
      })
      .where(eq(cashSessions.id, id))
      .returning();
    await audit(tx, ctx, {
      action: 'cash_session.close',
      entity: 'cash_session',
      entityId: id,
      detail: {
        expectedHtg: summary.expectedHtg,
        countedHtg: input.countedHtg,
        diffHtg: row!.diffHtg,
        expectedUsd: summary.expectedUsd,
        countedUsd,
        diffUsd: row!.diffUsd,
      },
    });
    return { ...row!, summary };
  });
}

export interface SessionQuery {
  status?: 'open' | 'closed';
  deviceId?: string;
  userId?: string;
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}

export async function listSessions(db: DB, query: SessionQuery) {
  const filters: SQL[] = [];
  if (query.status === 'open') filters.push(isNull(cashSessions.closedAt));
  if (query.status === 'closed') filters.push(isNotNull(cashSessions.closedAt));
  if (query.deviceId) filters.push(eq(cashSessions.deviceId, query.deviceId));
  if (query.userId) filters.push(eq(cashSessions.userId, query.userId));
  filters.push(...(await storeDayFilters(db, cashSessions.openedAt, query)));
  const where = filters.length ? and(...filters) : undefined;
  const { limit, offset } = pageArgs(query.page, query.pageSize);
  const [items, totalRows] = await Promise.all([
    db
      .select({
        session: cashSessions,
        userName: users.name,
        deviceName: devices.name,
      })
      .from(cashSessions)
      .innerJoin(users, eq(users.id, cashSessions.userId))
      .innerJoin(devices, eq(devices.id, cashSessions.deviceId))
      .where(where)
      .orderBy(desc(cashSessions.openedAt))
      .limit(limit)
      .offset(offset),
    db.select({ n: count() }).from(cashSessions).where(where),
  ]);
  return {
    items: items.map((r) => ({ ...r.session, userName: r.userName, deviceName: r.deviceName })),
    total: totalRows[0]?.n ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}

