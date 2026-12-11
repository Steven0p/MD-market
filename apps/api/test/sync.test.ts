import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { categories } from '../src/db/schema.ts';
import { buildSale, createProduct, type ProductFixture, setup, stockOf, type TestEnv, uuid } from './helpers.ts';

let env: TestEnv;
let deviceToken: string;
let product: ProductFixture;

beforeAll(async () => {
  env = await setup();
  product = await createProduct(env, { name: 'Sik 1 liv', salePrice: 9_000 }, 30);
  deviceToken = (
    await env.call('POST', '/auth/device-token', { body: { deviceId: env.device.id, secret: env.device.secret } })
  ).body.accessToken;
});
afterAll(() => env.close());

const push = (ops: unknown[], token = deviceToken) => env.call('POST', '/sync/push', { token, body: { ops } });
const op = (type: string, data: unknown, actorId = env.users.cashier) => ({ opId: uuid(), type, actorId, data });

describe('push', () => {
  it('requires a device token', async () => {
    const res = await push([op('cash_session.open', { id: uuid(), openingHtg: 0 })], env.tokens.cashier);
    expect(res.status).toBe(401);
  });

  it('applies an offline day in order: open, sales, close', async () => {
    const sessionId = uuid();
    const s1 = buildSale({ sessionId, lines: [{ product, qty: 2 }] });
    const s2 = buildSale({ sessionId, lines: [{ product, qty: 1 }], tenderExtra: 1_000 });
    const ops = [
      op('cash_session.open', { id: sessionId, openingHtg: 10_000 }),
      op('sale.create', s1),
      op('sale.create', s2),
      op('cash_session.close', { sessionId, countedHtg: 10_000 + 27_000 }),
    ];
    const res = await push(ops);
    expect(res.status).toBe(200);
    expect(res.body.results.map((r: any) => r.status)).toEqual(['done', 'done', 'done', 'done']);
    expect(res.body.results[3].result.diffHtg).toBe(0);
    expect(await stockOf(env, product.id)).toBe(27);

    // Replaying the same batch changes nothing (opId memory + idempotent entities).
    const replay = await push(ops);
    expect(replay.body.results.map((r: any) => r.status)).toEqual(['done', 'done', 'done', 'done']);
    expect(await stockOf(env, product.id)).toBe(27);
  });

  it('reports a missing dependency as failed (retry) and bad data as conflict', async () => {
    const missingSession = buildSale({ sessionId: uuid(), lines: [{ product, qty: 1 }] });
    const badTotals = buildSale({ sessionId: uuid(), lines: [{ product, qty: 1 }] });
    badTotals.totals.total = 1;
    const res = await push([op('sale.create', missingSession), op('sale.create', badTotals), op('sale.create', { nope: true })]);
    expect(res.body.results.map((r: any) => r.status)).toEqual(['failed', 'conflict', 'conflict']);
    expect(res.body.results[0].error.code).toBe('SESSION_NOT_FOUND');
    expect(res.body.results[1].error.code).toBe('TOTALS_MISMATCH');
    expect(res.body.results[2].error.code).toBe('VALIDATION_ERROR');

    // A failed op can be retried once its dependency arrives.
    const retry = await push([
      op('cash_session.open', { id: missingSession.sessionId, openingHtg: 0 }),
      op('sale.create', missingSession),
    ]);
    expect(retry.body.results.map((r: any) => r.status)).toEqual(['done', 'done']);
    await push([op('cash_session.close', { sessionId: missingSession.sessionId, countedHtg: 9_000 })]);
  });

  it('checks the actor’s permissions, not the device’s', async () => {
    const sessionId = uuid();
    const sale = buildSale({ sessionId, lines: [{ product, qty: 1 }] });
    const res = await push([
      op('cash_session.open', { id: sessionId, openingHtg: 0 }),
      op('sale.create', sale),
      op('sale.void', { saleId: sale.id, reason: 'Kesye eseye anile' }), // cashier: not allowed
      op('sale.void', { saleId: sale.id, reason: 'Manadjè anile' }, env.users.manager),
      op('cash_session.close', { sessionId, countedHtg: 0 }),
    ]);
    expect(res.body.results.map((r: any) => r.status)).toEqual(['done', 'done', 'conflict', 'done', 'done']);
    expect(res.body.results[2].error.code).toBe('FORBIDDEN');
  });

  it('accepts a sale created offline before a close that synced earlier', async () => {
    const sessionId = uuid();
    const openedAt = new Date(Date.now() - 3_600_000).toISOString();
    const sale = buildSale({ sessionId, lines: [{ product, qty: 1 }], createdAt: new Date(Date.now() - 1_800_000).toISOString() });
    const res = await push([
      op('cash_session.open', { id: sessionId, openingHtg: 0, openedAt }),
      op('cash_session.close', { sessionId, countedHtg: 0, closedAt: new Date(Date.now() - 600_000).toISOString() }),
      op('sale.create', sale),
    ]);
    expect(res.body.results.map((r: any) => r.status)).toEqual(['done', 'done', 'done']);
  });
});

describe('pull', () => {
  const pull = (since: number, limit = 1000) =>
    env.call('GET', '/sync/pull', { token: deviceToken, query: { since, limit } });

  it('returns everything from 0, without password hashes', async () => {
    const res = await pull(0);
    expect(res.status).toBe(200);
    expect(res.body.hasMore).toBe(false);
    expect(res.body.changes.products.length).toBeGreaterThan(0);
    expect(res.body.changes.users.length).toBe(5);
    expect(res.body.changes.users[0].passwordHash).toBeUndefined();
    expect(res.body.changes.users.find((u: any) => u.role === 'manager').pinHash).toMatch(/^\$argon2/);
    expect(res.body.changes.devices.map((d: any) => d.prefix).sort()).toEqual(['K1', 'K2']);
    expect(res.body.stock.find((s: any) => s.productId === product.id).qty).toBe(await stockOf(env, product.id));
  });

  it('returns only what changed since the cursor', async () => {
    const first = await pull(0);
    const empty = await pull(first.body.cursor);
    expect(empty.body.changes.products).toHaveLength(0);
    expect(empty.body.stock).toHaveLength(0);
    expect(empty.body.cursor).toBe(first.body.cursor);

    await env.call('PATCH', `/products/${product.id}`, { token: env.tokens.manager, body: { salePrice: 9_500 } });
    await env.call('POST', '/stock/moves', {
      token: env.tokens.manager,
      body: { id: uuid(), productId: product.id, type: 'in', qty: 5 },
    });
    const next = await pull(first.body.cursor);
    expect(next.body.changes.products.map((p: any) => p.id)).toEqual([product.id]);
    expect(next.body.changes.products[0].salePrice).toBe(9_500);
    expect(next.body.stock).toEqual([{ productId: product.id, qty: await stockOf(env, product.id) }]);
    expect(next.body.cursor).toBeGreaterThan(first.body.cursor);
  });

  it('pages with hasMore and a cursor that never skips rows', async () => {
    for (let i = 0; i < 5; i++) await createProduct(env, { name: `Paj ${i}` });
    const seen = new Set<string>();
    let since = 0;
    for (let guard = 0; guard < 50; guard++) {
      const res = await pull(since, 2);
      for (const p of res.body.changes.products) seen.add(p.id);
      since = res.body.cursor;
      if (!res.body.hasMore) break;
    }
    const all = await env.call('GET', '/products', { token: env.tokens.manager, query: { pageSize: 500 } });
    expect(seen.size).toBe(all.body.total);
  });

  // Needs two connections: PGlite has one.
  it.skipIf(!process.env.TEST_DATABASE_URL)('keeps its cursor below a row that is not committed yet', async () => {
    const start = (await pull(0)).body.cursor as number;
    const slowId = uuid();
    let during: any;
    await env.db.transaction(async (tx) => {
      await tx.insert(categories).values({ id: slowId, name: `Dousman ${slowId}` });
      // Written after the slow row, committed before it.
      const fast = await createProduct(env, { name: 'Rapid' });
      during = (await pull(start)).body;
      expect(during.changes.products.map((p: any) => p.id)).toContain(fast.id);
      expect(during.changes.categories.map((c: any) => c.id)).not.toContain(slowId);
      // Cut short with nowhere to go: the register is told to ask again, not that it has everything.
      expect(during.incomplete).toBe(false);
      expect((await pull(start, 1)).body).toMatchObject({ cursor: start, hasMore: false, incomplete: true });
    });
    const after = await pull(during.cursor);
    expect(after.body.changes.categories.map((c: any) => c.id)).toContain(slowId);
    expect((await pull(after.body.cursor)).body.changes).toMatchObject({ products: [], categories: [] });
  });
});

describe('sale lookup for refunds', () => {
  it('needs a device token, hides costs, counts what was refunded, and tells the day sequence', async () => {
    const sessionId = uuid();
    const sale = buildSale({ sessionId, lines: [{ product, qty: 2 }] });
    const res = await push([op('cash_session.open', { id: sessionId, openingHtg: 0 }), op('sale.create', sale)]);
    expect(res.body.results.map((r: any) => r.status)).toEqual(['done', 'done']);
    const itemId = sale.items[0]!.id;
    const refund = await env.call('POST', `/sales/${sale.id}/refund`, {
      token: env.tokens.manager,
      deviceId: env.device.id,
      body: { id: uuid(), reason: 'Kase', method: 'card', items: [{ saleItemId: itemId, qty: 1 }] },
    });
    expect(refund.status).toBe(201);

    const asUser = await env.call('GET', '/sync/sales/lookup', { token: env.tokens.manager, query: { number: sale.number } });
    expect(asUser.status).toBe(401);
    const found = await env.call('GET', '/sync/sales/lookup', { token: deviceToken, query: { number: sale.number.toLowerCase() } });
    expect(found.status).toBe(200);
    expect(found.body).toMatchObject({ id: sale.id, status: 'completed', items: [{ id: itemId, qty: 2, refundedQty: 1 }] });
    expect(JSON.stringify(found.body)).not.toMatch(/unitCost|costPrice/);
    const missing = await env.call('GET', '/sync/sales/lookup', { token: deviceToken, query: { number: 'K1-20200101-0001' } });
    expect(missing.status).toBe(404);

    const pulled = await env.call('GET', '/sync/pull', { token: deviceToken, query: { since: 0 } });
    const [, day, seq] = sale.number.split('-');
    expect(pulled.body.saleSeq).toEqual({ date: day, seq: Number(seq) });
  });
});

