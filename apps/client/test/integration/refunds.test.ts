/**
 * Refunds, credit payments and the admin screens against the real API (PGlite in memory):
 * the register and the server must agree to the cent (SPEC §6.5, §6.6, §6.9).
 */
import type { AddressInfo } from 'node:net';
import { DEFAULT_SETTINGS } from '@mdmarket/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createProduct, PASSWORD, type TestEnv, setup } from '../../../api/test/helpers.ts';
import { type DeviceConfig, LocalDb } from '../../src/db/local.ts';
import { ApiClient } from '../../src/lib/api.ts';
import { UserSession } from '../../src/lib/user-session.ts';
import {
  createCustomer as createCustomerAudit,
  listAudit,
  listCustomers,
  listDevices,
  rotateDeviceSecret,
  updateDevice,
} from '../../src/office/api.ts';
import { addProduct, emptyCart } from '../../src/pos/cart.ts';
import {
  type Actor,
  closeCashSession,
  completeSale,
  createCustomer,
  createRefund,
  customerBalance,
  findSaleForRefund,
  openCashSession,
  recordCustomerPayment,
  sessionSummary,
} from '../../src/pos/operations.ts';
import { makePayment } from '../../src/pos/payment.ts';
import { SyncEngine } from '../../src/sync/engine.ts';

let env: TestEnv;
let baseUrl: string;

beforeAll(async () => {
  env = await setup();
  await env.app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${(env.app.server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await env?.close();
});

function register(deviceKey: 'device' | 'device2') {
  const d = env[deviceKey];
  const device: DeviceConfig = { serverUrl: baseUrl, deviceId: d.id, secret: d.secret, name: d.prefix, prefix: d.prefix };
  const db = new LocalDb(`it-${crypto.randomUUID()}`);
  const api = new ApiClient(baseUrl, { deviceId: d.id, secret: d.secret });
  return { db, api, device, engine: new SyncEngine(db, api) };
}

async function localActor(db: LocalDb, id: string): Promise<Actor> {
  const u = await db.users.get(id);
  if (!u) throw new Error(`user ${id} not pulled`);
  return { id: u.id, name: u.name, role: u.role };
}

async function sell(r: ReturnType<typeof register>, productId: string, qty: number, actor: Actor, session: Awaited<ReturnType<typeof openCashSession>>, opts: { customerId?: string; method?: 'cash' | 'credit' } = {}) {
  const settings = (await r.db.getMeta('settings')) ?? DEFAULT_SETTINGS;
  const p = (await r.db.products.get(productId))!;
  const cart = { ...addProduct(emptyCart(), p, qty).cart, customerId: opts.customerId ?? null };
  return completeSale(r.db, {
    cart,
    payments: [makePayment(opts.method ?? 'cash', 'HTG', p.salePrice * qty, settings.usdRate)],
    settings,
    session,
    actor,
    device: r.device,
  });
}

describe('refunds at the register', () => {
  it('refunds in two parts offline-first; amounts, stock and the drawer match the server', async () => {
    const product = await createProduct(env, { name: 'Kafe 1 liv', salePrice: 10_001 }, 10);
    const r = register('device');
    await r.engine.syncNow();
    const cashier = await localActor(r.db, env.users.cashier);
    const manager = await localActor(r.db, env.users.manager);
    const session = await openCashSession(r.db, cashier, 100_000, 0);
    const sale = await sell(r, product.id, 3, cashier, session);
    await r.engine.syncNow();

    // Online: the server answers, with nothing refunded yet.
    const found = await findSaleForRefund(r.db, r.api, sale.number.toLowerCase(), true);
    expect(found).toMatchObject({ id: sale.id, source: 'server', status: 'completed', total: 30_003 });
    const itemId = found!.items[0]!.saleItemId;
    const first = await createRefund(r.db, { sale: found!, quantities: { [itemId]: 1 }, method: 'cash', restock: true, reason: 'Pake kase', approver: manager, session });

    // Not synced yet: a second lookup still counts it.
    const again = await findSaleForRefund(r.db, r.api, sale.number, true);
    expect(again!.items[0]!.refundedQty).toBe(1);
    const second = await createRefund(r.db, { sale: again!, quantities: { [itemId]: 2 }, method: 'cash', restock: true, reason: 'Kliyan an pa vle l', approver: manager, session });
    expect(first.amount + second.amount).toBe(30_003);

    const summary = await sessionSummary(r.db, session);
    expect(summary).toMatchObject({ refundsCash: 30_003, expectedHtg: 100_000 });
    await closeCashSession(r.db, cashier, session, summary.expectedHtg, 0);
    await r.engine.syncNow();
    expect(r.engine.state).toMatchObject({ pending: 0, conflicts: 0 });
    expect((await r.db.refunds.get(first.id))?.syncStatus).toBe('done');

    const remote = await env.call('GET', `/sales/${sale.id}`, { token: env.tokens.manager });
    expect(remote.body.refunds.map((x: { amount: number }) => x.amount)).toEqual([first.amount, second.amount]);
    const closed = await env.call('GET', `/cash-sessions/${session.id}`, { token: env.tokens.manager });
    expect(closed.body).toMatchObject({ expectedHtg: 100_000, diffHtg: 0, summary: { refundsCash: 30_003 } });
    expect((await r.db.stock.get(product.id))?.qty).toBe(10);
    expect(await findSaleForRefund(r.db, r.api, sale.number, true)).toMatchObject({ items: [{ refundedQty: 3 }] });
  });

  it('finds a sale from another register online only', async () => {
    const product = await createProduct(env, { salePrice: 5_000 }, 10);
    const other = register('device2');
    await other.engine.syncNow();
    const cashier2 = await localActor(other.db, env.users.cashier2);
    const otherSession = await openCashSession(other.db, cashier2, 0, 0);
    const sale = await sell(other, product.id, 2, cashier2, otherSession);
    await other.engine.syncNow();

    const here = register('device');
    await here.engine.syncNow();
    expect(await findSaleForRefund(here.db, here.api, sale.number, true)).toMatchObject({ id: sale.id, source: 'server' });
    // Offline (nothing listens there): only this register's own sales.
    const offline = new ApiClient('http://127.0.0.1:9', { deviceId: env.device.id, secret: env.device.secret });
    expect(await findSaleForRefund(here.db, offline, sale.number, true)).toBeNull();
    expect(await findSaleForRefund(here.db, here.api, 'K9-20260101-9999', true)).toBeNull();
  });
});

describe('customer credit across registers', () => {
  it('a credit sale, a credit refund and a payment reach the other register', async () => {
    const product = await createProduct(env, { salePrice: 20_000 }, 10);
    const one = register('device');
    const two = register('device2');
    await one.engine.syncNow();
    const cashier = await localActor(one.db, env.users.cashier);
    const manager = await localActor(one.db, env.users.manager);
    const customer = await createCustomer(one.db, cashier, { name: 'Mari Jozèf', phone: '3700-1111' });
    await one.engine.syncNow();
    await two.engine.syncNow();
    expect((await two.db.customers.get(customer.id))?.balance).toBe(0);

    const session = await openCashSession(one.db, cashier, 0, 0);
    const sale = await sell(one, product.id, 3, cashier, session, { customerId: customer.id, method: 'credit' });
    await one.engine.syncNow();
    // The customer row itself did not change, but its balance did: the other register sees it.
    await two.engine.syncNow();
    expect((await two.db.customers.get(customer.id))?.balance).toBe(60_000);

    const found = await findSaleForRefund(one.db, one.api, sale.number, true);
    await createRefund(one.db, { sale: found!, quantities: { [found!.items[0]!.saleItemId]: 1 }, method: 'credit', restock: true, reason: 'Twòp', approver: manager, session });
    const local = (await one.db.customers.get(customer.id))!;
    await recordCustomerPayment(one.db, { customer: local, amount: 15_000, method: 'cash', actor: cashier, session });
    expect(await customerBalance(one.db, local)).toBe(25_000);
    expect((await sessionSummary(one.db, session)).expectedHtg).toBe(15_000);

    await one.engine.syncNow();
    expect(one.engine.state).toMatchObject({ pending: 0, conflicts: 0 });
    expect(await customerBalance(one.db, (await one.db.customers.get(customer.id))!)).toBe(25_000);
    await two.engine.syncNow();
    expect((await two.db.customers.get(customer.id))?.balance).toBe(25_000);

    const remote = await env.call('GET', `/customers/${customer.id}`, { token: env.tokens.manager });
    expect(remote.body).toMatchObject({ balance: 25_000, recentPayments: [{ amount: 15_000, method: 'cash' }] });
    await closeCashSession(one.db, cashier, session, 15_000, 0);
    await one.engine.syncNow();
    const closed = await env.call('GET', `/cash-sessions/${session.id}`, { token: env.tokens.manager });
    expect(closed.body).toMatchObject({ expectedHtg: 15_000, diffHtg: 0, summary: { customerPaymentsCash: 15_000 } });
  });
});

describe('back-office: customers, journal, devices', () => {
  it('lists who owes, biggest debt first, with the total owed', async () => {
    const manager = await UserSession.login(new ApiClient(baseUrl), 'manager@test.ht', PASSWORD);
    const owing = await listCustomers(manager, { owing: true, pageSize: 500 });
    expect(owing.items.length).toBeGreaterThan(0);
    expect(owing.items.every((c) => c.balance > 0)).toBe(true);
    const balances = owing.items.map((c) => c.balance);
    expect(balances).toEqual([...balances].sort((a, b) => b - a));
    expect(owing.totalOwed).toBe(balances.reduce((a, b) => a + b, 0));

    const fresh = await createCustomerAudit(manager, { name: 'Zo Pa Dwe', creditLimit: 50_000 });
    expect(fresh).toMatchObject({ balance: 0, creditLimit: 50_000 });
    expect((await listCustomers(manager, { owing: true, q: 'Zo Pa Dwe' })).items).toEqual([]);
  });

  it('the journal shows refunds and payments, for the owner and the admin only', async () => {
    const owner = await UserSession.login(new ApiClient(baseUrl), 'owner@test.ht', PASSWORD);
    const refunds = await listAudit(owner, { action: 'sale.refund' });
    expect(refunds.total).toBeGreaterThanOrEqual(3);
    expect(refunds.items[0]).toMatchObject({ action: 'sale.refund', entity: 'sale', userName: expect.any(String) });
    expect((await listAudit(owner, { action: 'customer.payment' })).items[0]?.detail).toMatchObject({ amount: 15_000, method: 'cash' });
    const manager = await UserSession.login(new ApiClient(baseUrl), 'manager@test.ht', PASSWORD);
    await expect(listAudit(manager, {})).rejects.toMatchObject({ status: 403 });
  });

  it('a rotated secret or a deactivated device stops the old register', async () => {
    const admin = await UserSession.login(new ApiClient(baseUrl), 'admin@test.ht', PASSWORD);
    const devices = await listDevices(admin);
    expect(devices.map((d) => d.prefix)).toEqual(expect.arrayContaining(['K1', 'K2']));
    const target = devices.find((d) => d.prefix === 'K2')!;
    expect(target.lastSeenAt).toBeTruthy();

    const before = register('device2');
    await before.engine.syncNow();
    expect(before.engine.state.lastError).toBeNull();
    const { secret } = await rotateDeviceSecret(admin, target.id);
    const stale = register('device2');
    await stale.engine.syncNow();
    expect(stale.engine.state.lastError).toBeTruthy();

    const renewed = new ApiClient(baseUrl, { deviceId: target.id, secret });
    const db = new LocalDb(`it-${crypto.randomUUID()}`);
    const engine = new SyncEngine(db, renewed);
    await engine.syncNow();
    expect(engine.state.lastError).toBeNull();

    await updateDevice(admin, target.id, { active: false });
    const off = new SyncEngine(new LocalDb(`it-${crypto.randomUUID()}`), new ApiClient(baseUrl, { deviceId: target.id, secret }));
    await off.syncNow();
    expect(off.state.lastError).toBeTruthy();
    await updateDevice(admin, target.id, { active: true });
  });
});
