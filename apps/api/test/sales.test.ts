import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  auditActions,
  buildSale,
  createProduct,
  openSession,
  type ProductFixture,
  setup,
  stockOf,
  type TestEnv,
  uuid,
} from './helpers.ts';

let env: TestEnv;
let rice: ProductFixture; // 110.00 HTG, TCA 10% included
let oil: ProductFixture; // 250.00 HTG
let sessionId: string;

beforeAll(async () => {
  env = await setup();
  rice = await createProduct(env, { name: 'Diri 1 liv', salePrice: 11_000, costPrice: 8_000 }, 50);
  oil = await createProduct(env, { name: 'Lwil 1L', salePrice: 25_000, costPrice: 18_000 }, 20);
  sessionId = await openSession(env, env.tokens.cashier, env.device.id, 200_000, 1_000);
});
afterAll(() => env.close());

const post = (body: unknown, token = env.tokens.cashier, deviceId = env.device.id) =>
  env.call('POST', '/sales', { token, deviceId, body });

describe('creating a sale', () => {
  it('records the sale, lines, payments, and lowers the stock', async () => {
    const body = buildSale({ sessionId, lines: [{ product: rice, qty: 2 }, { product: oil, qty: 1 }], tenderExtra: 3_000 });
    const res = await post(body);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ number: body.number, status: 'completed', subtotal: 47_000, total: 47_000, changeDue: 3_000 });
    expect(res.body.tax).toBe(body.totals.tax);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items[0].unitCost).toBeGreaterThan(0);
    expect(res.body.payments).toHaveLength(1);
    expect(await stockOf(env, rice.id)).toBe(48);
    expect(await stockOf(env, oil.id)).toBe(19);
  });

  it('is idempotent on the sale id', async () => {
    const body = buildSale({ sessionId, lines: [{ product: rice, qty: 1 }] });
    expect((await post(body)).status).toBe(201);
    const again = await post(body);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(body.id);
    expect(await stockOf(env, rice.id)).toBe(47);
  });

  it('refuses a number already used by another sale', async () => {
    const first = buildSale({ sessionId, lines: [{ product: rice, qty: 1 }] });
    await post(first);
    const second = { ...buildSale({ sessionId, lines: [{ product: rice, qty: 1 }] }), number: first.number };
    const res = await post(second);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SALE_NUMBER_TAKEN');
  });

  it('refuses totals that do not match the server maths', async () => {
    const body = buildSale({ sessionId, lines: [{ product: rice, qty: 1 }] });
    body.totals.total += 1;
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('TOTALS_MISMATCH');
    expect(res.body.error.details.expected.total).toBe(body.totals.total - 1);
  });

  it('refuses payments that do not cover the total', async () => {
    const body = buildSale({ sessionId, lines: [{ product: rice, qty: 1 }], payments: [{ method: 'cash', amount: 5_000 }] });
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PAYMENT_INVALID');
  });

  it('accepts mixed USD cash and card', async () => {
    // 4 oils = 1000.00 HTG: 5 USD at 132 (660.00) + 340.00 by card.
    const body = buildSale({
      sessionId,
      lines: [{ product: oil, qty: 4 }],
      payments: [
        { method: 'cash', currency: 'USD', amount: 500, rate: 132 },
        { method: 'card', amount: 34_000 },
      ],
    });
    const res = await post(body);
    expect(res.status).toBe(201);
    expect(res.body.payments.map((p: any) => p.currency).sort()).toEqual(['HTG', 'USD']);
  });

  it('requires a customer for credit', async () => {
    const body = buildSale({ sessionId, lines: [{ product: rice, qty: 1 }], payments: [{ method: 'credit', amount: 11_000 }] });
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CUSTOMER_REQUIRED');
  });

  it('requires X-Device-Id and a session of that device', async () => {
    const body = buildSale({ sessionId, lines: [{ product: rice, qty: 1 }] });
    const noDevice = await env.call('POST', '/sales', { token: env.tokens.cashier, body });
    expect(noDevice.status).toBe(400);
    const otherDevice = await post(body, env.tokens.cashier, env.device2.id);
    expect(otherDevice.status).toBe(409);
    expect(otherDevice.body.error.code).toBe('SESSION_DEVICE_MISMATCH');
  });

  it('records a price that differs from the catalogue in the journal', async () => {
    const body = buildSale({ sessionId, lines: [{ product: rice, qty: 1, unitPrice: 10_000 }] });
    expect((await post(body)).status).toBe(201);
    const entries = await auditActions(env, 'sale.price_mismatch');
    expect(entries.some((e) => e.entityId === body.id)).toBe(true);
  });
});

describe('discounts', () => {
  it('lets a cashier give up to the configured limit (5%)', async () => {
    const body = buildSale({ sessionId, lines: [{ product: oil, qty: 2, discount: 2_500 }] }); // 5% of 500.00
    expect((await post(body)).status).toBe(201);
  });

  it('refuses a bigger cashier discount without a manager approval', async () => {
    const body = buildSale({ sessionId, lines: [{ product: oil, qty: 2 }], cartDiscount: 10_000 }); // 20%
    const res = await post(body);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('DISCOUNT_NOT_ALLOWED');

    const withCashierApproval = buildSale({
      sessionId,
      lines: [{ product: oil, qty: 2 }],
      cartDiscount: 10_000,
      discountApprovedBy: env.users.cashier2,
    });
    expect((await post(withCashierApproval)).status).toBe(403);

    const approved = buildSale({
      sessionId,
      lines: [{ product: oil, qty: 2 }],
      cartDiscount: 10_000,
      discountApprovedBy: env.users.manager,
    });
    const ok = await post(approved);
    expect(ok.status).toBe(201);
    expect(ok.body.discountApprovedBy).toBe(env.users.manager);
    expect((await auditActions(env, 'sale.discount')).some((e) => e.entityId === approved.id)).toBe(true);
  });
});

describe('stock alerts', () => {
  it('accepts a sale that makes the stock negative and raises an alert', async () => {
    const rare = await createProduct(env, { name: 'Pwodwi ra' }, 1);
    const body = buildSale({ sessionId, lines: [{ product: rare, qty: 3 }] });
    expect((await post(body)).status).toBe(201);
    expect(await stockOf(env, rare.id)).toBe(-2);
    const alerts = await auditActions(env, 'stock.negative');
    expect(alerts.some((a) => a.entityId === body.id)).toBe(true);
  });
});

describe('void and refund', () => {
  it('only managers can void; voiding restores the stock and is idempotent', async () => {
    const before = await stockOf(env, oil.id);
    const body = buildSale({ sessionId, lines: [{ product: oil, qty: 2 }] });
    await post(body);
    expect(await stockOf(env, oil.id)).toBe(before - 2);

    const denied = await env.call('POST', `/sales/${body.id}/void`, { token: env.tokens.cashier, body: { reason: 'Erè kesye' } });
    expect(denied.status).toBe(403);

    const res = await env.call('POST', `/sales/${body.id}/void`, { token: env.tokens.manager, body: { reason: 'Erè kesye' } });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('voided');
    expect(await stockOf(env, oil.id)).toBe(before);

    const again = await env.call('POST', `/sales/${body.id}/void`, { token: env.tokens.manager, body: { reason: 'Erè kesye' } });
    expect(again.status).toBe(200);
    expect(await stockOf(env, oil.id)).toBe(before);
  });

  it('refunds part of a sale, pro rata, and refuses to refund more than sold', async () => {
    const before = await stockOf(env, rice.id);
    const body = buildSale({ sessionId, lines: [{ product: rice, qty: 3 }], cartDiscount: 1_000 }); // total 320.00
    const sale = (await post(body, env.tokens.manager)).body;
    const itemId = sale.items[0].id;

    const r1 = await env.call('POST', `/sales/${sale.id}/refund`, {
      token: env.tokens.manager,
      deviceId: env.device.id,
      body: { id: uuid(), reason: 'Sak la chire', method: 'cash', items: [{ saleItemId: itemId, qty: 1 }] },
    });
    expect(r1.status).toBe(201);
    expect(r1.body.refunds[0].amount).toBe(10_667);
    expect(await stockOf(env, rice.id)).toBe(before - 2);

    const r2 = await env.call('POST', `/sales/${sale.id}/refund`, {
      token: env.tokens.manager,
      deviceId: env.device.id,
      body: { id: uuid(), reason: 'Sak la chire', method: 'cash', items: [{ saleItemId: itemId, qty: 2 }] },
    });
    expect(r2.status).toBe(201);
    const refunded = r2.body.refunds.reduce((a: number, r: any) => a + r.amount, 0);
    expect(refunded).toBe(sale.total); // partial refunds add up exactly

    const tooMany = await env.call('POST', `/sales/${sale.id}/refund`, {
      token: env.tokens.manager,
      deviceId: env.device.id,
      body: { id: uuid(), reason: 'Ankò', method: 'cash', items: [{ saleItemId: itemId, qty: 1 }] },
    });
    expect(tooMany.status).toBe(409);
    expect(tooMany.body.error.code).toBe('REFUND_QTY_EXCEEDED');

    const voidAfter = await env.call('POST', `/sales/${sale.id}/void`, { token: env.tokens.manager, body: { reason: 'Test' } });
    expect(voidAfter.status).toBe(409);
    expect(voidAfter.body.error.code).toBe('SALE_HAS_REFUNDS');
  });
});

describe('reading sales', () => {
  it('cashiers only see their own sales', async () => {
    const mine = await env.call('GET', '/sales', { token: env.tokens.cashier });
    expect(mine.status).toBe(200);
    expect(mine.body.items.every((s: any) => s.userId === env.users.cashier)).toBe(true);

    const managerSale = (await env.call('GET', '/sales', { token: env.tokens.manager, query: { userId: env.users.manager } }))
      .body.items[0];
    const peek = await env.call('GET', `/sales/${managerSale.id}`, { token: env.tokens.cashier });
    expect(peek.status).toBe(403);
    expect((await env.call('GET', `/sales/${managerSale.id}`, { token: env.tokens.owner })).status).toBe(200);
  });
});

describe('cash session', () => {
  it('allows only one open session per device', async () => {
    const res = await env.call('POST', '/cash-sessions/open', {
      token: env.tokens.cashier2,
      deviceId: env.device.id,
      body: { id: uuid(), openingHtg: 0 },
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SESSION_ALREADY_OPEN');
  });

  it('computes the expected cash per currency and the difference at close', async () => {
    const s2 = await openSession(env, env.tokens.cashier2, env.device2.id, 50_000, 2_000);
    const call = (body: unknown) => env.call('POST', '/sales', { token: env.tokens.cashier2, deviceId: env.device2.id, body });

    // 1) 2 rice = 220.00, paid 250.00 HTG cash -> change 30.00
    await call(buildSale({ sessionId: s2, prefix: 'K2', lines: [{ product: rice, qty: 2 }], tenderExtra: 3_000 }));
    // 2) 1 oil = 250.00, paid 2 USD (264.00) -> change 14.00 HTG
    await call(
      buildSale({
        sessionId: s2,
        prefix: 'K2',
        lines: [{ product: oil, qty: 1 }],
        payments: [{ method: 'cash', currency: 'USD', amount: 200, rate: 132 }],
      }),
    );
    // 3) 1 oil by card: no cash
    await call(buildSale({ sessionId: s2, prefix: 'K2', lines: [{ product: oil, qty: 1 }], payments: [{ method: 'card', amount: 25_000 }] }));
    // 4) a cash sale that gets voided: excluded
    const voided = buildSale({ sessionId: s2, prefix: 'K2', lines: [{ product: rice, qty: 1 }] });
    await call(voided);
    await env.call('POST', `/sales/${voided.id}/void`, { token: env.tokens.manager, body: { reason: 'Test' } });
    // 5) a cash refund of 1 rice from sale 1 at this register: -110.00
    const sales = await env.call('GET', '/sales', { token: env.tokens.manager, query: { sessionId: s2, status: 'completed' } });
    const riceSale = (await env.call('GET', `/sales/${sales.body.items.at(-1).id}`, { token: env.tokens.manager })).body;
    await env.call('POST', `/sales/${riceSale.id}/refund`, {
      token: env.tokens.manager,
      deviceId: env.device2.id,
      body: { id: uuid(), reason: 'Retou', method: 'cash', items: [{ saleItemId: riceSale.items[0].id, qty: 1 }] },
    });

    // Expected HTG = 500 + 250 (sale 1) - 30 (change) - 14 (change sale 2) - 110 (refund) = 596.00
    // Expected USD = 20.00 + 2.00 = 22.00
    const current = await env.call('GET', '/cash-sessions/current', { token: env.tokens.cashier2, deviceId: env.device2.id });
    expect(current.body.summary).toMatchObject({ expectedHtg: 59_600, expectedUsd: 2_200, voidedCount: 1 });

    const close = await env.call('POST', `/cash-sessions/${s2}/close`, {
      token: env.tokens.cashier2,
      body: { countedHtg: 59_000, countedUsd: 2_200 },
    });
    expect(close.status).toBe(200);
    expect(close.body).toMatchObject({ expectedHtg: 59_600, countedHtg: 59_000, diffHtg: -600, diffUsd: 0 });

    // A sale after the close is refused.
    const late = await call(buildSale({ sessionId: s2, prefix: 'K2', lines: [{ product: rice, qty: 1 }] }));
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('SESSION_CLOSED');
  });

  it('a cashier cannot close another cashier’s session', async () => {
    const res = await env.call('POST', `/cash-sessions/${sessionId}/close`, {
      token: env.tokens.cashier2,
      body: { countedHtg: 0 },
    });
    expect(res.status).toBe(403);
  });
});

describe('customers and credit', () => {
  it('tracks the credit balance through sales, refunds and payments', async () => {
    const c = await env.call('POST', '/customers', { token: env.tokens.cashier, body: { name: 'Madan Jan', phone: '3700-0000' } });
    expect(c.status).toBe(201);
    const deniedLimit = await env.call('PATCH', `/customers/${c.body.id}`, { token: env.tokens.cashier, body: { creditLimit: 100_000 } });
    expect(deniedLimit.status).toBe(403);
    await env.call('PATCH', `/customers/${c.body.id}`, { token: env.tokens.manager, body: { creditLimit: 100_000 } });

    const body = buildSale({
      sessionId,
      lines: [{ product: oil, qty: 2 }],
      customerId: c.body.id,
      payments: [{ method: 'credit', amount: 50_000 }],
    });
    expect((await post(body)).status).toBe(201);
    let customer = await env.call('GET', `/customers/${c.body.id}`, { token: env.tokens.cashier });
    expect(customer.body.balance).toBe(50_000);

    const pay = await env.call('POST', `/customers/${c.body.id}/payments`, {
      token: env.tokens.cashier,
      deviceId: env.device.id,
      body: { id: uuid(), amount: 20_000, method: 'cash' },
    });
    expect(pay.status).toBe(201);
    customer = await env.call('GET', `/customers/${c.body.id}`, { token: env.tokens.cashier });
    expect(customer.body.balance).toBe(30_000);

    // Over the limit: accepted, but logged.
    const big = buildSale({
      sessionId,
      lines: [{ product: oil, qty: 4 }],
      customerId: c.body.id,
      payments: [{ method: 'credit', amount: 100_000 }],
    });
    expect((await post(big)).status).toBe(201);
    expect((await auditActions(env, 'customer.credit_limit_exceeded')).length).toBeGreaterThan(0);
  });
});
