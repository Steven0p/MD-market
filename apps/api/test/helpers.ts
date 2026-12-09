import { randomUUID } from 'node:crypto';
import { computeSale, formatSaleNumber, type Role } from '@mdmarket/shared';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { createDatabase, type Database, type DB } from '../src/db/client.ts';
import { createAdmin } from '../src/db/create-admin.ts';

export const uuid = () => randomUUID();

export interface Res<T = any> {
  status: number;
  body: T;
}

export interface CallOptions {
  token?: string;
  body?: unknown;
  deviceId?: string;
  query?: Record<string, string | number | boolean | undefined>;
}

export interface TestEnv {
  app: FastifyInstance;
  db: DB;
  call: <T = any>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, opts?: CallOptions) => Promise<Res<T>>;
  tokens: Record<'admin' | 'owner' | 'manager' | 'cashier' | 'cashier2', string>;
  users: Record<'admin' | 'owner' | 'manager' | 'cashier' | 'cashier2', string>;
  device: { id: string; secret: string; prefix: string };
  device2: { id: string; secret: string; prefix: string };
  login: (email: string, password: string) => Promise<Res>;
  close: () => Promise<void>;
}

export const PASSWORD = 'test-password-123';

/**
 * An empty database for one test file: PGlite in memory by default, or a throw-away database on a
 * real PostgreSQL server when TEST_DATABASE_URL is set (a role allowed to CREATE DATABASE), so the
 * production driver (node-postgres) runs the same suite: `TEST_DATABASE_URL=postgres://… npm test`.
 */
async function testDatabase(): Promise<Database> {
  const server = process.env.TEST_DATABASE_URL;
  if (!server) return createDatabase({ pgliteDir: 'memory://' });
  const { default: pg } = await import('pg');
  const name = `mdmarket_test_${process.pid}_${randomUUID().slice(0, 8)}`;
  const admin = async (sql: string) => {
    const client = new pg.Client({ connectionString: server });
    await client.connect();
    try {
      await client.query(sql);
    } finally {
      await client.end();
    }
  };
  await admin(`create database "${name}"`);
  const url = new URL(server);
  url.pathname = `/${name}`;
  const database = await createDatabase({ url: url.toString() });
  return {
    ...database,
    close: async () => {
      await database.close();
      await admin(`drop database if exists "${name}" with (force)`);
    },
  };
}

export async function setup(env: Record<string, string> = {}): Promise<TestEnv> {
  const config = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    JWT_SECRET: 'test-secret-'.padEnd(48, 'x'),
    RATE_LIMIT_MAX: '100000',
    LOGIN_RATE_LIMIT_MAX: '100000',
    ...env,
  });
  const database = await testDatabase();
  await database.migrate();
  const app = await buildApp({ config, database });
  await app.ready();

  const call: TestEnv['call'] = async (method, url, opts = {}) => {
    const headers: Record<string, string> = {};
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.deviceId) headers['x-device-id'] = opts.deviceId;
    const query = opts.query
      ? Object.fromEntries(Object.entries(opts.query).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))
      : undefined;
    const res = await app.inject({
      method,
      url: url.startsWith('/') && !url.startsWith('/api') && url !== '/health' ? `/api/v1${url}` : url,
      headers,
      query,
      ...(opts.body !== undefined ? { payload: opts.body as object } : {}),
    });
    return { status: res.statusCode, body: res.body ? safeJson(res.body) : undefined };
  };

  const login = (email: string, password: string) => call('POST', '/auth/login', { body: { email, password } });

  await createAdmin(database.db, { name: 'Admin', email: 'admin@test.ht', password: PASSWORD });
  const adminLogin = await login('admin@test.ht', PASSWORD);
  const tokens = { admin: adminLogin.body.accessToken } as TestEnv['tokens'];
  const users = { admin: adminLogin.body.user.id } as TestEnv['users'];

  const roles: [keyof TestEnv['tokens'], Role][] = [
    ['owner', 'owner'],
    ['manager', 'manager'],
    ['cashier', 'cashier'],
    ['cashier2', 'cashier'],
  ];
  for (const [key, role] of roles) {
    const email = `${key}@test.ht`;
    const created = await call('POST', '/users', {
      token: tokens.admin,
      body: { name: key, email, password: PASSWORD, role, pin: '1234' },
    });
    if (created.status !== 201) throw new Error(`user ${key}: ${JSON.stringify(created.body)}`);
    users[key] = created.body.id;
    tokens[key] = (await login(email, PASSWORD)).body.accessToken;
  }

  const makeDevice = async (name: string, prefix: string) => {
    const res = await call('POST', '/devices', { token: tokens.admin, body: { name, prefix } });
    if (res.status !== 201) throw new Error(`device: ${JSON.stringify(res.body)}`);
    return { id: res.body.device.id as string, secret: res.body.secret as string, prefix };
  };
  const device = await makeDevice('Kès 1', 'K1');
  const device2 = await makeDevice('Kès 2', 'K2');

  return {
    app,
    db: database.db,
    call,
    tokens,
    users,
    device,
    device2,
    login,
    close: async () => {
      await app.close();
      await database.close();
    },
  };
}

function safeJson(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// ---------------------------------------------------------------- fixtures
export interface ProductFixture {
  id: string;
  salePrice: number;
  costPrice: number;
  taxRate: number;
}

export async function createProduct(
  env: TestEnv,
  overrides: Partial<{ name: string; salePrice: number; costPrice: number; taxRate: number; minStock: number; barcode: string }> = {},
  initialStock = 0,
): Promise<ProductFixture> {
  const res = await env.call('POST', '/products', {
    token: env.tokens.manager,
    body: {
      name: overrides.name ?? `Pwodwi ${uuid().slice(0, 6)}`,
      salePrice: overrides.salePrice ?? 11_000,
      costPrice: overrides.costPrice ?? 7_000,
      taxRate: overrides.taxRate ?? 1000,
      minStock: overrides.minStock ?? 0,
      barcode: overrides.barcode,
    },
  });
  if (res.status !== 201) throw new Error(`product: ${JSON.stringify(res.body)}`);
  if (initialStock > 0) {
    const move = await env.call('POST', '/stock/moves', {
      token: env.tokens.manager,
      body: { id: uuid(), productId: res.body.id, type: 'in', qty: initialStock },
    });
    if (move.status !== 201) throw new Error(`stock: ${JSON.stringify(move.body)}`);
  }
  return { id: res.body.id, salePrice: res.body.salePrice, costPrice: res.body.costPrice, taxRate: res.body.taxRate };
}

export async function openSession(env: TestEnv, token: string, deviceId: string, openingHtg = 100_000, openingUsd = 0) {
  const res = await env.call('POST', '/cash-sessions/open', {
    token,
    deviceId,
    body: { id: uuid(), openingHtg, openingUsd },
  });
  if (res.status !== 201) throw new Error(`session: ${JSON.stringify(res.body)}`);
  return res.body.id as string;
}

let seq = 0;
export interface SaleLine {
  product: ProductFixture;
  qty: number;
  discount?: number;
  unitPrice?: number;
}
export interface SaleOptions {
  sessionId: string;
  prefix?: string;
  lines: SaleLine[];
  cartDiscount?: number;
  payments?: { method: 'cash' | 'card' | 'mobile' | 'credit'; currency?: 'HTG' | 'USD'; amount: number; rate?: number }[];
  /** Extra cash tendered (HTG) on top of the total; produces change. */
  tenderExtra?: number;
  customerId?: string;
  discountApprovedBy?: string;
  createdAt?: string;
  number?: string;
}

/** Builds a valid sale body using the shared maths, as the device would. */
export function buildSale(opts: SaleOptions) {
  const pricesIncludeTax = true;
  const items = opts.lines.map((l) => ({
    id: uuid(),
    productId: l.product.id,
    qty: l.qty,
    unitPrice: l.unitPrice ?? l.product.salePrice,
    discount: l.discount ?? 0,
    taxRate: l.product.taxRate,
  }));
  const totals = computeSale(items, opts.cartDiscount ?? 0, { pricesIncludeTax });
  const payments = (opts.payments ?? [{ method: 'cash', amount: totals.total + (opts.tenderExtra ?? 0) }]).map((p) => {
    const rate = p.rate ?? 1;
    return {
      id: uuid(),
      method: p.method,
      currency: p.currency ?? 'HTG',
      amount: p.amount,
      rate,
      amountBase: Math.round(p.amount * rate),
    };
  });
  const paid = payments.reduce((a, p) => a + p.amountBase, 0);
  seq += 1;
  const createdAt = opts.createdAt ?? new Date().toISOString();
  return {
    id: uuid(),
    number: opts.number ?? formatSaleNumber(opts.prefix ?? 'K1', new Date(createdAt), seq, 'America/Port-au-Prince'),
    sessionId: opts.sessionId,
    customerId: opts.customerId ?? null,
    createdAt,
    pricesIncludeTax,
    items,
    cartDiscount: opts.cartDiscount ?? 0,
    totals: { subtotal: totals.subtotal, discount: totals.discount, tax: totals.tax, total: totals.total },
    payments,
    changeDue: Math.max(0, paid - totals.total),
    discountApprovedBy: opts.discountApprovedBy ?? null,
  };
}

export async function stockOf(env: TestEnv, productId: string): Promise<number> {
  const res = await env.call('GET', `/products/${productId}`, { token: env.tokens.manager });
  return res.body.stock;
}

export async function auditActions(env: TestEnv, action: string) {
  const res = await env.call('GET', '/audit', { token: env.tokens.admin, query: { action, pageSize: 500 } });
  return res.body.items as any[];
}
