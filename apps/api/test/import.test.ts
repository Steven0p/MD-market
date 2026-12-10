import { PRODUCT_IMPORT_MAX_ROWS } from '@mdmarket/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditActions, createProduct, setup, stockOf, type TestEnv, uuid } from './helpers.ts';

/** Product import from a spreadsheet (SPEC §6.11). */

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(() => env.close());

const code = () => `20${uuid().replace(/\D/g, '').slice(0, 11)}`;
const importRows = (rows: Record<string, unknown>[], dryRun = false, token = env.tokens.manager) =>
  env.call('POST', '/products/import', { token, body: { dryRun, rows: rows.map((r, i) => ({ row: i + 2, ...r })) } });
const productCount = async () => (await env.call('GET', '/products', { token: env.tokens.manager, query: { pageSize: 1 } })).body.total as number;
const categoryNames = async () => (await env.call('GET', '/categories', { token: env.tokens.manager })).body.map((c: { name: string }) => c.name);

describe('product import', () => {
  it('a dry run plans the import and writes nothing', async () => {
    const before = await productCount();
    const tag = uuid().slice(0, 6);
    const res = await importRows(
      [
        { name: `Diri ${tag}`, barcode: code(), category: `Grenn ${tag}`, salePrice: 25_000, stock: 10 },
        { name: `Pwa ${tag}`, category: `grenn ${tag}`, salePrice: 18_000 },
      ],
      true,
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ dryRun: true, created: 2, updated: 0, failed: 0, newCategories: [`Grenn ${tag}`] });
    expect(res.body.rows.map((r: { row: number; action: string }) => [r.row, r.action])).toEqual([
      [2, 'create'],
      [3, 'create'],
    ]);
    expect(await productCount()).toBe(before);
    expect(await categoryNames()).not.toContain(`Grenn ${tag}`);
  });

  it('creates products, one category per name (any case), opening stock, audit; registers get them', async () => {
    const tag = uuid().slice(0, 6);
    const [b1, b2] = [code(), code()];
    const res = await importRows([
      { name: `Lwil ${tag}`, barcode: b1, sku: `LW-${tag}`, category: `Lwil ${tag}`, salePrice: 32_500, costPrice: 25_000, taxRate: 0, minStock: 6, quickKey: true, stock: 24 },
      { name: `Lwil mayi ${tag}`, barcode: b2, category: `LWIL ${tag}`, salePrice: 30_000 },
    ]);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ created: 2, updated: 0, unchanged: 0, failed: 0, newCategories: [`Lwil ${tag}`] });
    const [first, second] = res.body.rows;
    expect(first).toMatchObject({ action: 'create', stock: 24 });

    const p1 = (await env.call('GET', `/products/${first.productId}`, { token: env.tokens.manager })).body;
    expect(p1).toMatchObject({ name: `Lwil ${tag}`, barcode: b1, sku: `LW-${tag}`, salePrice: 32_500, costPrice: 25_000, taxRate: 0, minStock: 6, quickKey: true, stock: 24 });
    const p2 = (await env.call('GET', `/products/${second.productId}`, { token: env.tokens.manager })).body;
    expect(p2).toMatchObject({ taxRate: 1000, costPrice: 0, quickKey: false, stock: 0, categoryId: p1.categoryId }); // defaults
    expect((await categoryNames()).filter((n: string) => n.toLowerCase() === `lwil ${tag}`.toLowerCase())).toHaveLength(1);

    const imports = await auditActions(env, 'product.import');
    expect(imports.at(0)?.detail).toMatchObject({ created: 2, failed: 0 });
    expect((await auditActions(env, 'product.create')).some((a) => a.entityId === p1.id && a.detail.import)).toBe(true);
    expect((await auditActions(env, 'stock.move')).some((a) => a.entityId === p1.id && a.detail.qty === 24)).toBe(true);

    // The registers receive the new products with the next pull.
    const deviceToken = (await env.call('POST', '/auth/device-token', { body: { deviceId: env.device.id, secret: env.device.secret } })).body.accessToken;
    const pull = await env.call('GET', '/sync/pull', { token: deviceToken, query: { since: 0, limit: 5000 } });
    expect(pull.status).toBe(200);
    expect(pull.body.changes.products.some((p: { id: string }) => p.id === p1.id)).toBe(true);
    expect(pull.body.stock.find((s: { productId: string }) => s.productId === p1.id)?.qty).toBe(24);
  });

  it('updates by barcode, SKU or name; unchanged rows stay as they are; an inactive product comes back', async () => {
    const tag = uuid().slice(0, 6);
    const byBarcode = await createProduct(env, { name: `Sik ${tag}`, barcode: code(), salePrice: 10_000 }, 5);
    const barcode = (await env.call('GET', `/products/${byBarcode.id}`, { token: env.tokens.manager })).body.barcode;
    const bySku = await env.call('POST', '/products', { token: env.tokens.manager, body: { name: `Sèl ${tag}`, sku: `SL-${tag}`, salePrice: 5_000 } });
    const byName = await createProduct(env, { name: `Bannann ${tag}`, salePrice: 2_500, costPrice: 1_500, taxRate: 0 });
    await env.call('PATCH', `/products/${byName.id}`, { token: env.tokens.manager, body: { active: false } });

    const res = await importRows([
      { name: `Sik ${tag}`, barcode, salePrice: 11_000, stock: 50 },
      { name: `Sèl fen ${tag}`, sku: `SL-${tag}`, salePrice: 5_000 },
      { name: `bannann ${tag}`, salePrice: 2_500, costPrice: 1_500, taxRate: 0 },
    ]);
    expect(res.status).toBe(200);
    const [r1, r2, r3] = res.body.rows;
    expect(r1).toMatchObject({ action: 'update', productId: byBarcode.id, changes: ['salePrice'], before: { salePrice: 10_000 } });
    expect(r1.note).toMatch(/envantè/);
    expect(await stockOf(env, byBarcode.id)).toBe(5); // stock is not touched for an existing product
    expect(r2).toMatchObject({ action: 'update', productId: bySku.body.id, changes: ['name'] });
    expect(r3).toMatchObject({ action: 'update', productId: byName.id, changes: ['name', 'active'], before: { name: `Bannann ${tag}`, active: false } });
    expect((await env.call('GET', `/products/${byName.id}`, { token: env.tokens.manager })).body).toMatchObject({ active: true });
    expect((await auditActions(env, 'product.price_change')).some((a) => a.entityId === byBarcode.id && a.detail.import)).toBe(true);

    const again = await importRows([{ name: `Sik ${tag}`, barcode, salePrice: 11_000 }]);
    expect(again.body).toMatchObject({ created: 0, updated: 0, unchanged: 1 });
  });

  it('reports rows it cannot import and still imports the others', async () => {
    const tag = uuid().slice(0, 6);
    const a = await env.call('POST', '/products', { token: env.tokens.manager, body: { name: `A ${tag}`, barcode: code(), sku: `A-${tag}`, salePrice: 100 } });
    const b = await env.call('POST', '/products', { token: env.tokens.manager, body: { name: `B ${tag}`, barcode: code(), sku: `B-${tag}`, salePrice: 100 } });
    await env.call('POST', '/products', { token: env.tokens.manager, body: { name: `Doub ${tag}`, salePrice: 100 } });
    await env.call('POST', '/products', { token: env.tokens.manager, body: { name: `Doub ${tag}`, salePrice: 200 } });
    const dup = code();

    const res = await importRows([
      { name: 'Mismatch', barcode: a.body.barcode, sku: `B-${tag}`, salePrice: 100 },
      { name: `Doub ${tag}`, salePrice: 300 },
      { name: `Nouvo ${tag}`, barcode: dup, salePrice: 100 },
      { name: `Nouvo 2 ${tag}`, barcode: dup, salePrice: 100 },
      { name: 'Taken', sku: `A-${tag}`, barcode: b.body.barcode, salePrice: 100 },
    ]);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ created: 1, failed: 4 });
    expect(res.body.rows.map((r: { action: string; error?: { code: string } }) => r.error?.code ?? r.action)).toEqual([
      'BARCODE_SKU_MISMATCH',
      'AMBIGUOUS_NAME',
      'create',
      'DUPLICATE_IN_FILE',
      'BARCODE_SKU_MISMATCH',
    ]);
    expect(res.body.rows[3].error.message).toContain('liy 4');
  });

  it('managers only; the request is validated', async () => {
    const row = { name: 'Kafe', salePrice: 100 };
    expect((await importRows([row], true, env.tokens.cashier)).status).toBe(403);
    expect((await importRows([row], true, env.tokens.admin)).status).toBe(403);
    expect((await importRows([row], true, env.tokens.owner)).status).toBe(200);
    expect((await importRows([{ name: 'Kafe', salePrice: -1 }], true)).status).toBe(400);
    expect((await importRows([{ name: '', salePrice: 100 }], true)).status).toBe(400);
    expect((await importRows([], true)).status).toBe(400);
    const tooMany = Array.from({ length: PRODUCT_IMPORT_MAX_ROWS + 1 }, (_, i) => ({ name: `P${i}`, salePrice: 100 }));
    expect((await importRows(tooMany, true)).status).toBe(400);
  });
});
