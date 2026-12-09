/**
 * The register against the real API (PGlite in memory): pull, offline-first sale,
 * push, void, close, conflicts, and network loss (SPEC §9, §12).
 */
import type { AddressInfo } from 'node:net';
import { DEFAULT_SETTINGS } from '@mdmarket/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createProduct, type TestEnv, setup } from '../../../api/test/helpers.ts';
import { type DeviceConfig, LocalDb } from '../../src/db/local.ts';
import { ApiClient } from '../../src/lib/api.ts';
import { verifyPin } from '../../src/lib/pin.ts';
import { addProduct, emptyCart } from '../../src/pos/cart.ts';
import {
  type Actor,
  closeCashSession,
  completeSale,
  createCustomer,
  localStockLevels,
  openCashSession,
  voidSale,
} from '../../src/pos/operations.ts';
import { makePayment } from '../../src/pos/payment.ts';
import { SyncEngine } from '../../src/sync/engine.ts';
import { openCustomers, openUsers } from '../../src/db/sealed.ts';
import { isSealed, Vault } from '../../src/lib/vault.ts';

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

function register(deviceKey: 'device' | 'device2' = 'device') {
  const d = env[deviceKey];
  const device: DeviceConfig = { serverUrl: baseUrl, deviceId: d.id, secret: d.secret, name: d.prefix, prefix: d.prefix };
  const db = new LocalDb(`it-${crypto.randomUUID()}`);
  const api = new ApiClient(baseUrl, { deviceId: d.id, secret: d.secret });
  return { db, device, engine: new SyncEngine(db, api) };
}

async function localActor(db: LocalDb, id: string): Promise<Actor> {
  const u = await db.users.get(id);
  if (!u) throw new Error(`user ${id} not pulled`);
  return { id: u.id, name: u.name, role: u.role };
}

describe('register ⇄ server', () => {
  it('pulls the catalogue and the PIN hashes the register needs offline', async () => {
    const product = await createProduct(env, { name: 'Lwil 1L', salePrice: 25_000, barcode: '75010001' }, 10);
    const { db, engine } = register();
    await engine.syncNow();
    // No settings saved on the server yet: the register keeps the shared defaults.
    expect(await db.getMeta('settings')).toBeUndefined();

    const patched = await env.call('PATCH', '/settings', { token: env.tokens.admin, body: { usdRate: 131.5 } });
    expect(patched.status).toBe(200);
    await engine.syncNow();

    expect(engine.state).toMatchObject({ online: true, pending: 0, conflicts: 0, lastError: null });
    expect(await db.products.get(product.id)).toMatchObject({ name: 'Lwil 1L', barcode: '75010001', salePrice: 25_000 });
    expect((await db.stock.get(product.id))?.qty).toBe(10);
    expect(await db.getMeta('settings')).toMatchObject({ usdRate: 131.5, timezone: DEFAULT_SETTINGS.timezone });

    // PINs are argon2id hashes from the server (@node-rs/argon2), checked here with hash-wasm.
    const cashier = await db.users.get(env.users.cashier);
    expect(cashier?.pinHash).toMatch(/^\$argon2id\$/);
    expect(await verifyPin('1234', cashier!.pinHash)).toBe(true);
    expect(await verifyPin('4321', cashier!.pinHash)).toBe(false);
    expect(await verifyPin('1234', null)).toBe(false);
  });

  it('sells offline-first, pushes, voids, closes, and ends equal to the server', async () => {
    const product = await createProduct(env, { name: 'Diri 5 liv', salePrice: 25_000 }, 10);
    const { db, device, engine } = register();
    await engine.syncNow();
    const cashier = await localActor(db, env.users.cashier);
    const manager = await localActor(db, env.users.manager);
    const settings = (await db.getMeta('settings')) ?? DEFAULT_SETTINGS;

    // Everything below happens locally first.
    const session = await openCashSession(db, cashier, 100_000, 0);
    const cart = addProduct(emptyCart(), (await db.products.get(product.id))!, 3).cart;
    const sale = await completeSale(db, {
      cart,
      payments: [makePayment('cash', 'HTG', 80_000, settings.usdRate)],
      settings,
      session,
      actor: cashier,
      device,
    });
    expect(sale.body.changeDue).toBe(5_000);
    expect((await localStockLevels(db)).get(product.id)).toBe(7);

    await engine.syncNow();
    expect(engine.state).toMatchObject({ pending: 0, conflicts: 0 });
    expect((await db.sales.get(sale.id))?.syncStatus).toBe('done');
    const remote = await env.call('GET', `/sales/${sale.id}`, { token: env.tokens.manager });
    expect(remote.body).toMatchObject({ number: sale.number, total: 75_000, status: 'completed' });
    expect((await db.stock.get(product.id))?.qty).toBe(7);

    await voidSale(db, (await db.sales.get(sale.id))!, manager, 'Kliyan an chanje lide');
    const { summary } = await closeCashSession(db, cashier, session, 100_000, 0);
    expect(summary.expectedHtg).toBe(100_000);
    await engine.syncNow();
    expect(engine.state).toMatchObject({ pending: 0, conflicts: 0 });

    expect((await env.call('GET', `/sales/${sale.id}`, { token: env.tokens.manager })).body.status).toBe('voided');
    const closed = await env.call('GET', `/cash-sessions/${session.id}`, { token: env.tokens.manager });
    expect(closed.body).toMatchObject({ expectedHtg: 100_000, countedHtg: 100_000, diffHtg: 0 });
    expect(closed.body.closedAt).toBeTruthy();
    expect((await db.stock.get(product.id))?.qty).toBe(10);
  });

  it('retries an op whose dependency is missing, without blocking the ops behind it', async () => {
    const product = await createProduct(env, { salePrice: 10_000 }, 5);
    const { db, device, engine } = register('device2');
    await engine.syncNow();
    const cashier = await localActor(db, env.users.cashier2);
    const settings = (await db.getMeta('settings')) ?? DEFAULT_SETTINGS;

    // A session the server has not received (yet): the sale must wait, not be rejected.
    const ghost = { id: crypto.randomUUID(), userId: cashier.id, userName: cashier.name, openedAt: new Date().toISOString(), openingHtg: 0, openingUsd: 0 };
    const sale = await completeSale(db, {
      cart: addProduct(emptyCart(), (await db.products.get(product.id))!).cart,
      payments: [makePayment('cash', 'HTG', 10_000, settings.usdRate)],
      settings,
      session: ghost,
      actor: cashier,
      device,
    });
    const customer = await createCustomer(db, cashier, { name: 'Pòl Antwàn', phone: '3700-0000' });

    const before = Date.now();
    await engine.syncNow();
    expect(engine.state).toMatchObject({ pending: 1, conflicts: 0 });
    const op = await db.outbox.where('entityId').equals(sale.id).first();
    expect(op).toMatchObject({ status: 'failed', attempts: 1 });
    expect(op?.nextAttemptAt).toBeGreaterThan(before);
    expect(op?.lastError?.code).toBeTruthy();
    expect((await db.sales.get(sale.id))?.syncStatus).toBe('pending');

    // The op behind it went through.
    const remoteCustomer = await env.call('GET', `/customers/${customer.id}`, { token: env.tokens.manager });
    expect(remoteCustomer.body).toMatchObject({ name: 'Pòl Antwàn' });
  });

  it('marks an op the server can never accept as a conflict, and retries it once fixed', async () => {
    const product = await createProduct(env, { salePrice: 10_000 }, 5);
    const { db, device, engine } = register('device2');
    await engine.syncNow();
    const cashier = await localActor(db, env.users.cashier2);
    const settings = (await db.getMeta('settings')) ?? DEFAULT_SETTINGS;
    const session = await openCashSession(db, cashier, 0, 0);
    const sale = await completeSale(db, {
      cart: addProduct(emptyCart(), (await db.products.get(product.id))!).cart,
      payments: [makePayment('cash', 'HTG', 10_000, settings.usdRate)],
      settings,
      session,
      actor: cashier,
      device,
    });

    // Simulate a client bug: totals that disagree with the server's maths.
    const op = (await db.outbox.where('entityId').equals(sale.id).first())!;
    const good = op.data;
    const totals = good.totals as Record<string, number>;
    await db.outbox.update(op.seq!, { data: { ...good, totals: { ...totals, tax: totals.tax! + 1 } } });

    await engine.syncNow();
    expect(engine.state).toMatchObject({ pending: 0, conflicts: 1 });
    expect((await db.sales.get(sale.id))?.syncStatus).toBe('conflict');
    const conflicted = (await db.outbox.get(op.seq!))!;
    expect(conflicted.status).toBe('conflict');
    expect(conflicted.lastError?.code).toBeTruthy();

    // A manager fixes the cause; the retry gets a fresh opId so the server does not replay the old answer.
    await db.outbox.update(op.seq!, { data: good });
    await engine.retryConflicts();
    await engine.syncNow();
    const retried = (await db.outbox.get(op.seq!))!;
    expect(retried.opId).not.toBe(op.opId);
    expect(retried.status).toBe('done');
    expect((await db.sales.get(sale.id))?.syncStatus).toBe('done');
    expect(engine.state).toMatchObject({ pending: 0, conflicts: 0 });
  });

  it('keeps everything queued while the server is unreachable', async () => {
    const db = new LocalDb(`it-${crypto.randomUUID()}`);
    const engine = new SyncEngine(db, new ApiClient('http://127.0.0.1:9', { deviceId: env.device.id, secret: env.device.secret }));
    const cashier: Actor = { id: env.users.cashier, name: 'cashier', role: 'cashier' };
    await openCashSession(db, cashier, 50_000, 0);

    await engine.syncNow();
    expect(engine.state).toMatchObject({ online: false, pending: 1 });
    expect((await db.outbox.toArray()).map((o) => o.status)).toEqual(['pending']);
  });

  it('a register whose local data was wiped resumes the sale numbers of the day', async () => {
    const product = await createProduct(env, { salePrice: 5_000 }, 20);
    const sellOne = async (r: ReturnType<typeof register>) => {
      await r.engine.syncNow();
      const cashier = await localActor(r.db, env.users.cashier);
      const session = await openCashSession(r.db, cashier, 0, 0);
      const settings = (await r.db.getMeta('settings')) ?? DEFAULT_SETTINGS;
      const sale = await completeSale(r.db, {
        cart: addProduct(emptyCart(), (await r.db.products.get(product.id))!).cart,
        payments: [makePayment('cash', 'HTG', 5_000, settings.usdRate)],
        settings,
        session,
        actor: cashier,
        device: r.device,
      });
      await closeCashSession(r.db, cashier, session, 5_000, 0);
      await r.engine.syncNow();
      return { sale, state: r.engine.state };
    };
    // K1 has no open session left by the tests above (K2 has one, on purpose).
    const first = await sellOne(register('device'));
    // Same register, empty local database (reinstalled): the pull tells it where the day stands.
    const second = await sellOne(register('device'));
    const seq = (n: string) => Number(n.split('-')[2]);
    expect(seq(second.sale.number)).toBe(seq(first.sale.number) + 1);
    expect(second.state).toMatchObject({ pending: 0, conflicts: 0 });
  });
});

describe('local data protection (SPEC §10.1)', () => {
  it('keeps PIN hashes and customer contacts sealed at rest, through pull and push', async () => {
    const { db, engine } = register();
    db.vault = (await Vault.load(db.vaultStorage(), null)).vault;
    await engine.syncNow();

    // Pulled PIN hashes are sealed in IndexedDB and still verify once opened.
    const raw = (await db.users.get(env.users.cashier))!;
    expect(isSealed(raw.pinHash)).toBe(true);
    expect(raw.pinHash).not.toContain('argon2');
    const [cashierRow] = await openUsers(db, [raw]);
    expect(await verifyPin('1234', cashierRow!.pinHash)).toBe(true);

    // A customer created at the register: sealed in its table, sent in clear, dropped from the outbox once done.
    const cashier = await localActor(db, env.users.cashier);
    const customer = await createCustomer(db, cashier, { name: 'Jozèf Sekirite', phone: '3711-2222' });
    expect(customer.phone).toBe('3711-2222');
    expect(isSealed((await db.customers.get(customer.id))?.phone)).toBe(true);
    const op = await db.outbox.where('entityId').equals(customer.id).first();
    expect(op?.data.phone).toBe('3711-2222');

    await engine.syncNow();
    expect((await db.outbox.where('entityId').equals(customer.id).first())?.status).toBe('done');
    expect((await db.outbox.where('entityId').equals(customer.id).first())?.data.phone).toBeNull();
    const remote = await env.call('GET', `/customers/${customer.id}`, { token: env.tokens.manager });
    expect(remote.body).toMatchObject({ name: 'Jozèf Sekirite', phone: '3711-2222' });

    // Pulled back from the server: sealed again, opens to the same phone.
    const pulled = (await db.customers.get(customer.id))!;
    expect(isSealed(pulled.phone)).toBe(true);
    expect((await openCustomers(db, [pulled]))[0]?.phone).toBe('3711-2222');
  });
});
