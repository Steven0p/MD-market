import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildSale, createProduct, openSession, type ProductFixture, setup, type TestEnv, uuid } from './helpers.ts';

let env: TestEnv;
let a: ProductFixture;
let b: ProductFixture;
let today: string;

beforeAll(async () => {
  env = await setup();
  // Prices include 10% TCA: 110.00 -> 100.00 net + 10.00 tax.
  a = await createProduct(env, { name: 'A', salePrice: 11_000, costPrice: 6_000 }, 100);
  b = await createProduct(env, { name: 'B', salePrice: 22_000, costPrice: 15_000, minStock: 50 }, 10);
  today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Port-au-Prince' }).format(new Date());

  const s1 = await openSession(env, env.tokens.cashier, env.device.id);
  const s2 = await openSession(env, env.tokens.cashier2, env.device2.id);
  const sell = (token: string, deviceId: string, body: unknown) => env.call('POST', '/sales', { token, deviceId, body });

  await sell(env.tokens.cashier, env.device.id, buildSale({ sessionId: s1, lines: [{ product: a, qty: 3 }] })); // 330.00
  await sell(env.tokens.cashier, env.device.id, buildSale({ sessionId: s1, lines: [{ product: b, qty: 1 }] })); // 220.00
  await sell(env.tokens.cashier2, env.device2.id, buildSale({ sessionId: s2, prefix: 'K2', lines: [{ product: a, qty: 1 }] })); // 110.00
  const voided = buildSale({ sessionId: s2, prefix: 'K2', lines: [{ product: b, qty: 2 }] });
  await sell(env.tokens.cashier2, env.device2.id, voided);
  await env.call('POST', `/sales/${voided.id}/void`, { token: env.tokens.manager, body: { reason: 'Test' } });

  await env.call('POST', `/cash-sessions/${s1}/close`, { token: env.tokens.cashier, body: { countedHtg: 100_000 + 55_000 - 500 } });
});
afterAll(() => env.close());

const report = (path: string, token = env.tokens.manager, query: Record<string, string | number> = {}) =>
  env.call('GET', `/reports/${path}`, { token, query: { from: today, to: today, ...query } });

describe('reports', () => {
  it('sales per day add up the completed sales only', async () => {
    const res = await report('sales-daily');
    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(1);
    expect(res.body.totals).toMatchObject({ salesCount: 3, total: 66_000, tax: 6_000, averageTicket: 22_000 });
  });

  it('sales per cashier', async () => {
    const res = await report('sales-by-cashier');
    const byUser = Object.fromEntries(res.body.rows.map((r: any) => [r.userId, r]));
    expect(byUser[env.users.cashier]).toMatchObject({ salesCount: 2, total: 55_000 });
    expect(byUser[env.users.cashier2]).toMatchObject({ salesCount: 1, total: 11_000, voidedCount: 1 });
  });

  it('sales per product, best sellers first', async () => {
    const res = await report('sales-by-product');
    expect(res.body.rows[0]).toMatchObject({ productId: a.id, qty: 4, revenue: 44_000, cost: 24_000 });
    expect(res.body.rows[1]).toMatchObject({ productId: b.id, qty: 1 });
  });

  it('profit excludes tax and is owner-only', async () => {
    expect((await report('profit')).status).toBe(403);
    const res = await report('profit', env.tokens.owner);
    expect(res.status).toBe(200);
    // Net revenue 600.00 (660 - 60 tax); cost 4 x 60 + 1 x 150 = 390.00.
    expect(res.body.totals).toMatchObject({ netRevenue: 60_000, cost: 39_000, profit: 21_000, marginPct: 35 });
  });

  it('low stock and cash differences', async () => {
    const low = await env.call('GET', '/reports/low-stock', { token: env.tokens.manager });
    expect(low.body.rows.map((r: any) => r.productId)).toContain(b.id);
    const cash = await report('cash-sessions');
    expect(cash.body.rows).toHaveLength(1);
    expect(cash.body.rows[0]).toMatchObject({ expectedHtg: 155_000, diffHtg: -500 });
    expect(cash.body.totals.withDifference).toBe(1);
  });

  it('validates the date range', async () => {
    const res = await env.call('GET', '/reports/sales-daily', { token: env.tokens.manager, query: { from: '2026-12-10', to: '2026-12-01' } });
    expect(res.status).toBe(400);
  });
});

describe('role matrix (SPEC §7)', () => {
  const cases: [string, 'GET' | 'POST' | 'PATCH', string, Record<string, number>][] = [
    // [description, method, path, expected status per role]
    ['list users', 'GET', '/users', { cashier: 403, manager: 403, owner: 403, admin: 200 }],
    ['list devices', 'GET', '/devices', { cashier: 403, manager: 403, owner: 403, admin: 200 }],
    ['read audit', 'GET', '/audit', { cashier: 403, manager: 403, owner: 200, admin: 200 }],
    ['read stock', 'GET', '/stock', { cashier: 403, manager: 200, owner: 200, admin: 403 }],
    ['list sessions', 'GET', '/cash-sessions', { cashier: 403, manager: 200, owner: 200, admin: 403 }],
    ['list suppliers', 'GET', '/suppliers', { cashier: 403, manager: 200, owner: 200, admin: 403 }],
    ['read settings', 'GET', '/settings', { cashier: 200, manager: 200, owner: 200, admin: 200 }],
    ['read products', 'GET', '/products', { cashier: 200, manager: 200, owner: 200, admin: 200 }],
    ['low stock report', 'GET', '/reports/low-stock', { cashier: 403, manager: 200, owner: 200, admin: 403 }],
  ];
  for (const [what, method, path, expected] of cases) {
    it(what, async () => {
      for (const [role, status] of Object.entries(expected)) {
        const res = await env.call(method, path, { token: env.tokens[role as 'admin'] });
        expect({ role, status: res.status }).toEqual({ role, status });
      }
    });
  }

  it('only the admin changes settings; the owner can read them', async () => {
    expect((await env.call('PATCH', '/settings', { token: env.tokens.owner, body: { usdRate: 140 } })).status).toBe(403);
    const ok = await env.call('PATCH', '/settings', { token: env.tokens.admin, body: { usdRate: 140, storeName: 'MD Market Delmas' } });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ usdRate: 140, storeName: 'MD Market Delmas', defaultTaxRate: 1000 });
    const bad = await env.call('PATCH', '/settings', { token: env.tokens.admin, body: { timezone: 'Mars/Olympus' } });
    expect(bad.status).toBe(400);
  });

  it('the admin cannot sell', async () => {
    const res = await env.call('POST', '/cash-sessions/open', {
      token: env.tokens.admin,
      deviceId: env.device.id,
      body: { id: uuid(), openingHtg: 0 },
    });
    expect(res.status).toBe(403);
  });

  it('unknown routes answer in the standard error format', async () => {
    const res = await env.call('GET', '/nope', { token: env.tokens.admin });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
  });
});

describe('date filters use store days (SPEC §4)', () => {
  it('22:30 in Port-au-Prince belongs to that day, not to the next UTC day', async () => {
    const { auditLog } = await import('../src/db/schema.ts');
    // 2026-03-02 22:30 in Port-au-Prince (UTC−5) is 2026-03-03 03:30 UTC.
    await env.db.insert(auditLog).values({ action: 'test.late_evening', entity: 'test', createdAt: new Date('2026-03-03T03:30:00Z') });
    const list = (day: string) =>
      env.call('GET', '/audit', { token: env.tokens.admin, query: { action: 'test.late_evening', from: day, to: day } });
    expect((await list('2026-03-02')).body.total).toBe(1);
    expect((await list('2026-03-03')).body.total).toBe(0);
  });
});
