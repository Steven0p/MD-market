import {
  formatSaleNumber,
  localDateKey,
  type PaymentMethod,
  refundShare,
  type Role,
  type SaleCreateInput,
  saleCreateSchema,
  type Settings,
  syncOpDataSchemas,
} from '@mdmarket/shared';
import {
  type CartSnapshot,
  type DeviceConfig,
  type HeldCart,
  type LocalCustomer,
  type LocalCustomerPayment,
  type LocalDb,
  type LocalRefund,
  type LocalRefundLine,
  type LocalSale,
  type LocalSession,
  outboxEntry,
} from '../db/local.ts';
import { sealCustomers } from '../db/sealed.ts';
import { type ApiClient, ApiError, NetworkError } from '../lib/api.ts';
import { newId } from '../lib/ids.ts';
import { cartTotals } from './cart.ts';
import { type PaymentEntry, summarizePayments } from './payment.ts';

/**
 * Every write the register makes: local first, in one transaction with its outbox op
 * (SPEC §9.2), so a sale is never lost and never sent twice.
 */

export interface Actor {
  id: string;
  name: string;
  role: Role;
}

export class CheckoutError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

// ---------------------------------------------------------------- sales
export interface CompleteSaleArgs {
  cart: CartSnapshot;
  payments: PaymentEntry[];
  settings: Settings;
  session: LocalSession;
  actor: Actor;
  device: DeviceConfig;
  customerName?: string | null;
  now?: Date;
}

export async function completeSale(db: LocalDb, args: CompleteSaleArgs): Promise<LocalSale> {
  const { cart, payments, settings, session, actor, device } = args;
  const now = args.now ?? new Date();
  if (cart.lines.length === 0) throw new CheckoutError('EMPTY_CART', 'Panye a vid');
  const totals = cartTotals(cart, settings.pricesIncludeTax);
  const pay = summarizePayments(totals.total, payments, cart.customerId !== null);
  if (!pay.canComplete) throw new CheckoutError(pay.problem ?? 'PAYMENT_INCOMPLETE', 'Peman an pa konplè');

  return db.transaction('rw', [db.sales, db.outbox, db.meta], async () => {
    // Per-device, per-day sequence (SPEC §4.1).
    const day = localDateKey(now, settings.timezone);
    const last = await db.getMeta('saleSeq');
    const seq = last?.date === day ? last.seq + 1 : 1;
    await db.setMeta('saleSeq', { date: day, seq });

    const id = newId();
    const body: SaleCreateInput = {
      id,
      number: formatSaleNumber(device.prefix, now, seq, settings.timezone),
      sessionId: session.id,
      customerId: cart.customerId,
      createdAt: now.toISOString(),
      pricesIncludeTax: settings.pricesIncludeTax,
      items: cart.lines.map((l) => ({
        id: l.id,
        productId: l.productId,
        qty: l.qty,
        unitPrice: l.unitPrice,
        discount: l.discount,
        taxRate: l.taxRate,
      })),
      cartDiscount: cart.cartDiscount,
      totals: { subtotal: totals.subtotal, discount: totals.discount, tax: totals.tax, total: totals.total },
      payments: payments.map((p) => ({
        id: p.id,
        method: p.method,
        currency: p.currency,
        amount: p.amount,
        rate: p.rate,
        amountBase: p.amountBase,
        reference: p.reference ?? null,
      })),
      changeDue: pay.change,
      discountApprovedBy: totals.discount > 0 ? cart.discountApprovedBy : null,
    };
    // Same schema as the server: a bug here must surface now, not as a sync conflict tonight.
    saleCreateSchema.parse(body);

    const sale: LocalSale = {
      id,
      number: body.number,
      sessionId: session.id,
      userId: actor.id,
      userName: actor.name,
      customerId: cart.customerId,
      customerName: args.customerName ?? null,
      createdAt: body.createdAt,
      status: 'completed',
      syncStatus: 'pending',
      lines: cart.lines.map((l, i) => ({
        productId: l.productId,
        name: l.name,
        qty: l.qty,
        unitPrice: l.unitPrice,
        discount: l.discount + (totals.lines[i]?.cartDiscountShare ?? 0),
        total: totals.lines[i]?.total ?? 0,
        taxRate: l.taxRate,
      })),
      body,
    };
    await db.sales.add(sale);
    await db.outbox.add(outboxEntry('sale.create', actor.id, id, body as unknown as Record<string, unknown>, newId()));
    await db.setMeta('cart', { lines: [], cartDiscount: 0, customerId: null, discountApprovedBy: null });
    return sale;
  });
}

/** Voiding needs a manager (SPEC §6.4); the manager is the actor of the op. */
export async function voidSale(db: LocalDb, sale: LocalSale, approver: Actor, reason: string): Promise<void> {
  await db.transaction('rw', [db.sales, db.outbox], async () => {
    if ((await db.sales.get(sale.id))?.status === 'voided') return; // confirmed twice
    await db.sales.update(sale.id, { status: 'voided', voidReason: reason });
    await db.outbox.add(outboxEntry('sale.void', approver.id, sale.id, { saleId: sale.id, reason }, newId()));
  });
}

export function recentSales(db: LocalDb, limit = 50): Promise<LocalSale[]> {
  return db.sales.orderBy('createdAt').reverse().limit(limit).toArray();
}

// ---------------------------------------------------------------- cash session
export async function openCashSession(
  db: LocalDb,
  actor: Actor,
  openingHtg: number,
  openingUsd: number,
  now = new Date(),
): Promise<LocalSession> {
  const session: LocalSession = {
    id: newId(),
    userId: actor.id,
    userName: actor.name,
    openedAt: now.toISOString(),
    openingHtg,
    openingUsd,
  };
  await db.transaction('rw', [db.meta, db.outbox], async () => {
    if (await db.getMeta('session')) throw new CheckoutError('SESSION_ALREADY_OPEN', 'Gen yon kès ki louvri deja');
    await db.setMeta('session', session);
    await db.outbox.add(
      outboxEntry(
        'cash_session.open',
        actor.id,
        session.id,
        { id: session.id, openingHtg, openingUsd, openedAt: session.openedAt },
        newId(),
      ),
    );
  });
  return session;
}

export interface SessionSummary {
  salesCount: number;
  voidedCount: number;
  salesTotal: number;
  byMethod: Record<'cash' | 'card' | 'mobile' | 'credit', number>;
  cashHtg: number;
  cashUsd: number;
  changeDue: number;
  /** Refunds made from this session (all methods) and the cash part of them. */
  refundsTotal: number;
  refundsCash: number;
  /** Cash brought in by customers paying back credit. */
  customerPaymentsCash: number;
  expectedHtg: number;
  expectedUsd: number;
}

/** Local mirror of the server's computation (SPEC §6.6), from this device's sales. */
export async function sessionSummary(db: LocalDb, session: LocalSession): Promise<SessionSummary> {
  const [sales, refunds, customerPayments] = await Promise.all([
    db.sales.where('sessionId').equals(session.id).toArray(),
    db.refunds.where('sessionId').equals(session.id).toArray(),
    db.customerPayments.where('sessionId').equals(session.id).toArray(),
  ]);
  const refundsTotal = refunds.reduce((a, r) => a + r.amount, 0);
  const refundsCash = refunds.filter((r) => r.method === 'cash').reduce((a, r) => a + r.amount, 0);
  const customerPaymentsCash = customerPayments.filter((p) => p.method === 'cash').reduce((a, p) => a + p.amount, 0);
  const completed = sales.filter((s) => s.status === 'completed');
  const byMethod = { cash: 0, card: 0, mobile: 0, credit: 0 };
  let cashHtg = 0;
  let cashUsd = 0;
  let changeDue = 0;
  let salesTotal = 0;
  for (const s of completed) {
    salesTotal += s.body.totals.total;
    changeDue += s.body.changeDue;
    for (const p of s.body.payments) {
      byMethod[p.method] += p.amountBase;
      if (p.method === 'cash' && p.currency === 'HTG') cashHtg += p.amount;
      if (p.method === 'cash' && p.currency === 'USD') cashUsd += p.amount;
    }
  }
  return {
    salesCount: completed.length,
    voidedCount: sales.length - completed.length,
    salesTotal,
    byMethod,
    cashHtg,
    cashUsd,
    changeDue,
    refundsTotal,
    refundsCash,
    customerPaymentsCash,
    expectedHtg: session.openingHtg + cashHtg - changeDue - refundsCash + customerPaymentsCash,
    expectedUsd: session.openingUsd + cashUsd,
  };
}

export async function closeCashSession(
  db: LocalDb,
  actor: Actor,
  session: LocalSession,
  countedHtg: number,
  countedUsd: number,
  now = new Date(),
): Promise<{ summary: SessionSummary; closedAt: string }> {
  const summary = await sessionSummary(db, session);
  const closedAt = now.toISOString();
  await db.transaction('rw', [db.meta, db.outbox], async () => {
    await db.outbox.add(
      outboxEntry(
        'cash_session.close',
        actor.id,
        session.id,
        { sessionId: session.id, countedHtg, countedUsd, closedAt },
        newId(),
      ),
    );
    await db.setMeta('session', null);
  });
  return { summary, closedAt };
}

// ---------------------------------------------------------------- customers
export async function createCustomer(
  db: LocalDb,
  actor: Actor,
  input: { name: string; phone?: string | null },
): Promise<LocalCustomer> {
  const customer: LocalCustomer = {
    id: newId(),
    name: input.name.trim(),
    phone: input.phone?.trim() || null,
    email: null,
    creditLimit: 0,
    note: null,
    active: true,
    balance: 0,
    version: 0,
  };
  const stored = (await sealCustomers(db, [customer]))[0]!; // before the transaction (WebCrypto)
  await db.transaction('rw', [db.customers, db.outbox], async () => {
    await db.customers.add(stored);
    await db.outbox.add(
      outboxEntry('customer.upsert', actor.id, customer.id, { id: customer.id, name: customer.name, phone: customer.phone }, newId()),
    );
  });
  return customer;
}

/**
 * What this register changed in customer balances and the server does not know yet:
 * credit sales (+), credit refunds (−) and payments (−) still waiting to be synced.
 */
export async function pendingCustomerDeltas(db: LocalDb): Promise<Map<string, number>> {
  const [sales, refunds, payments] = await Promise.all([
    db.sales.where('syncStatus').equals('pending').toArray(),
    db.refunds.where('syncStatus').equals('pending').toArray(),
    db.customerPayments.where('syncStatus').equals('pending').toArray(),
  ]);
  const deltas = new Map<string, number>();
  const add = (id: string, amount: number) => deltas.set(id, (deltas.get(id) ?? 0) + amount);
  for (const s of sales) {
    if (!s.customerId || s.status !== 'completed') continue;
    add(s.customerId, s.body.payments.filter((p) => p.method === 'credit').reduce((b, p) => b + p.amountBase, 0));
  }
  for (const r of refunds) if (r.customerId && r.method === 'credit') add(r.customerId, -r.amount);
  for (const p of payments) add(p.customerId, -p.amount);
  return deltas;
}

/** Server balance plus what is still waiting to be synced. */
export async function customerBalance(db: LocalDb, customer: LocalCustomer): Promise<number> {
  return customer.balance + ((await pendingCustomerDeltas(db)).get(customer.id) ?? 0);
}

/** Payment of credit by a customer (SPEC §6.9). Cash goes into the open session. */
export async function recordCustomerPayment(
  db: LocalDb,
  args: {
    customer: Pick<LocalCustomer, 'id' | 'name'>;
    amount: number;
    method: LocalCustomerPayment['method'];
    note?: string | null;
    actor: Actor;
    session: LocalSession | null;
    now?: Date;
  },
): Promise<LocalCustomerPayment> {
  const { customer, amount, method, actor, session } = args;
  if (!Number.isInteger(amount) || amount <= 0) throw new CheckoutError('INVALID_AMOUNT', 'Montan an pa bon');
  if (method === 'cash' && !session) throw new CheckoutError('SESSION_REQUIRED', 'Fòk kès la louvri pou resevwa kach');
  const payment: LocalCustomerPayment = {
    id: newId(),
    customerId: customer.id,
    customerName: customer.name,
    sessionId: session?.id ?? null,
    createdAt: (args.now ?? new Date()).toISOString(),
    userId: actor.id,
    userName: actor.name,
    amount,
    method,
    note: args.note?.trim() || null,
    syncStatus: 'pending',
  };
  const data = syncOpDataSchemas['customer_payment.create'].parse({
    customerId: customer.id,
    id: payment.id,
    amount,
    method,
    note: payment.note,
    createdAt: payment.createdAt,
  });
  await db.transaction('rw', [db.customerPayments, db.outbox], async () => {
    await db.customerPayments.add(payment);
    await db.outbox.add(outboxEntry('customer_payment.create', actor.id, payment.id, data, newId()));
  });
  return payment;
}

export function customerPaymentsOf(db: LocalDb, customerId: string): Promise<LocalCustomerPayment[]> {
  return db.customerPayments.where('customerId').equals(customerId).reverse().sortBy('createdAt');
}

// ---------------------------------------------------------------- refunds (SPEC §6.5)
export interface RefundableItem {
  saleItemId: string;
  productId: string;
  name: string;
  qty: number;
  unitPrice: number;
  total: number;
  /** Already refunded (server and this register's pending refunds). */
  refundedQty: number;
}

export interface RefundableSale {
  id: string;
  number: string;
  createdAt: string;
  status: 'completed' | 'voided';
  customerId: string | null;
  customerName: string | null;
  total: number;
  items: RefundableItem[];
  /** 'server' when looked up online (knows refunds made on other registers), 'local' otherwise. */
  source: 'local' | 'server';
}

async function refundedOnThisRegister(db: LocalDb, saleId: string, onlyPending: boolean): Promise<Map<string, number>> {
  const refunds = await db.refunds.where('saleId').equals(saleId).toArray();
  const qty = new Map<string, number>();
  for (const r of refunds) {
    if (onlyPending && r.syncStatus !== 'pending') continue;
    for (const l of r.lines) qty.set(l.saleItemId, (qty.get(l.saleItemId) ?? 0) + l.qty);
  }
  return qty;
}

export async function refundableFromLocal(db: LocalDb, sale: LocalSale): Promise<RefundableSale> {
  const refunded = await refundedOnThisRegister(db, sale.id, false);
  return {
    id: sale.id,
    number: sale.number,
    createdAt: sale.createdAt,
    status: sale.status,
    customerId: sale.customerId,
    customerName: sale.customerName,
    total: sale.body.totals.total,
    // body.items and lines are built from the same cart lines, in the same order.
    items: sale.body.items.map((item, i) => ({
      saleItemId: item.id,
      productId: item.productId,
      name: sale.lines[i]?.name ?? '',
      qty: item.qty,
      unitPrice: item.unitPrice,
      total: sale.lines[i]?.total ?? 0,
      refundedQty: refunded.get(item.id) ?? 0,
    })),
    source: 'local',
  };
}

type ServerRefundable = Omit<RefundableSale, 'items' | 'source'> & {
  items: Array<Omit<RefundableItem, 'saleItemId'> & { id: string }>;
};

/**
 * Finds a sale by its receipt number. Online, the server answers (sales of every register,
 * refunds made elsewhere); offline, or for a sale not synced yet, this register's own sales.
 */
export async function findSaleForRefund(db: LocalDb, api: ApiClient, number: string, online: boolean): Promise<RefundableSale | null> {
  const wanted = number.trim().toUpperCase();
  if (!wanted) return null;
  const local = await db.sales.where('number').equals(wanted).first();
  if (online) {
    try {
      const remote = await api.deviceRequest<ServerRefundable>('GET', '/sync/sales/lookup', { query: { number: wanted } });
      const pending = await refundedOnThisRegister(db, remote.id, true);
      return {
        ...remote,
        status: local?.status === 'voided' ? 'voided' : remote.status,
        items: remote.items.map(({ id, ...item }) => ({
          ...item,
          saleItemId: id,
          refundedQty: item.refundedQty + (pending.get(id) ?? 0),
        })),
        source: 'server',
      };
    } catch (err) {
      const fallBack = err instanceof NetworkError || (err instanceof ApiError && err.status === 404);
      if (!fallBack) throw err;
    }
  }
  return local ? refundableFromLocal(db, local) : null;
}

export interface RefundPlan {
  lines: LocalRefundLine[];
  amount: number;
  /** Sale item whose requested quantity is more than what is left to refund. */
  exceeded: string[];
}

/** Same arithmetic as the server (shared `refundShare`), so the amounts match to the cent. */
export function planRefund(sale: RefundableSale, quantities: Record<string, number>): RefundPlan {
  const lines: LocalRefundLine[] = [];
  const exceeded: string[] = [];
  for (const item of sale.items) {
    const qty = quantities[item.saleItemId] ?? 0;
    if (qty <= 0) continue;
    if (qty > item.qty - item.refundedQty) exceeded.push(item.saleItemId);
    lines.push({
      saleItemId: item.saleItemId,
      productId: item.productId,
      name: item.name,
      qty,
      amount: refundShare(item.total, item.qty, item.refundedQty, Math.min(qty, item.qty - item.refundedQty)),
    });
  }
  return { lines, amount: lines.reduce((a, l) => a + l.amount, 0), exceeded };
}

export interface RefundArgs {
  sale: RefundableSale;
  quantities: Record<string, number>;
  method: PaymentMethod;
  restock: boolean;
  reason: string;
  /** Manager who approved it (sale.refund); actor of the op. */
  approver: Actor;
  session: LocalSession | null;
  now?: Date;
}

export async function createRefund(db: LocalDb, args: RefundArgs): Promise<LocalRefund> {
  const { sale, method, approver, session } = args;
  const reason = args.reason.trim();
  const plan = planRefund(sale, args.quantities);
  if (sale.status !== 'completed') throw new CheckoutError('SALE_VOIDED', 'Vant sa a anile');
  if (plan.lines.length === 0) throw new CheckoutError('EMPTY_REFUND', 'Chwazi omwen yon atik');
  if (plan.exceeded.length > 0) throw new CheckoutError('REFUND_QTY_EXCEEDED', 'Kantite retou a depase sa ki rete');
  if (reason.length < 3) throw new CheckoutError('REASON_REQUIRED', 'Bay rezon retou a');
  if (method === 'credit' && !sale.customerId) throw new CheckoutError('CUSTOMER_REQUIRED', 'Retou sou kredi mande yon kliyan');
  if (method === 'cash' && !session) throw new CheckoutError('SESSION_REQUIRED', 'Fòk kès la louvri pou remèt kach');

  const refund: LocalRefund = {
    id: newId(),
    saleId: sale.id,
    saleNumber: sale.number,
    sessionId: session?.id ?? null,
    customerId: sale.customerId,
    customerName: sale.customerName,
    createdAt: (args.now ?? new Date()).toISOString(),
    userId: approver.id,
    userName: approver.name,
    method,
    amount: plan.amount,
    restock: args.restock,
    reason,
    lines: plan.lines,
    syncStatus: 'pending',
  };
  const data = syncOpDataSchemas['sale.refund'].parse({
    saleId: sale.id,
    id: refund.id,
    reason,
    method,
    restock: args.restock,
    items: plan.lines.map((l) => ({ saleItemId: l.saleItemId, qty: l.qty })),
    createdAt: refund.createdAt,
  });
  await db.transaction('rw', [db.refunds, db.outbox], async () => {
    await db.refunds.add(refund);
    await db.outbox.add(outboxEntry('sale.refund', approver.id, refund.id, data, newId()));
  });
  return refund;
}

export function refundsOf(db: LocalDb, saleId: string): Promise<LocalRefund[]> {
  return db.refunds.where('saleId').equals(saleId).sortBy('createdAt');
}

// ---------------------------------------------------------------- stock
/** Server stock minus what this device sold but has not synced yet. */
export async function localStockLevels(db: LocalDb): Promise<Map<string, number>> {
  const levels = new Map<string, number>();
  for (const s of await db.stock.toArray()) levels.set(s.productId, s.qty);
  const [pending, refunds] = await Promise.all([
    db.sales.where('syncStatus').equals('pending').toArray(),
    db.refunds.where('syncStatus').equals('pending').toArray(),
  ]);
  for (const sale of pending) {
    if (sale.status !== 'completed') continue;
    for (const line of sale.lines) levels.set(line.productId, (levels.get(line.productId) ?? 0) - line.qty);
  }
  for (const refund of refunds) {
    if (!refund.restock) continue;
    for (const line of refund.lines) levels.set(line.productId, (levels.get(line.productId) ?? 0) + line.qty);
  }
  return levels;
}

// ---------------------------------------------------------------- held carts (F9 / F10)
export async function holdCart(db: LocalDb, cart: CartSnapshot, actor: Actor, label: string): Promise<HeldCart> {
  const held: HeldCart = { id: newId(), createdAt: new Date().toISOString(), userId: actor.id, label, cart };
  await db.held.add(held);
  return held;
}

export function listHeld(db: LocalDb): Promise<HeldCart[]> {
  return db.held.orderBy('createdAt').toArray();
}

export async function takeHeld(db: LocalDb, id: string): Promise<HeldCart | undefined> {
  return db.transaction('rw', db.held, async () => {
    const held = await db.held.get(id);
    if (held) await db.held.delete(id);
    return held;
  });
}
