/** Deleting (SPEC §8): gone from every list, while sales, reports and the journal keep their history. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditActions, buildSale, createProduct, openSession, PASSWORD, setup, type TestEnv, uuid } from './helpers.ts';

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(() => env.close());

const del = (url: string, token = env.tokens.manager) => env.call('DELETE', url, { token });
const list = async (url: string, token = env.tokens.manager) => {
  const body = (await env.call('GET', url, { token, query: url === '/products' || url === '/customers' ? { pageSize: 500 } : {} })).body;
  return (Array.isArray(body) ? body : body.items) as { id: string; name: string }[];
};
const has = async (url: string, id: string, token?: string) => (await list(url, token)).some((r) => r.id === id);
const deviceToken = async (d = env.device) =>
  (await env.call('POST', '/auth/device-token', { body: { deviceId: d.id, secret: d.secret } })).body?.accessToken as string;
const pull = async (since = 0) => (await env.call('GET', '/sync/pull', { token: await deviceToken(), query: { since, limit: 5000 } })).body;
const withDeleted = async () =>
  (await env.call('GET', '/products', { token: env.tokens.manager, query: { deleted: true, pageSize: 500 } })).body.items as { id: string; stock: number }[];
const post = async (url: string, body: object, token = env.tokens.manager) => {
  const res = await env.call('POST', url, { token, body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
};
const newUser = (email: string, role = 'cashier') => post('/users', { name: email.split('@')[0], email, password: PASSWORD, role, pin: '4321' }, env.tokens.admin);

describe('who may delete', () => {
  it('needs the permission that writes', async () => {
    const id = uuid();
    const { cashier, manager, owner, admin } = env.tokens;
    const tries: [string, string][] = [
      [`/products/${id}`, cashier], [`/categories/${id}`, cashier], [`/customers/${id}`, cashier], [`/suppliers/${id}`, cashier], [`/purchases/${id}`, cashier],
      [`/users/${id}`, manager], [`/users/${id}`, owner], [`/devices/${id}`, owner], [`/products/${id}`, admin],
    ];
    for (const [url, token] of tries) expect((await del(url, token)).status, url).toBe(403);
    for (const url of ['/products', '/categories', '/customers', '/suppliers', '/purchases']) expect((await del(`${url}/${id}`)).status, url).toBe(404);
    for (const url of ['/users', '/devices']) expect((await del(`${url}/${id}`, admin)).status, url).toBe(404);
  });
});

describe('products and categories', () => {
  it('leaves the lists and the registers; its barcode is free again; past sales stay', async () => {
    const p = await createProduct(env, { name: 'Pou efase', barcode: '7461112223334' }, 10);
    const sessionId = await openSession(env, env.tokens.cashier, env.device.id);
    const sale = buildSale({ sessionId, lines: [{ product: p, qty: 2 }] });
    expect((await env.call('POST', '/sales', { token: env.tokens.cashier, deviceId: env.device.id, body: sale })).status).toBe(201);
    const cursor = (await pull()).cursor;

    const res = await del(`/products/${p.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: p.id });
    expect(await has('/products', p.id)).toBe(false);
    expect((await env.call('GET', `/products/${p.id}`, { token: env.tokens.manager })).status).toBe(404);
    expect((await env.call('PATCH', `/products/${p.id}`, { token: env.tokens.manager, body: { active: true } })).status).toBe(404);
    expect((await del(`/products/${p.id}`)).status).toBe(404);
    expect((await env.call('GET', '/stock', { token: env.tokens.manager, query: { q: 'Pou efase' } })).body.total).toBe(0);

    // The register hears about it as a product that is no longer sold.
    const changed = (await pull(cursor)).changes.products.find((x: { id: string }) => x.id === p.id);
    expect(changed).toMatchObject({ active: false, quickKey: false });

    // History: the sale, its line and the journal (names for old purchases on request).
    expect((await env.call('GET', `/sales/${sale.id}`, { token: env.tokens.manager })).body.items[0]).toMatchObject({ productId: p.id, name: 'Pou efase' });
    expect((await auditActions(env, 'product.delete')).find((a) => a.entityId === p.id)?.detail).toMatchObject({ name: 'Pou efase', stock: 8 });
    expect((await auditActions(env, 'product.create')).find((e) => e.entityId === p.id)?.entityName).toBe('Pou efase');
    expect((await withDeleted()).some((x) => x.id === p.id)).toBe(true);

    const again = await createProduct(env, { name: 'Nouvo', barcode: '7461112223334' });
    expect(again.id).not.toBe(p.id);

    // A register that was offline still sells it: the goods are gone, the sale counts.
    const late = buildSale({ sessionId, lines: [{ product: p, qty: 1 }] });
    const pushed = await env.call('POST', '/sync/push', {
      token: await deviceToken(),
      body: { ops: [{ opId: uuid(), type: 'sale.create', actorId: env.users.cashier, data: late }] },
    });
    expect(pushed.body.results[0].status).toBe('done');
    expect((await withDeleted()).find((x) => x.id === p.id)?.stock).toBe(7);
    await env.call('POST', `/cash-sessions/${sessionId}/close`, { token: env.tokens.cashier, deviceId: env.device.id, body: { countedHtg: 0 } });
  });

  it('a spreadsheet import does not bring a deleted product back', async () => {
    const p = await createProduct(env, { name: 'Ansyen savon', barcode: '7469998887776' });
    await del(`/products/${p.id}`);
    const res = await env.call('POST', '/products/import', {
      token: env.tokens.manager,
      body: { dryRun: false, rows: [{ row: 2, name: 'Savon', barcode: '7469998887776', salePrice: 5_000 }] },
    });
    expect(res.body).toMatchObject({ created: 1, updated: 0, failed: 0 });
    expect(await has('/products', p.id)).toBe(false);
  });

  it('a deleted category keeps its products, without a category', async () => {
    const c = await post('/categories', { name: 'Pwovizwa' });
    const p = await post('/products', { name: 'Nan kategori', salePrice: 1_000, categoryId: c.id });
    expect((await del(`/categories/${c.id}`)).status).toBe(200);
    expect(await has('/categories', c.id)).toBe(false);
    expect((await env.call('GET', `/products/${p.id}`, { token: env.tokens.manager })).body.categoryId).toBeNull();
    expect((await auditActions(env, 'category.delete')).find((a) => a.entityId === c.id)?.detail).toEqual({ name: 'Pwovizwa', products: 1 });
    const same = await post('/categories', { name: 'Pwovizwa' }); // the name is free again
    expect(same.id).not.toBe(c.id);
  });
});

describe('suppliers and purchase orders', () => {
  it('a draft holds its supplier and its products; it can be deleted, a received one cannot', async () => {
    const supplier = await post('/suppliers', { name: 'Founisè pou efase' });
    const p = await createProduct(env, { name: 'Komande' });
    const order = () => post('/purchases', { supplierId: supplier.id, items: [{ productId: p.id, qty: 5, unitCost: 100 }] });
    const draft = await order();
    expect((await del(`/suppliers/${supplier.id}`)).body.error.code).toBe('SUPPLIER_IN_DRAFT');
    expect((await del(`/products/${p.id}`)).body.error.code).toBe('PRODUCT_IN_DRAFT');

    expect((await del(`/purchases/${draft.id}`)).body).toEqual({ id: draft.id });
    expect((await env.call('GET', `/purchases/${draft.id}`, { token: env.tokens.manager })).status).toBe(404);
    expect((await auditActions(env, 'purchase.delete')).find((a) => a.entityId === draft.id)?.detail).toMatchObject({ supplier: 'Founisè pou efase', status: 'draft', total: 500 });

    const cancelled = await order();
    await env.call('POST', `/purchases/${cancelled.id}/cancel`, { token: env.tokens.manager });
    expect((await del(`/purchases/${cancelled.id}`)).status).toBe(200);

    const received = await order();
    await env.call('POST', `/purchases/${received.id}/receive`, { token: env.tokens.manager, body: {} });
    expect((await del(`/purchases/${received.id}`)).body.error.code).toBe('PURCHASE_RECEIVED');

    // Nothing pending: both can go, and the received order still shows the supplier's name.
    expect((await del(`/suppliers/${supplier.id}`)).status).toBe(200);
    expect((await del(`/products/${p.id}`)).status).toBe(200);
    expect(await has('/suppliers', supplier.id)).toBe(false);
    expect((await env.call('GET', `/purchases/${received.id}`, { token: env.tokens.manager })).body.supplier.name).toBe('Founisè pou efase');
    const refused = await env.call('POST', '/purchases', { token: env.tokens.manager, body: { supplierId: supplier.id, items: [{ productId: p.id, qty: 1, unitCost: 1 }] } });
    expect(refused.body.error.code).toBe('SUPPLIER_NOT_FOUND');
  });
});

describe('customers', () => {
  it('only with a zero balance; a late credit sale brings the customer back', async () => {
    const c = await post('/customers', { name: 'Madan Pyè', phone: '+509 3000-0000', creditLimit: 1_000_000 });
    const p = await createProduct(env, {}, 20);
    const sessionId = await openSession(env, env.tokens.cashier, env.device.id);
    const total = buildSale({ sessionId, lines: [{ product: p, qty: 1 }] }).totals.total;
    const credit = () => buildSale({ sessionId, lines: [{ product: p, qty: 1 }], customerId: c.id, payments: [{ method: 'credit', amount: total }] });
    const sell = (body: object) => env.call('POST', '/sales', { token: env.tokens.cashier, deviceId: env.device.id, body });
    const sold = await sell(credit());
    expect(sold.status, JSON.stringify(sold.body)).toBe(201);
    const refused = await del(`/customers/${c.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({ code: 'CUSTOMER_HAS_BALANCE', details: { balance: total } });

    await env.call('POST', `/customers/${c.id}/payments`, { token: env.tokens.cashier, deviceId: env.device.id, body: { id: uuid(), amount: total, method: 'cash' } });
    expect((await del(`/customers/${c.id}`)).status).toBe(200);
    expect(await has('/customers', c.id)).toBe(false);
    expect((await env.call('PATCH', `/customers/${c.id}`, { token: env.tokens.manager, body: { active: true } })).status).toBe(404);

    const late = await env.call('POST', '/sync/push', {
      token: await deviceToken(),
      body: { ops: [{ opId: uuid(), type: 'sale.create', actorId: env.users.cashier, data: credit() }] },
    });
    expect(late.body.results[0].status).toBe('done');
    expect((await env.call('GET', `/customers/${c.id}`, { token: env.tokens.manager })).body).toMatchObject({ active: true, balance: total });
    await env.call('POST', `/cash-sessions/${sessionId}/close`, { token: env.tokens.cashier, deviceId: env.device.id, body: { countedHtg: 0 } });
  });
});

describe('users', () => {
  it('cannot sign in any more, disappears from the registers, and frees the email', async () => {
    const u = await newUser('pati@test.ht', 'manager');
    const login = await env.login('pati@test.ht', PASSWORD);
    const cursor = (await pull()).cursor;

    expect((await del(`/users/${u.id}`, env.tokens.admin)).body).toEqual({ id: u.id });
    expect(await has('/users', u.id, env.tokens.admin)).toBe(false);
    expect((await env.login('pati@test.ht', PASSWORD)).status).toBe(401);
    expect((await env.call('GET', '/products', { token: login.body.accessToken })).status).toBe(401); // the open session too
    expect((await env.call('POST', '/auth/refresh', { body: { refreshToken: login.body.refreshToken } })).status).toBe(401);
    expect((await pull(cursor)).changes.users.find((x: { id: string }) => x.id === u.id)).toMatchObject({ active: false, pinHash: null });
    expect((await env.call('PATCH', `/users/${u.id}`, { token: env.tokens.admin, body: { active: true } })).status).toBe(404);
    expect((await auditActions(env, 'user.delete')).find((a) => a.entityId === u.id)?.detail).toEqual({ name: 'pati', email: 'pati@test.ht', role: 'manager' });

    const back = await newUser('pati@test.ht');
    expect(back.id).not.toBe(u.id);
    expect((await env.login('pati@test.ht', PASSWORD)).body.user.id).toBe(back.id);
  });

  it('not yourself, and not someone with an open register', async () => {
    expect((await del(`/users/${env.users.admin}`, env.tokens.admin)).body.error.code).toBe('SELF_DELETE');
    const sessionId = await openSession(env, env.tokens.cashier2, env.device2.id);
    expect((await del(`/users/${env.users.cashier2}`, env.tokens.admin)).body.error.code).toBe('USER_SESSION_OPEN');
    expect((await del(`/devices/${env.device2.id}`, env.tokens.admin)).body.error.code).toBe('DEVICE_SESSION_OPEN');
    await env.call('POST', `/cash-sessions/${sessionId}/close`, { token: env.tokens.cashier2, deviceId: env.device2.id, body: { countedHtg: 100_000 } });
  });

  it('what they did before, on a register that was offline, still comes in; not what comes after', async () => {
    const u = await newUser('oflay@test.ht');
    const p = await createProduct(env, {}, 10);
    const sessionId = uuid();
    const before = new Date(Date.now() - 60_000).toISOString();
    const sale = buildSale({ sessionId, lines: [{ product: p, qty: 1 }], createdAt: before });
    expect((await del(`/users/${u.id}`, env.tokens.admin)).status).toBe(200);
    const op = (type: string, data: object) => ({ opId: uuid(), type, actorId: u.id, data });
    const res = await env.call('POST', '/sync/push', {
      token: await deviceToken(),
      body: {
        ops: [
          op('cash_session.open', { id: sessionId, openingHtg: 0, openedAt: new Date(Date.now() - 120_000).toISOString() }),
          op('sale.create', sale),
          op('sale.create', buildSale({ sessionId, lines: [{ product: p, qty: 1 }], createdAt: new Date(Date.now() + 60_000).toISOString() })),
          op('cash_session.close', { sessionId, countedHtg: 11_000, closedAt: new Date(Date.now() - 30_000).toISOString() }),
        ],
      },
    });
    expect(res.body.results.map((r: { status: string; error?: { code: string } }) => r.error?.code ?? r.status)).toEqual(['done', 'done', 'ACTOR_INVALID', 'done']);
    const cashiers = (await env.call('GET', '/reports/sales-by-cashier', { token: env.tokens.manager, query: { from: before.slice(0, 10), to: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) } })).body;
    expect(JSON.stringify(cashiers)).toContain('oflay');
  });
});

describe('devices', () => {
  it('stops syncing at once and frees its prefix', async () => {
    const { device, secret } = await post('/devices', { name: 'Kès pou efase', prefix: 'K9' }, env.tokens.admin);
    const token = await deviceToken({ id: device.id, secret, prefix: 'K9' });
    expect((await del(`/devices/${device.id}`, env.tokens.admin)).status).toBe(200);
    expect(await has('/devices', device.id, env.tokens.admin)).toBe(false);
    expect((await env.call('GET', '/sync/pull', { token, query: { since: 0 } })).status).toBe(401);
    expect((await env.call('POST', '/auth/device-token', { body: { deviceId: device.id, secret } })).status).toBe(401);
    expect((await env.call('PATCH', `/devices/${device.id}`, { token: env.tokens.admin, body: { active: true } })).status).toBe(404);
    expect((await auditActions(env, 'device.delete')).find((a) => a.entityId === device.id)?.detail).toEqual({ name: 'Kès pou efase', prefix: 'K9' });
    await post('/devices', { name: 'Nouvo kès', prefix: 'K9' }, env.tokens.admin);
  });
});
