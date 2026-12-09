import { refundShare } from '@mdmarket/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LocalDb } from '../src/db/local.ts';
import { addProduct, emptyCart } from '../src/pos/cart.ts';
import {
  completeSale,
  createCustomer,
  createRefund,
  customerBalance,
  localStockLevels,
  openCashSession,
  pendingCustomerDeltas,
  planRefund,
  recordCustomerPayment,
  refundableFromLocal,
  sessionSummary,
} from '../src/pos/operations.ts';
import { makePayment } from '../src/pos/payment.ts';
import { customerPaymentTicket, refundTicket } from '../src/pos/tickets.ts';
import { actor, device, freshDb, product, settings } from './fixtures.ts';

let db: LocalDb;
beforeEach(() => {
  db = freshDb();
});
afterEach(async () => {
  await db.delete();
});

const cashier = actor('cashier', 'Rose');
const manager = actor('manager', 'Jean');
// A price that does not split evenly into thirds.
const kafe = product({ name: 'Kafe 1 liv', salePrice: 10_001 });

async function sale(qty: number, customerId: string | null = null, method: 'cash' | 'credit' = 'cash') {
  const session = (await db.getMeta('session')) ?? (await openCashSession(db, cashier, 50_000, 0));
  const cart = { ...addProduct(emptyCart(), kafe, qty).cart, customerId };
  const total = 10_001 * qty;
  const s = await completeSale(db, {
    cart,
    payments: [makePayment(method, 'HTG', total, settings.usdRate)],
    settings,
    session,
    actor: cashier,
    device,
  });
  return { session, sale: s };
}

describe('refund arithmetic', () => {
  it('partial refunds add up to the line total, to the cent', () => {
    expect([0, 1, 2].map((k) => refundShare(30_002, 3, k, 1))).toEqual([10_001, 10_000, 10_001]);
    expect(refundShare(30_002, 3, 0, 1) + refundShare(30_002, 3, 1, 2)).toBe(30_002);
  });

  it('plans from what is left and flags quantities over it', async () => {
    const { sale: s } = await sale(3);
    const refundable = await refundableFromLocal(db, s);
    const itemId = refundable.items[0]!.saleItemId;
    expect(planRefund(refundable, { [itemId]: 2 })).toMatchObject({ amount: refundShare(30_003, 3, 0, 2), exceeded: [] });
    expect(planRefund(refundable, { [itemId]: 4 }).exceeded).toEqual([itemId]);
    expect(planRefund(refundable, {}).lines).toEqual([]);
  });
});

describe('refund at the register', () => {
  it('records the refund and its op, with the manager as actor', async () => {
    await db.stock.put({ productId: kafe.id, qty: 10 });
    const { session, sale: s } = await sale(3);
    expect((await localStockLevels(db)).get(kafe.id)).toBe(7);
    const refundable = await refundableFromLocal(db, s);
    const itemId = refundable.items[0]!.saleItemId;

    const refund = await createRefund(db, {
      sale: refundable,
      quantities: { [itemId]: 1 },
      method: 'cash',
      restock: true,
      reason: 'Pake a te kase',
      approver: manager,
      session,
    });
    expect(refund).toMatchObject({ amount: 10_001, userId: manager.id, sessionId: session.id, syncStatus: 'pending' });
    const op = await db.outbox.where('type').equals('sale.refund').first();
    expect(op).toMatchObject({
      actorId: manager.id,
      entityId: refund.id,
      data: { saleId: s.id, id: refund.id, method: 'cash', restock: true, items: [{ saleItemId: itemId, qty: 1 }] },
    });
    // Back on the shelf, out of the drawer.
    expect((await localStockLevels(db)).get(kafe.id)).toBe(8);
    expect(await sessionSummary(db, session)).toMatchObject({ refundsTotal: 10_001, refundsCash: 10_001, expectedHtg: 50_000 + 30_003 - 10_001 });

    // What is left knows about this refund.
    const again = await refundableFromLocal(db, s);
    expect(again.items[0]!.refundedQty).toBe(1);
    const second = await createRefund(db, {
      sale: again,
      quantities: { [itemId]: 2 },
      method: 'card',
      restock: false,
      reason: 'Kliyan an pa vle l',
      approver: manager,
      session,
    });
    expect(refund.amount + second.amount).toBe(30_003);
    expect((await localStockLevels(db)).get(kafe.id)).toBe(8); // not restocked
    expect((await sessionSummary(db, session)).refundsCash).toBe(10_001); // card refund leaves the drawer alone
  });

  it('refuses what the server would refuse', async () => {
    const { session, sale: s } = await sale(1);
    const refundable = await refundableFromLocal(db, s);
    const q = { [refundable.items[0]!.saleItemId]: 1 };
    const base = { sale: refundable, quantities: q, method: 'cash' as const, restock: true, reason: 'Rezon', approver: manager, session };
    await expect(createRefund(db, { ...base, quantities: { [refundable.items[0]!.saleItemId]: 2 } })).rejects.toMatchObject({ code: 'REFUND_QTY_EXCEEDED' });
    await expect(createRefund(db, { ...base, quantities: {} })).rejects.toMatchObject({ code: 'EMPTY_REFUND' });
    await expect(createRefund(db, { ...base, reason: ' ' })).rejects.toMatchObject({ code: 'REASON_REQUIRED' });
    await expect(createRefund(db, { ...base, method: 'credit' })).rejects.toMatchObject({ code: 'CUSTOMER_REQUIRED' });
    await expect(createRefund(db, { ...base, session: null })).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    await expect(createRefund(db, { ...base, sale: { ...refundable, status: 'voided' } })).rejects.toMatchObject({ code: 'SALE_VOIDED' });
    expect(await db.refunds.count()).toBe(0);
    expect(await db.outbox.where('type').equals('sale.refund').count()).toBe(0);
  });
});

describe('customer credit at the register', () => {
  it('tracks credit sales, credit refunds and payments until they are synced', async () => {
    const customer = await createCustomer(db, cashier, { name: 'Mari Jozèf' });
    const { session, sale: s } = await sale(2, customer.id, 'credit');
    expect(await customerBalance(db, customer)).toBe(20_002);

    const refundable = await refundableFromLocal(db, s);
    await createRefund(db, {
      sale: refundable,
      quantities: { [refundable.items[0]!.saleItemId]: 1 },
      method: 'credit',
      restock: true,
      reason: 'Twòp',
      approver: manager,
      session,
    });
    expect(await customerBalance(db, customer)).toBe(10_001);

    const payment = await recordCustomerPayment(db, { customer, amount: 6_000, method: 'cash', note: ' ', actor: cashier, session });
    expect(payment).toMatchObject({ note: null, sessionId: session.id, syncStatus: 'pending' });
    expect((await pendingCustomerDeltas(db)).get(customer.id)).toBe(4_001);
    expect(await db.outbox.where('type').equals('customer_payment.create').first()).toMatchObject({
      actorId: cashier.id,
      data: { customerId: customer.id, id: payment.id, amount: 6_000, method: 'cash' },
    });
    // The cash came into this drawer; the credit sale never did.
    expect(await sessionSummary(db, session)).toMatchObject({ customerPaymentsCash: 6_000, expectedHtg: 50_000 + 6_000 });

    // Once synced, the server balance (next pull) carries them.
    await db.customerPayments.update(payment.id, { syncStatus: 'done' });
    expect((await pendingCustomerDeltas(db)).get(customer.id)).toBe(10_001);

    await expect(recordCustomerPayment(db, { customer, amount: 0, method: 'cash', actor: cashier, session })).rejects.toMatchObject({ code: 'INVALID_AMOUNT' });
    await expect(recordCustomerPayment(db, { customer, amount: 100, method: 'cash', actor: cashier, session: null })).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(await recordCustomerPayment(db, { customer, amount: 100, method: 'mobile', actor: cashier, session: null })).toMatchObject({ sessionId: null });
  });
});

describe('tickets', () => {
  const ctx = { t: (k: string) => k, settings, deviceName: 'Kès 1' } as Parameters<typeof refundTicket>[1];

  it('refund slip opens the drawer only for cash', async () => {
    const { session, sale: s } = await sale(1);
    const refundable = await refundableFromLocal(db, s);
    const refund = await createRefund(db, {
      sale: refundable,
      quantities: { [refundable.items[0]!.saleItemId]: 1 },
      method: 'cash',
      restock: true,
      reason: 'Pa bon',
      approver: manager,
      session,
    });
    const ticket = refundTicket(refund, ctx);
    expect(ticket.openDrawer).toBe(true);
    expect(ticket.blocks).toContainEqual({ kind: 'banner', text: 'refund.slip' });
    expect(ticket.blocks).toContainEqual({ kind: 'row', left: 'refund.giveBack', right: '100.01 HTG', bold: true, size: 2 });
    expect(refundTicket({ ...refund, method: 'card' }, ctx).openDrawer).toBe(false);
  });

  it('payment receipt shows the new balance', async () => {
    const customer = await createCustomer(db, cashier, { name: 'Pòl' });
    const payment = await recordCustomerPayment(db, { customer, amount: 5_000, method: 'card', actor: cashier, session: null });
    const ticket = customerPaymentTicket(payment, 12_500, ctx);
    expect(ticket.openDrawer).toBe(false);
    expect(ticket.blocks).toContainEqual({ kind: 'row', left: 'custpay.newBalance', right: '125.00 HTG', bold: true });
  });
});
