import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditActions, createProduct, setup, stockOf, type TestEnv, uuid } from './helpers.ts';

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(() => env.close());

const move = (body: Record<string, unknown>, token = env.tokens.manager) =>
  env.call('POST', '/stock/moves', { token, body: { id: uuid(), ...body } });

describe('products', () => {
  it('uses the default tax rate, finds by barcode and refuses duplicates', async () => {
    const res = await env.call('POST', '/products', {
      token: env.tokens.manager,
      body: { name: 'Kafe Rebo', salePrice: 30_000, barcode: '7461234567890' },
    });
    expect(res.status).toBe(201);
    expect(res.body.taxRate).toBe(1000);
    expect(res.body.stock).toBe(0);

    const found = await env.call('GET', '/products', { token: env.tokens.cashier, query: { barcode: '7461234567890' } });
    expect(found.body.items).toHaveLength(1);
    const search = await env.call('GET', '/products', { token: env.tokens.cashier, query: { q: 'rebo' } });
    expect(search.body.items[0].name).toBe('Kafe Rebo');

    const dup = await env.call('POST', '/products', {
      token: env.tokens.manager,
      body: { name: 'Lòt kafe', salePrice: 1, barcode: '7461234567890' },
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('BARCODE_TAKEN');
  });

  it('logs price changes and deactivates instead of deleting', async () => {
    const p = await createProduct(env, { salePrice: 10_000 });
    const res = await env.call('PATCH', `/products/${p.id}`, { token: env.tokens.manager, body: { salePrice: 12_000 } });
    expect(res.body.salePrice).toBe(12_000);
    const logs = await auditActions(env, 'product.price_change');
    expect(logs.find((l) => l.entityId === p.id)?.detail.salePrice).toEqual({ from: 10_000, to: 12_000 });

    const del = await env.call('DELETE', `/products/${p.id}`, { token: env.tokens.manager });
    expect(del.status).toBe(200);
    expect(del.body.active).toBe(false);
  });

  it('cashiers cannot create products or change prices', async () => {
    const p = await createProduct(env);
    expect((await env.call('POST', '/products', { token: env.tokens.cashier, body: { name: 'X', salePrice: 1 } })).status).toBe(403);
    expect((await env.call('PATCH', `/products/${p.id}`, { token: env.tokens.cashier, body: { salePrice: 1 } })).status).toBe(403);
  });
});

describe('stock moves', () => {
  it('in/out/loss/adjust change the level with the right sign', async () => {
    const p = await createProduct(env);
    expect((await move({ productId: p.id, type: 'in', qty: 10 })).status).toBe(201);
    expect((await move({ productId: p.id, type: 'out', qty: 2, reason: 'Pou biwo a' })).status).toBe(201);
    expect((await move({ productId: p.id, type: 'loss', qty: 1, reason: 'Kase' })).status).toBe(201);
    expect((await move({ productId: p.id, type: 'adjust', qty: -2, reason: 'Erè konte' })).status).toBe(201);
    expect(await stockOf(env, p.id)).toBe(5);

    const history = await env.call('GET', `/stock/${p.id}/moves`, { token: env.tokens.manager });
    expect(history.body.total).toBe(4);
  });

  it('refuses taking out more than available, and requires a reason', async () => {
    const p = await createProduct(env, {}, 2);
    const res = await move({ productId: p.id, type: 'loss', qty: 3, reason: 'Kase' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'STOCK_INSUFFICIENT', details: { available: 2 } });
    expect((await move({ productId: p.id, type: 'loss', qty: 1 })).status).toBe(400);
  });

  it('is idempotent on the move id', async () => {
    const p = await createProduct(env);
    const id = uuid();
    await env.call('POST', '/stock/moves', { token: env.tokens.manager, body: { id, productId: p.id, type: 'in', qty: 4 } });
    await env.call('POST', '/stock/moves', { token: env.tokens.manager, body: { id, productId: p.id, type: 'in', qty: 4 } });
    expect(await stockOf(env, p.id)).toBe(4);
  });

  it('lists products at or under their minimum', async () => {
    const low = await createProduct(env, { name: 'Ba anpil', minStock: 5 }, 3);
    const enough = await createProduct(env, { name: 'Ase', minStock: 5 }, 30);
    const res = await env.call('GET', '/stock', { token: env.tokens.manager, query: { belowMin: true, pageSize: 500 } });
    const ids = res.body.items.map((i: any) => i.productId);
    expect(ids).toContain(low.id);
    expect(ids).not.toContain(enough.id);
    expect(res.body.items.every((i: any) => i.stock <= i.minStock)).toBe(true);

    const report = await env.call('GET', '/reports/low-stock', { token: env.tokens.manager });
    const reported = report.body.rows.map((r: any) => r.productId);
    expect(reported).toContain(low.id);
    expect(reported).not.toContain(enough.id);
  });

  it('lists each product with the sum of its moves', async () => {
    const p = await createProduct(env, { name: 'Sòm mouvman' }, 12);
    await env.call('POST', '/stock/moves', { token: env.tokens.manager, body: { id: uuid(), productId: p.id, type: 'loss', qty: 2, reason: 'Kase' } });
    const res = await env.call('GET', '/stock', { token: env.tokens.manager, query: { q: 'Sòm mouvman' } });
    expect(res.body.items).toEqual([expect.objectContaining({ productId: p.id, stock: 10 })]);
    expect(await stockOf(env, p.id)).toBe(10);
  });
});

describe('inventory', () => {
  it('creates one adjustment per difference', async () => {
    const a = await createProduct(env, {}, 10);
    const b = await createProduct(env, {}, 5);
    const c = await createProduct(env, {}, 7);
    const res = await env.call('POST', '/stock/inventory', {
      token: env.tokens.manager,
      body: {
        id: uuid(),
        note: 'Rayon 1',
        counts: [
          { productId: a.id, counted: 8 },
          { productId: b.id, counted: 5 },
          { productId: c.id, counted: 9 },
        ],
      },
    });
    expect(res.status).toBe(201);
    const diffs = Object.fromEntries(res.body.items.map((i: any) => [i.productId, i.diff]));
    expect(diffs).toEqual({ [a.id]: -2, [b.id]: 0, [c.id]: 2 });
    expect(await stockOf(env, a.id)).toBe(8);
    expect(await stockOf(env, c.id)).toBe(9);
  });

  it('refuses duplicate products', async () => {
    const a = await createProduct(env);
    const res = await env.call('POST', '/stock/inventory', {
      token: env.tokens.manager,
      body: { id: uuid(), counts: [{ productId: a.id, counted: 1 }, { productId: a.id, counted: 2 }] },
    });
    expect(res.status).toBe(400);
  });
});

describe('purchases', () => {
  it('receiving a purchase adds stock and updates the cost', async () => {
    const supplier = await env.call('POST', '/suppliers', { token: env.tokens.manager, body: { name: 'Distribitè Nò', phone: '2222-2222' } });
    expect(supplier.status).toBe(201);
    const p1 = await createProduct(env, { costPrice: 7_000 });
    const p2 = await createProduct(env, { costPrice: 1_000 });
    const po = await env.call('POST', '/purchases', {
      token: env.tokens.manager,
      body: {
        supplierId: supplier.body.id,
        items: [
          { productId: p1.id, qty: 24, unitCost: 7_500 },
          { productId: p2.id, qty: 10, unitCost: 1_100 },
        ],
      },
    });
    expect(po.status).toBe(201);
    expect(po.body).toMatchObject({ status: 'draft', total: 24 * 7_500 + 10 * 1_100 });

    // Only 20 of p1 arrived.
    const line1 = po.body.items.find((i: any) => i.productId === p1.id);
    const rec = await env.call('POST', `/purchases/${po.body.id}/receive`, {
      token: env.tokens.manager,
      body: { items: [{ purchaseItemId: line1.id, receivedQty: 20 }] },
    });
    expect(rec.status).toBe(200);
    expect(rec.body).toMatchObject({ status: 'received', total: 20 * 7_500 + 10 * 1_100 });
    expect(await stockOf(env, p1.id)).toBe(20);
    expect(await stockOf(env, p2.id)).toBe(10);
    const product = await env.call('GET', `/products/${p1.id}`, { token: env.tokens.manager });
    expect(product.body.costPrice).toBe(7_500);

    const again = await env.call('POST', `/purchases/${po.body.id}/receive`, { token: env.tokens.manager });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('PURCHASE_NOT_DRAFT');
  });

  it('a draft can be edited and cancelled', async () => {
    const supplier = await env.call('POST', '/suppliers', { token: env.tokens.manager, body: { name: 'Sid' } });
    const p = await createProduct(env);
    const po = await env.call('POST', '/purchases', {
      token: env.tokens.manager,
      body: { supplierId: supplier.body.id, items: [{ productId: p.id, qty: 1, unitCost: 100 }] },
    });
    const upd = await env.call('PATCH', `/purchases/${po.body.id}`, {
      token: env.tokens.manager,
      body: { items: [{ productId: p.id, qty: 5, unitCost: 200 }] },
    });
    expect(upd.body.total).toBe(1_000);
    const cancel = await env.call('POST', `/purchases/${po.body.id}/cancel`, { token: env.tokens.manager });
    expect(cancel.body.status).toBe('cancelled');
    expect(await stockOf(env, p.id)).toBe(0);
  });
});

describe('expiry alert (cahier de charge F10)', () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Port-au-Prince' }).format(new Date());
  const day = (offset: number) => new Date(Date.parse(`${today}T12:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  const expiring = (query: Record<string, number> = {}, token = env.tokens.manager) =>
    env.call('GET', '/reports/expiring', { token, query });

  async function receive(supplierId: string, productId: string, qty: number, expiryDate: string | null) {
    const po = await env.call('POST', '/purchases', {
      token: env.tokens.manager,
      body: { supplierId, items: [{ productId, qty, unitCost: 2_000, expiryDate }] },
    });
    expect(po.status).toBe(201);
    const rec = await env.call('POST', `/purchases/${po.body.id}/receive`, { token: env.tokens.manager });
    expect(rec.status).toBe(200);
  }

  it('lists the lots still in stock (FIFO estimate) that expire soon or have expired', async () => {
    const supplier = await env.call('POST', '/suppliers', { token: env.tokens.manager, body: { name: 'Lèt Lakay' } });
    const p = await createProduct(env, { name: 'Yogout' });
    await receive(supplier.body.id, p.id, 10, day(-1)); // oldest, already expired
    await receive(supplier.body.id, p.id, 10, day(10));
    await receive(supplier.body.id, p.id, 5, null); // newest, no date
    expect(await stockOf(env, p.id)).toBe(25);

    const all = await expiring({ days: 30 });
    expect(all.status).toBe(200);
    const mine = () => all.body.rows.filter((r: any) => r.productId === p.id);
    expect(mine()).toMatchObject([
      { expiryDate: day(-1), daysLeft: -1, lotQty: 10, remaining: 10, stock: 25, supplierName: 'Lèt Lakay', value: 20_000 },
      { expiryDate: day(10), daysLeft: 10, lotQty: 10, remaining: 10 },
    ]);
    expect(all.body.totals.expired).toBeGreaterThanOrEqual(1);

    // 12 leave the shelf: the oldest lot is gone, 8 of the second one remain (FIFO).
    expect((await move({ productId: p.id, type: 'out', qty: 12, reason: 'Vann' })).status).toBe(201);
    const after = (await expiring({ days: 30 })).body.rows.filter((r: any) => r.productId === p.id);
    expect(after).toMatchObject([{ expiryDate: day(10), remaining: 8, stock: 13 }]);

    // Outside the horizon: nothing for this product.
    const near = (await expiring({ days: 5 })).body.rows.filter((r: any) => r.productId === p.id);
    expect(near).toEqual([]);
  });

  it('uses the store setting by default and is not for cashiers', async () => {
    const supplier = await env.call('POST', '/suppliers', { token: env.tokens.manager, body: { name: 'Pen Bon' } });
    const p = await createProduct(env, { name: 'Pen' });
    await receive(supplier.body.id, p.id, 4, day(3));

    const byDefault = await expiring();
    expect(byDefault.body.days).toBe(30);
    expect(byDefault.body.rows.some((r: any) => r.productId === p.id)).toBe(true);

    expect((await env.call('PATCH', '/settings', { token: env.tokens.admin, body: { expiryAlertDays: 2 } })).status).toBe(200);
    const narrower = await expiring({}, env.tokens.owner);
    expect(narrower.body.days).toBe(2);
    expect(narrower.body.rows.some((r: any) => r.productId === p.id)).toBe(false);
    await env.call('PATCH', '/settings', { token: env.tokens.admin, body: { expiryAlertDays: 30 } });

    expect((await expiring({}, env.tokens.cashier)).status).toBe(403);
    expect((await expiring({ days: 400 })).status).toBe(400);
  });
});

describe('expiry alert (cahier de charge F10)', () => {
  const day = (offset: number) => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Port-au-Prince' }).format(new Date());
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + offset);
    return d.toISOString().slice(0, 10);
  };
  const receive = async (supplierId: string, productId: string, qty: number, expiryDate: string | null, unitCost = 5_000) => {
    const po = await env.call('POST', '/purchases', {
      token: env.tokens.manager,
      body: { supplierId, items: [{ productId, qty, unitCost, expiryDate }] },
    });
    expect(po.status).toBe(201);
    expect((await env.call('POST', `/purchases/${po.body.id}/receive`, { token: env.tokens.manager })).status).toBe(200);
  };
  const report = (query: Record<string, string | number> = {}, token = env.tokens.manager) =>
    env.call('GET', '/reports/expiring', { token, query });
  const lotsOf = (body: any, productId: string) =>
    body.rows.filter((r: any) => r.productId === productId).map((r: any) => [r.expiryDate, r.daysLeft, r.remaining]);

  it('lists the lots still in stock (FIFO estimate) that expire soon or already expired', async () => {
    const supplier = await env.call('POST', '/suppliers', { token: env.tokens.manager, body: { name: 'Lèt Lakay' } });
    const p = await createProduct(env, { name: 'Yogout' });
    await receive(supplier.body.id, p.id, 10, day(-1)); // oldest: already expired
    await receive(supplier.body.id, p.id, 10, day(10));
    await receive(supplier.body.id, p.id, 5, null); // newest, no date
    await receive(supplier.body.id, p.id, 4, day(200)); // far away
    expect(await stockOf(env, p.id)).toBe(29);

    let res = await report({ days: 30 });
    expect(res.status).toBe(200);
    expect(res.body.days).toBe(30);
    expect(lotsOf(res.body, p.id)).toEqual([
      [day(-1), -1, 10],
      [day(10), 10, 10],
    ]);
    const expired = res.body.rows.find((r: any) => r.productId === p.id && r.daysLeft < 0);
    expect(expired).toMatchObject({ name: 'Yogout', lotQty: 10, stock: 29, unitCost: 5_000, value: 50_000, supplierName: 'Lèt Lakay' });

    // 14 go out: FIFO says they were the oldest ones. The 15 left are the newest receptions:
    // 4 (day 200) + 5 (no date) + 6 of the day-10 lot; the expired lot is gone.
    expect((await move({ productId: p.id, type: 'out', qty: 14, reason: 'Vann' })).status).toBe(201);
    res = await report({ days: 30 });
    expect(lotsOf(res.body, p.id)).toEqual([[day(10), 10, 6]]);
    expect(lotsOf((await report({ days: 5 })).body, p.id)).toEqual([]);
    expect(lotsOf((await report({ days: 365 })).body, p.id)).toEqual([
      [day(10), 10, 6],
      [day(200), 200, 4],
    ]);
  });

  it('uses the expiryAlertDays setting by default, and skips inactive products', async () => {
    const supplier = await env.call('POST', '/suppliers', { token: env.tokens.manager, body: { name: 'Famasi' } });
    const p = await createProduct(env, { name: 'Siwo' });
    const gone = await createProduct(env, { name: 'Ansyen' });
    await receive(supplier.body.id, p.id, 3, day(20));
    await receive(supplier.body.id, gone.id, 3, day(1));
    expect((await env.call('DELETE', `/products/${gone.id}`, { token: env.tokens.manager })).status).toBe(200);

    let res = await report();
    expect(res.body.days).toBe(30);
    expect(lotsOf(res.body, p.id)).toEqual([[day(20), 20, 3]]);
    expect(lotsOf(res.body, gone.id)).toEqual([]);

    expect((await env.call('PATCH', '/settings', { token: env.tokens.admin, body: { expiryAlertDays: 7 } })).status).toBe(200);
    res = await report();
    expect(res.body.days).toBe(7);
    expect(lotsOf(res.body, p.id)).toEqual([]);
    expect(res.body.totals).toMatchObject({ lots: res.body.rows.length });
    expect((await env.call('PATCH', '/settings', { token: env.tokens.admin, body: { expiryAlertDays: 30 } })).status).toBe(200);
  });

  it('is for managers and owners, with a valid number of days', async () => {
    expect((await report({}, env.tokens.cashier)).status).toBe(403);
    expect((await report({}, env.tokens.owner)).status).toBe(200);
    expect((await report({ days: 400 })).status).toBe(400);
    expect((await env.call('PATCH', '/settings', { token: env.tokens.admin, body: { expiryAlertDays: -1 } })).status).toBe(400);
  });
});
