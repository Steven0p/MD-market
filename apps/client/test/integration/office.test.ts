/**
 * Back-office calls against the real API (PGlite in memory), and the register picking
 * the changes up through /sync/pull (SPEC §8, §9).
 */
import type { AddressInfo } from 'node:net';
import { DEFAULT_SETTINGS } from '@mdmarket/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, type TestEnv, setup } from '../../../api/test/helpers.ts';
import { LocalDb } from '../../src/db/local.ts';
import { ApiClient, ApiError } from '../../src/lib/api.ts';
import { newId } from '../../src/lib/ids.ts';
import { verifyPin } from '../../src/lib/pin.ts';
import { SessionExpiredError, UserSession } from '../../src/lib/user-session.ts';
import * as office from '../../src/office/api.ts';
import { changedFields, planInventory, presetRange } from '../../src/office/logic.ts';
import { addProduct, emptyCart } from '../../src/pos/cart.ts';
import { buildCatalogue } from '../../src/pos/catalogue.ts';
import { completeSale, openCashSession } from '../../src/pos/operations.ts';
import { makePayment } from '../../src/pos/payment.ts';
import { SyncEngine } from '../../src/sync/engine.ts';
import { useApp } from '../../src/state/app.ts';

let env: TestEnv;
let api: ApiClient;
let baseUrl: string;
let manager: UserSession;
let owner: UserSession;
let admin: UserSession;
const today = () => presetRange('today', new Date(), DEFAULT_SETTINGS.timezone);

beforeAll(async () => {
  env = await setup();
  await env.app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${(env.app.server.address() as AddressInfo).port}`;
  api = new ApiClient(baseUrl, { deviceId: env.device.id, secret: env.device.secret });
  manager = await UserSession.login(api, 'manager@test.ht', PASSWORD, env.device.id);
  owner = await UserSession.login(api, 'owner@test.ht', PASSWORD);
  admin = await UserSession.login(api, 'admin@test.ht', PASSWORD);
});
afterAll(async () => {
  await env?.close();
});

function register() {
  const db = new LocalDb(`office-${crypto.randomUUID()}`);
  return { db, engine: new SyncEngine(db, api) };
}

describe('back-office ⇄ server', () => {
  it('creates a product, changes its price, and the register sees both', async () => {
    const category = await office.createCategory(manager, 'Bwason');
    const id = newId();
    const created = await office.createProduct(manager, {
      id,
      name: 'Ji grenadya 1L',
      barcode: '7469990001',
      sku: null,
      categoryId: category.id,
      salePrice: 15_000,
      costPrice: 10_000,
      taxRate: 1000,
      minStock: 5,
      quickKey: true,
      active: true,
    });
    expect(created).toMatchObject({ id, stock: 0, quickKey: true });

    const { db, engine } = register();
    await engine.syncNow();
    expect(await db.products.get(id)).toMatchObject({ salePrice: 15_000, categoryId: category.id });

    const patch = changedFields(
      { salePrice: created.salePrice, name: created.name },
      { salePrice: 16_500, name: created.name },
    );
    expect(patch).toEqual({ salePrice: 16_500 });
    await office.updateProduct(manager, id, patch);
    await engine.syncNow();
    expect((await db.products.get(id))?.salePrice).toBe(16_500);

    const page = await office.listProducts(manager, { q: 'grenadya', active: true });
    expect(page.items.map((p) => p.id)).toEqual([id]);
    await expect(office.createProduct(manager, { ...created, id: newId(), sku: null })).rejects.toMatchObject({ code: 'BARCODE_TAKEN' });

    // A cashier token cannot reach the back-office.
    const cashier = await UserSession.login(api, 'cashier@test.ht', PASSWORD);
    await expect(office.updateProduct(cashier, id, { salePrice: 1 })).rejects.toMatchObject({ status: 403 });
  });

  it('moves stock, refuses to go below zero, and counts an inventory', async () => {
    const product = await office.createProduct(manager, {
      name: 'Savon lave', barcode: null, sku: 'SAV-1', categoryId: null,
      salePrice: 8_500, costPrice: 6_000, taxRate: 1000, minStock: 2, quickKey: false, active: true,
    });
    await office.createMove(manager, { id: newId(), productId: product.id, type: 'in', qty: 10, reason: null });
    const out = office.createMove(manager, { id: newId(), productId: product.id, type: 'out', qty: 20, reason: 'Tès' });
    await expect(out).rejects.toMatchObject({ code: 'STOCK_INSUFFICIENT' });
    await office.createMove(manager, { id: newId(), productId: product.id, type: 'loss', qty: 1, reason: 'Kase' });

    const moves = await office.listMoves(manager, product.id);
    expect(moves.items.map((m) => [m.type, m.qty])).toEqual([
      ['loss', -1],
      ['in', 10],
    ]);

    const all = await office.listAllStock(manager);
    const row = all.find((r) => r.productId === product.id)!;
    expect(row.stock).toBe(9);
    const plan = planInventory(all, { [product.id]: '7' });
    expect(plan).toMatchObject({ counts: [{ productId: product.id, counted: 7 }], differences: 1 });

    const invId = newId();
    const inv = await office.createInventory(manager, { id: invId, note: 'Fen mwa', counts: plan.counts });
    expect(inv.items).toEqual([expect.objectContaining({ productId: product.id, expected: 9, counted: 7, diff: -2 })]);
    expect((await office.listInventories(manager)).items[0]).toMatchObject({ id: invId, lines: 1, adjustments: 1 });
    expect((await office.listStock(manager, { q: 'Savon' })).items[0]?.stock).toBe(7);
    expect((await office.listStock(manager, { belowMin: true })).items.some((r) => r.productId === product.id)).toBe(false);
  });

  it('receives a purchase: stock in, cost updated, then it is locked', async () => {
    const supplier = await office.createSupplier(manager, { name: 'Distribitè Okap', phone: '3800-0000', email: null, address: null });
    const product = await office.createProduct(manager, {
      name: 'Lwil 1L', barcode: null, sku: null, categoryId: null,
      salePrice: 45_000, costPrice: 35_000, taxRate: 1000, minStock: 0, quickKey: false, active: true,
    });
    const draft = await office.createPurchase(manager, {
      id: newId(),
      supplierId: supplier.id,
      note: null,
      items: [{ productId: product.id, qty: 12, unitCost: 36_000, expiryDate: null }],
    });
    expect(draft).toMatchObject({ status: 'draft', total: 432_000 });
    const edited = await office.updatePurchase(manager, draft.id, {
      supplierId: supplier.id,
      note: 'Livrezon madi',
      items: [{ productId: product.id, qty: 24, unitCost: 36_000, expiryDate: '2027-06-30' }],
    });
    expect(edited.total).toBe(864_000);

    const received = await office.receivePurchase(manager, draft.id, [
      { purchaseItemId: edited.items[0]!.id, receivedQty: 20, expiryDate: '2027-06-30' },
    ]);
    expect(received).toMatchObject({ status: 'received', total: 720_000 });
    expect(received.items[0]).toMatchObject({ qty: 24, receivedQty: 20 });

    const after = (await office.listProducts(manager, { q: 'Lwil 1L' })).items[0]!;
    expect(after).toMatchObject({ stock: 20, costPrice: 36_000 });
    await expect(office.cancelPurchase(manager, draft.id)).rejects.toBeInstanceOf(ApiError);
    expect((await office.listPurchases(manager, { status: 'received', supplierId: supplier.id })).total).toBe(1);
  });

  it('reports a day of sales from the register, profit for the owner only', async () => {
    const product = await office.createProduct(manager, {
      name: 'Kafe Rebo', barcode: null, sku: null, categoryId: null,
      salePrice: 30_000, costPrice: 20_000, taxRate: 1000, minStock: 0, quickKey: false, active: true,
    });
    await office.createMove(manager, { id: newId(), productId: product.id, type: 'in', qty: 10, reason: null });
    const before = (await office.salesDaily(manager, today())).totals;

    const { db, engine } = register();
    await engine.syncNow();
    const cashier = { id: env.users.cashier, name: 'cashier', role: 'cashier' as const };
    const session = await openCashSession(db, cashier, 0, 0);
    await completeSale(db, {
      cart: addProduct(emptyCart(), (await db.products.get(product.id))!, 2).cart,
      payments: [makePayment('cash', 'HTG', 60_000, DEFAULT_SETTINGS.usdRate)],
      settings: DEFAULT_SETTINGS,
      session,
      actor: cashier,
      device: { serverUrl: '', deviceId: env.device.id, secret: env.device.secret, name: 'K1', prefix: env.device.prefix },
    });
    await engine.syncNow();
    expect(engine.state.conflicts).toBe(0);

    const daily = await office.salesDaily(manager, today());
    expect(daily.totals.total - before.total).toBe(60_000);
    expect(daily.totals.salesCount - before.salesCount).toBe(1);
    const byProduct = await office.salesByProduct(manager, today());
    expect(byProduct.rows.find((r) => r.productId === product.id)).toMatchObject({ netQty: 2, netRevenue: 60_000 });
    const byCashier = await office.salesByCashier(manager, today());
    expect(byCashier.rows.find((r) => r.userId === env.users.cashier)?.salesCount).toBeGreaterThanOrEqual(1);
    expect((await office.lowStockReport(manager)).rows).toBeInstanceOf(Array);
    expect((await office.cashSessionsReport(manager, today())).totals).toHaveProperty('sessions');

    await expect(office.profitReport(manager, today())).rejects.toMatchObject({ status: 403 });
    const profit = await office.profitReport(owner, today());
    expect(profit.totals.cost).toBeGreaterThanOrEqual(40_000);
  });

  it('manages users and PINs, and the register can check the new PIN offline', async () => {
    const user = await office.createUser(admin, { name: 'Rose', email: 'rose@test.ht', password: 'rose-password-1', role: 'cashier', pin: '2468' });
    expect(user).toMatchObject({ role: 'cashier', hasPin: true, active: true });
    const { db, engine } = register();
    await engine.syncNow();
    expect(await verifyPin('2468', (await db.users.get(user.id))!.pinHash)).toBe(true);

    expect(await office.updateUser(admin, user.id, { pin: null })).toMatchObject({ hasPin: false });
    await engine.syncNow();
    expect((await db.users.get(user.id))?.pinHash).toBeNull();

    await expect(office.updateUser(admin, env.users.admin, { role: 'owner' })).rejects.toMatchObject({ code: 'LAST_ADMIN' });
    await expect(office.listUsers(manager)).rejects.toMatchObject({ status: 403 });
    expect((await office.listUsers(admin)).some((u) => u.email === 'rose@test.ht')).toBe(true);
  });

  it('deletes, and the registers stop selling, crediting and letting in what is gone', async () => {
    const { db, engine } = register();
    const category = await office.createCategory(manager, 'Pou efase');
    const product = await office.createProduct(manager, {
      name: 'Bonbon siwo', barcode: '7469990999', sku: null, categoryId: category.id,
      salePrice: 2_500, costPrice: 1_500, taxRate: 0, minStock: 0, quickKey: true, active: true,
    });
    const customer = await office.createCustomer(manager, { name: 'Ti Jak' });
    const user = await office.createUser(admin, { name: 'Lina', email: 'lina@test.ht', password: 'lina-password-1', role: 'cashier', pin: '1357' });
    const { device } = await office.createDevice(admin, { name: 'Kès 9', prefix: 'K9' });
    await engine.syncNow();
    expect(buildCatalogue(await db.products.toArray(), await db.categories.toArray()).byCode('7469990999')?.id).toBe(product.id);

    expect(await office.deleteProduct(manager, product.id)).toEqual({ id: product.id });
    await office.deleteCategory(manager, category.id);
    await office.deleteCustomer(manager, customer.id);
    await office.deleteUser(admin, user.id);
    await office.deleteDevice(admin, device.id);
    await engine.syncNow();

    const catalogue = buildCatalogue(await db.products.toArray(), await db.categories.toArray());
    expect(catalogue.byCode('7469990999')).toBeUndefined();
    expect(catalogue.categories.some((c) => c.id === category.id)).toBe(false);
    expect(await db.products.get(product.id)).toMatchObject({ name: 'Bonbon siwo', active: false }); // the name, for old tickets
    expect(await db.customers.get(customer.id)).toMatchObject({ active: false });
    expect(await db.users.get(user.id)).toMatchObject({ active: false, pinHash: null });
    expect((await office.listDevices(admin)).some((d) => d.id === device.id)).toBe(false);
    await expect(UserSession.login(api, 'lina@test.ht', 'lina-password-1')).rejects.toMatchObject({ status: 401 });

    // The barcode is free for another product, on the registers too.
    const next = await office.createProduct(manager, {
      name: 'Bonbon nouvo', barcode: '7469990999', sku: null, categoryId: null,
      salePrice: 3_000, costPrice: 2_000, taxRate: 0, minStock: 0, quickKey: false, active: true,
    });
    await engine.syncNow();
    expect(buildCatalogue(await db.products.toArray(), []).byCode('7469990999')?.id).toBe(next.id);

    await expect(office.deleteUser(admin, env.users.admin)).rejects.toMatchObject({ code: 'SELF_DELETE' });
    await expect(office.deleteUser(manager, env.users.cashier)).rejects.toMatchObject({ status: 403 });
  });

  it('changes the dollar rate for every register', async () => {
    const settings = await office.updateSettings(admin, { usdRate: 131.25 });
    expect(settings.usdRate).toBe(131.25);
    const { db, engine } = register();
    await engine.syncNow();
    expect((await db.getMeta('settings'))?.usdRate).toBe(131.25);
    await expect(office.updateSettings(manager, { usdRate: 1 })).rejects.toMatchObject({ status: 403 });
  });

  it('refreshes against the real server, and a logged-out session expires', async () => {
    let now = Date.now();
    const tokens = await api.request<import('../../src/lib/user-session.ts').TokenPair>('POST', '/auth/login', {
      body: { email: 'manager@test.ht', password: PASSWORD },
    });
    const session = new UserSession(api, tokens, undefined, () => now);
    now += 20 * 60_000; // past the 15-minute access token
    expect((await office.listCategories(session)).length).toBeGreaterThan(0);

    await session.logout();
    await expect(office.listCategories(session)).rejects.toBeInstanceOf(SessionExpiredError);
  });
});

describe('back-office on a device that is not a register', () => {
  const app = () => useApp.getState();

  it.each(['admin', 'owner', 'manager'] as const)('%s signs in with email and password only', async (role) => {
    const before = (await office.listDevices(admin)).length;
    expect(await app().openOffice(baseUrl, `${role}@test.ht`, PASSWORD)).toBe(true);
    expect(app()).toMatchObject({ phase: 'office', device: null, engine: null, user: { role } });
    expect(app().settings.storeName).toBe((await office.getSettings(admin)).storeName);
    // Only the admin may read the list of people.
    expect(app().users.length > 0).toBe(role === 'admin');
    expect((await office.listDevices(admin)).length).toBe(before);
    expect(await app().db.getMeta('device')).toBeUndefined();

    // Signing out (or the inactivity lock) goes back to the first screen, with the address and email kept.
    app().lock();
    expect(app()).toMatchObject({ phase: 'setup', user: null, office: null, users: [], serverUrl: baseUrl, officeEmail: `${role}@test.ht` });
    expect(app().productNames.size).toBe(0);
    expect(await app().db.getMeta('serverUrl')).toBe(baseUrl);
  });

  it('sends a cashier to a register, and refuses a wrong password', async () => {
    expect(await app().openOffice(baseUrl, 'cashier@test.ht', PASSWORD)).toBe(false);
    expect(app()).toMatchObject({ user: null, office: null });
    await expect(app().openOffice(baseUrl, 'owner@test.ht', 'pa-bon-ditou')).rejects.toMatchObject({ status: 401 });
    expect(app().user).toBeNull();
  });

  it('knows every product without a register, and reads them again after a write', async () => {
    await app().openOffice(baseUrl, 'manager@test.ht', PASSWORD);
    await app().loadOfficeCatalogue();
    const session = app().office!;
    expect(app().productNames.size).toBe((await office.listProducts(session, { deleted: true })).total);

    const product = await office.createProduct(session, {
      name: 'Luil Gourmet 1L', barcode: '7469990777', sku: null, categoryId: null,
      salePrice: 30_000, costPrice: 25_000, taxRate: 1000, minStock: 0, quickKey: false, active: true,
    });
    await app().loadOfficeCatalogue();
    expect(app().productNames.has(product.id)).toBe(false); // already loaded, no write announced
    app().officeChanged();
    await app().loadOfficeCatalogue();
    expect(app().productNames.get(product.id)).toBe('Luil Gourmet 1L');
    expect(app().catalogue.byCode('7469990777')?.id).toBe(product.id);

    // Deleted: no longer offered for new orders, but the old ones still show its name.
    await office.deleteProduct(session, product.id);
    app().officeChanged();
    await app().loadOfficeCatalogue();
    expect(app().catalogue.byCode('7469990777')).toBeUndefined();
    expect(app().productNames.get(product.id)).toBe('Luil Gourmet 1L');

    // Nothing stays on a device that is not a register, and there is no till to go back to.
    expect(await app().db.products.count()).toBe(0);
    app().leaveOffice();
    expect(app()).toMatchObject({ phase: 'setup', user: null });
  });

  it('a purchase order from there works like one from a register', async () => {
    await app().openOffice(baseUrl, 'owner@test.ht', PASSWORD);
    const session = app().office!;
    const supplier = await office.createSupplier(session, { name: 'Depo Delmas', phone: null, email: null, address: null });
    const [product] = (await office.listProducts(session, {})).items;
    const purchase = await office.createPurchase(session, {
      id: newId(), supplierId: supplier.id, note: null, items: [{ productId: product!.id, qty: 4, unitCost: 1_000, expiryDate: null }],
    });
    const received = await office.receivePurchase(session, purchase.id, []);
    expect(received.status).toBe('received');
    await expect(office.deletePurchase(session, purchase.id)).rejects.toMatchObject({ code: 'PURCHASE_RECEIVED' });

    const draft = await office.createPurchase(session, {
      id: newId(), supplierId: supplier.id, note: null, items: [{ productId: product!.id, qty: 1, unitCost: 1_000, expiryDate: null }],
    });
    await expect(office.deleteSupplier(session, supplier.id)).rejects.toMatchObject({ code: 'SUPPLIER_IN_DRAFT' });
    expect(await office.deletePurchase(session, draft.id)).toEqual({ id: draft.id });
    await office.deleteSupplier(session, supplier.id);
    expect((await office.listSuppliers(session)).some((x) => x.id === supplier.id)).toBe(false);
    expect((await office.getPurchase(session, purchase.id)).supplier.name).toBe('Depo Delmas');
    app().lock();
  });
});

describe('this device as a register', () => {
  const app = () => useApp.getState();

  it('changes server only for one that knows it, and comes back to the first screen when removed', async () => {
    const created = await office.createDevice(admin, { name: 'Kès tès', prefix: 'KT' });
    await app().configureDevice({ serverUrl: baseUrl, deviceId: created.device.id, secret: created.secret, name: 'Kès tès', prefix: 'KT' });
    await app().engine!.syncNow();
    expect(await app().db.products.count()).toBeGreaterThan(0);

    const engine = app().engine;
    await expect(app().changeServer('http://127.0.0.1:1')).rejects.toThrow();
    expect(app().device?.serverUrl).toBe(baseUrl);
    expect(app().engine).toBe(engine);
    const other = baseUrl.replace('127.0.0.1', 'localhost'); // same server by another name
    await app().db.setMeta('cursor', 9_999_999); // the old server had counted further
    await app().changeServer(other);
    expect(app().device).toMatchObject({ serverUrl: other, deviceId: created.device.id });

    await app().engine!.syncNow();
    expect(await app().db.getMeta('cursor')).toBeLessThan(9_999_999);

    // Deleted on the server: sync says so, and the register can be removed from the device.
    await app().engine!.syncNow();
    await office.deleteDevice(admin, created.device.id);
    await app().engine!.syncNow({ force: true });
    expect(app().sync.lastError?.code).toMatch(/INVALID_DEVICE_CREDENTIALS|DEVICE_DISABLED/);
    await app().setPrinter({ ...app().printer });
    await app().forgetDevice();
    expect(app()).toMatchObject({ phase: 'setup', device: null, engine: null, users: [], serverUrl: other });
    expect(app().sync.lastError).toBeNull();
    expect(await app().db.products.count()).toBe(0);
    expect(await app().db.getMeta('device')).toBeUndefined();
    expect(await app().db.getMeta('cursor')).toBeUndefined();
    expect(await app().db.getMeta('printer')).toBeDefined(); // the printer stays plugged in
  });
});
