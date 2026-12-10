import { saleCreateSchema } from '@mdmarket/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LocalDb } from '../src/db/local.ts';
import { addProduct, emptyCart } from '../src/pos/cart.ts';
import {
  CheckoutError,
  closeCashSession,
  completeSale,
  createCustomer,
  customerBalance,
  holdCart,
  listHeld,
  localStockLevels,
  openCashSession,
  sessionSummary,
  takeHeld,
  voidSale,
} from '../src/pos/operations.ts';
import { makePayment } from '../src/pos/payment.ts';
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
const diri = product({ salePrice: 11_000 });
// 10:00 in Port-au-Prince (UTC-5).
const day1 = new Date('2026-12-08T15:00:00Z');
const day2 = new Date('2026-12-09T15:00:00Z');

async function sell(session: Awaited<ReturnType<typeof openCashSession>>, qty: number, cash: number, now = day1, customerId: string | null = null, method: 'cash' | 'credit' = 'cash') {
  const cart = { ...addProduct(emptyCart(), diri, qty).cart, customerId };
  return completeSale(db, {
    cart,
    payments: [makePayment(method, 'HTG', cash, settings.usdRate)],
    settings,
    session,
    actor: cashier,
    device,
    now,
  });
}

describe('cash session', () => {
  it('opens once, with its outbox op', async () => {
    const session = await openCashSession(db, cashier, 100_000, 2_000);
    expect(await db.getMeta('session')).toEqual(session);
    const ops = await db.outbox.toArray();
    expect(ops.map((o) => o.type)).toEqual(['cash_session.open']);
    expect(ops[0]).toMatchObject({ actorId: cashier.id, entityId: session.id, status: 'pending' });
    await expect(openCashSession(db, cashier, 0, 0)).rejects.toBeInstanceOf(CheckoutError);
  });

  it('closes with the expected cash: opening + cash in − change', async () => {
    const session = await openCashSession(db, cashier, 100_000, 0);
    await sell(session, 2, 50_000); // 220 HTG, paid 500 → change 280
    const summary = await sessionSummary(db, session);
    expect(summary).toMatchObject({ salesCount: 1, salesTotal: 22_000, cashHtg: 50_000, changeDue: 28_000, expectedHtg: 122_000 });

    const { summary: final } = await closeCashSession(db, cashier, session, 122_000, 0);
    expect(final.expectedHtg).toBe(122_000);
    expect(await db.getMeta('session')).toBeNull();
    const close = await db.outbox.where('type').equals('cash_session.close').first();
    expect(close?.data).toMatchObject({ sessionId: session.id, countedHtg: 122_000, countedUsd: 0 });
  });
});

describe('completeSale', () => {
  it('numbers sales per device and per local day', async () => {
    const session = await openCashSession(db, cashier, 0, 0);
    const a = await sell(session, 1, 11_000);
    const b = await sell(session, 1, 11_000);
    const c = await sell(session, 1, 11_000, day2);
    expect([a.number, b.number, c.number]).toEqual(['K1-20261208-0001', 'K1-20261208-0002', 'K1-20261209-0001']);
  });

  it('stores the sale and a valid sale.create op in one go, and clears the saved cart', async () => {
    const session = await openCashSession(db, cashier, 0, 0);
    await db.setMeta('cart', addProduct(emptyCart(), diri).cart);
    const sale = await sell(session, 3, 40_000);
    expect(sale).toMatchObject({ status: 'completed', syncStatus: 'pending', userName: 'Rose' });
    expect(sale.body.totals).toMatchObject({ total: 33_000, tax: 3_000 });
    expect(sale.body.changeDue).toBe(7_000);
    const op = await db.outbox.where('type').equals('sale.create').first();
    expect(op?.entityId).toBe(sale.id);
    expect(() => saleCreateSchema.parse(op?.data)).not.toThrow();
    expect((await db.getMeta('cart'))?.lines).toEqual([]);
  });

  it('refuses an incomplete payment and an empty cart', async () => {
    const session = await openCashSession(db, cashier, 0, 0);
    await expect(sell(session, 1, 10_999)).rejects.toBeInstanceOf(CheckoutError);
    await expect(
      completeSale(db, { cart: emptyCart(), payments: [], settings, session, actor: cashier, device }),
    ).rejects.toMatchObject({ code: 'EMPTY_CART' });
    expect(await db.sales.count()).toBe(0);
    expect(await db.outbox.where('type').equals('sale.create').count()).toBe(0);
  });

  it('subtracts unsynced sales from the last known stock', async () => {
    await db.stock.put({ productId: diri.id, qty: 10 });
    const session = await openCashSession(db, cashier, 0, 0);
    const sale = await sell(session, 3, 33_000);
    expect((await localStockLevels(db)).get(diri.id)).toBe(7);
    await db.sales.update(sale.id, { syncStatus: 'done' });
    expect((await localStockLevels(db)).get(diri.id)).toBe(10); // the server stock (next pull) now carries it
  });

  it('voids with the manager as actor, out of the session totals', async () => {
    const session = await openCashSession(db, cashier, 0, 0);
    const sale = await sell(session, 1, 11_000);
    await voidSale(db, sale, manager, 'Erè kesye');
    expect((await db.sales.get(sale.id))?.status).toBe('voided');
    const op = await db.outbox.where('type').equals('sale.void').first();
    expect(op).toMatchObject({ actorId: manager.id, data: { saleId: sale.id, reason: 'Erè kesye' } });
    expect(await sessionSummary(db, session)).toMatchObject({ salesCount: 0, voidedCount: 1, expectedHtg: 0 });
  });

  it('voids a sale once, even asked twice', async () => {
    const session = await openCashSession(db, cashier, 0, 0);
    const sale = await sell(session, 1, 11_000);
    await voidSale(db, sale, manager, 'Erè kesye');
    await voidSale(db, sale, manager, 'Erè kesye'); // the list still shows the sale as it was
    expect(await db.outbox.where('type').equals('sale.void').count()).toBe(1);
  });
});

describe('customers and held carts', () => {
  it('counts pending credit sales in the balance', async () => {
    const customer = await createCustomer(db, cashier, { name: '  Mari Jozèf ', phone: '' });
    expect(customer).toMatchObject({ name: 'Mari Jozèf', phone: null, balance: 0 });
    const session = await openCashSession(db, cashier, 0, 0);
    await sell(session, 2, 22_000, day1, customer.id, 'credit');
    expect(await customerBalance(db, customer)).toBe(22_000);
    expect((await db.outbox.where('type').equals('customer.upsert').first())?.data).toMatchObject({ id: customer.id });
  });

  it('holds and resumes a cart exactly once', async () => {
    const cart = addProduct(emptyCart(), diri, 4).cart;
    const held = await holdCart(db, cart, cashier, 'Mari');
    expect(await listHeld(db)).toHaveLength(1);
    expect((await takeHeld(db, held.id))?.cart).toEqual(cart);
    expect(await takeHeld(db, held.id)).toBeUndefined();
  });
});
