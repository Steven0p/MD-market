import type { CustomerPaymentInput, CustomerUpsertInput } from '@mdmarket/shared';
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { DB } from '../../db/client.ts';
import { cashSessions, customerPayments, customers, payments, refunds, sales } from '../../db/schema.ts';
import { assertCan, audit, pageArgs, type ServiceContext, toDate } from '../../lib/context.ts';
import { newId } from '../../lib/crypto.ts';
import { conflict, notFound } from '../../lib/errors.ts';
import { escapeLike } from '../catalog/service.ts';

/** SPEC §6.9: balance = credit sales − credit refunds − customer payments. */
export async function getBalances(db: DB, customerIds: readonly string[]): Promise<Map<string, number>> {
  const balances = new Map<string, number>(customerIds.map((id) => [id, 0]));
  if (customerIds.length === 0) return balances;
  const ids = [...customerIds];
  // One after the other: inside a transaction they share a single connection.
  const credit = await db
    .select({ id: sales.customerId, amount: sql<number>`coalesce(sum(${payments.amountBase}), 0)::bigint` })
    .from(payments)
    .innerJoin(sales, eq(sales.id, payments.saleId))
    .where(and(inArray(sales.customerId, ids), eq(sales.status, 'completed'), eq(payments.method, 'credit')))
    .groupBy(sales.customerId);
  const refunded = await db
    .select({ id: sales.customerId, amount: sql<number>`coalesce(sum(${refunds.amount}), 0)::bigint` })
    .from(refunds)
    .innerJoin(sales, eq(sales.id, refunds.saleId))
    .where(and(inArray(sales.customerId, ids), eq(refunds.method, 'credit')))
    .groupBy(sales.customerId);
  const paid = await db
    .select({ id: customerPayments.customerId, amount: sql<number>`coalesce(sum(${customerPayments.amount}), 0)::bigint` })
    .from(customerPayments)
    .where(inArray(customerPayments.customerId, ids))
    .groupBy(customerPayments.customerId);
  for (const r of credit) if (r.id) balances.set(r.id, (balances.get(r.id) ?? 0) + Number(r.amount));
  for (const r of refunded) if (r.id) balances.set(r.id, (balances.get(r.id) ?? 0) - Number(r.amount));
  for (const r of paid) balances.set(r.id, (balances.get(r.id) ?? 0) - Number(r.amount));
  return balances;
}

/**
 * A customer's balance is computed, not stored: touch the row so its sync version moves and
 * registers pull the new balance (credit sale, void, refund, payment).
 */
export async function touchCustomerBalance(db: DB, customerId: string): Promise<void> {
  const [row] = await db
    .update(customers)
    .set({ updatedAt: sql`now()` })
    .where(eq(customers.id, customerId))
    .returning({ deletedAt: customers.deletedAt });
  // A register that was offline may have sold on credit to a customer deleted meanwhile: a debt
  // nobody sees would never be paid, so it brings the customer back.
  if (row?.deletedAt && (await getBalances(db, [customerId])).get(customerId) !== 0) {
    await db.update(customers).set({ deletedAt: null, active: true }).where(eq(customers.id, customerId));
  }
}

export interface CustomerQuery {
  q?: string;
  active?: boolean;
  /** Only customers whose balance is above zero, biggest debt first. */
  owing?: boolean;
  page: number;
  pageSize: number;
}

/**
 * Balance as SQL, for filtering and sorting (same formula as getBalances). Subqueries use
 * aliases and a qualified outer column: in a one-table select Drizzle leaves columns unqualified.
 */
const outerId = sql.raw('"customers"."id"');
const balanceExpr = sql<number>`(
  coalesce((select sum(p.amount_base) from ${payments} p join ${sales} s on s.id = p.sale_id
    where s.customer_id = ${outerId} and s.status = 'completed' and p.method = 'credit'), 0)
  - coalesce((select sum(r.amount) from ${refunds} r join ${sales} s2 on s2.id = r.sale_id
    where s2.customer_id = ${outerId} and r.method = 'credit'), 0)
  - coalesce((select sum(cp.amount) from ${customerPayments} cp where cp.customer_id = ${outerId}), 0)
)`;

export async function listCustomers(db: DB, query: CustomerQuery) {
  const filters: SQL[] = [isNull(customers.deletedAt)];
  if (query.q) {
    const like = `%${escapeLike(query.q)}%`;
    filters.push(or(ilike(customers.name, like), ilike(customers.phone, like))!);
  }
  if (query.active !== undefined) filters.push(eq(customers.active, query.active));
  if (query.owing) filters.push(sql`${balanceExpr} > 0`);
  const where = and(...filters);
  const { limit, offset } = pageArgs(query.page, query.pageSize);
  const order = query.owing ? [desc(balanceExpr), asc(customers.name)] : [asc(customers.name), asc(customers.id)];
  const [rows, totalRows, owedRows] = await Promise.all([
    db.select().from(customers).where(where).orderBy(...order).limit(limit).offset(offset),
    db.select({ n: count() }).from(customers).where(where),
    db.select({ owed: sql<number>`coalesce(sum(greatest(${balanceExpr}, 0)), 0)::bigint` }).from(customers),
  ]);
  const balances = await getBalances(
    db,
    rows.map((r) => r.id),
  );
  return {
    items: rows.map((r) => ({ ...r, balance: balances.get(r.id) ?? 0 })),
    total: totalRows[0]?.n ?? 0,
    page: query.page,
    pageSize: query.pageSize,
    /** Sum of every positive balance (all customers, whatever the filters). */
    totalOwed: Number(owedRows[0]?.owed ?? 0),
  };
}

export async function getCustomer(db: DB, id: string) {
  const [row] = await db.select().from(customers).where(and(eq(customers.id, id), isNull(customers.deletedAt)));
  if (!row) throw notFound('Kliyan an', 'CUSTOMER_NOT_FOUND');
  const [balances, recentSales, recentPayments] = await Promise.all([
    getBalances(db, [id]),
    db
      .select({ id: sales.id, number: sales.number, total: sales.total, status: sales.status, createdAt: sales.createdAt })
      .from(sales)
      .where(eq(sales.customerId, id))
      .orderBy(desc(sales.createdAt))
      .limit(20),
    db.select().from(customerPayments).where(eq(customerPayments.customerId, id)).orderBy(desc(customerPayments.createdAt)).limit(20),
  ]);
  return { ...row, balance: balances.get(id) ?? 0, recentSales, recentPayments };
}

/** Create, or update when the id already exists (offline devices push upserts). */
export async function upsertCustomer(db: DB, input: CustomerUpsertInput, ctx: ServiceContext) {
  if (input.creditLimit !== undefined) assertCan(ctx.actor, 'customer.credit', 'Se manadjè sèlman ki ka chanje limit kredi');
  const id = input.id ?? newId();
  const [existing] = input.id ? await db.select({ id: customers.id }).from(customers).where(eq(customers.id, id)) : [];
  if (existing) return updateCustomer(db, id, input, ctx);

  await db.insert(customers).values({
    id,
    name: input.name,
    phone: input.phone ?? null,
    email: input.email ?? null,
    creditLimit: input.creditLimit ?? 0,
    note: input.note ?? null,
    active: input.active ?? true,
  });
  await audit(db, ctx, { action: 'customer.create', entity: 'customer', entityId: id });
  return getCustomer(db, id);
}

export async function updateCustomer(
  db: DB,
  id: string,
  input: Partial<Omit<CustomerUpsertInput, 'id'>> & { id?: string },
  ctx: ServiceContext,
) {
  const { id: _ignored, ...patch } = input;
  if (patch.creditLimit !== undefined) assertCan(ctx.actor, 'customer.credit', 'Se manadjè sèlman ki ka chanje limit kredi');
  const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  if (Object.keys(clean).length > 0) {
    const rows = await db.update(customers).set(clean).where(and(eq(customers.id, id), isNull(customers.deletedAt))).returning({ id: customers.id });
    if (!rows[0]) throw notFound('Kliyan an', 'CUSTOMER_NOT_FOUND');
  }
  await audit(db, ctx, { action: 'customer.update', entity: 'customer', entityId: id, detail: { changed: Object.keys(clean) } });
  return getCustomer(db, id);
}

/** Only a customer who owes nothing (and is owed nothing): the balance would be lost from sight. */
export async function deleteCustomer(db: DB, id: string, ctx: ServiceContext) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(customers).where(and(eq(customers.id, id), isNull(customers.deletedAt))).for('update');
    if (!row) throw notFound('Kliyan an', 'CUSTOMER_NOT_FOUND');
    const balance = (await getBalances(tx, [id])).get(id) ?? 0;
    if (balance !== 0) {
      throw conflict('CUSTOMER_HAS_BALANCE', 'Balans kliyan sa a pa zewo. Regle kredi li sou kès la anvan ou efase l.', { balance });
    }
    await tx.update(customers).set({ deletedAt: new Date(), active: false }).where(eq(customers.id, id));
    await audit(tx, ctx, { action: 'customer.delete', entity: 'customer', entityId: id, detail: { name: row.name } });
  });
  return { id };
}

export async function findOpenSession(db: DB, deviceId: string) {
  const [row] = await db
    .select()
    .from(cashSessions)
    .where(and(eq(cashSessions.deviceId, deviceId), isNull(cashSessions.closedAt)));
  return row;
}

/** A customer paying back credit. Cash goes into the device's open session. */
export async function createCustomerPayment(
  db: DB,
  customerId: string,
  input: CustomerPaymentInput,
  ctx: ServiceContext,
) {
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(customerPayments).where(eq(customerPayments.id, input.id));
    if (existing) return existing;
    const [customer] = await tx.select({ id: customers.id }).from(customers).where(eq(customers.id, customerId));
    if (!customer) throw notFound('Kliyan an', 'CUSTOMER_NOT_FOUND', true);

    const session = ctx.deviceId ? await findOpenSession(tx, ctx.deviceId) : undefined;
    if (input.method === 'cash' && !session) {
      throw conflict('SESSION_REQUIRED', 'Fòk gen yon kès louvri sou aparèy la pou resevwa lajan kach');
    }
    const [row] = await tx
      .insert(customerPayments)
      .values({
        id: input.id,
        customerId,
        amount: input.amount,
        method: input.method,
        sessionId: session?.id ?? null,
        userId: ctx.actor.id,
        deviceId: ctx.deviceId,
        note: input.note ?? null,
        createdAt: toDate(input.createdAt),
      })
      .returning();
    await touchCustomerBalance(tx, customerId);
    await audit(tx, ctx, {
      action: 'customer.payment',
      entity: 'customer',
      entityId: customerId,
      detail: { paymentId: input.id, amount: input.amount, method: input.method },
    });
    return row!;
  });
}
