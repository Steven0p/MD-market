// "Jounen tès" — acceptance test of the cahier de charge §12, in Firefox:
//   a cashier opens the drawer, sells ONLINE sales, loses the network, sells OFFLINE more, a sale is voided
//   with the manager's PIN while still offline, the network comes back, the drawer is closed. Then the server
//   must agree: stock = sales, today's sales report = the sales made, cash session expected = counted, nothing lost.
//   It also times each 5-item sale and the main reports.
//
// WRITES DATA (stock +200 on 5 products, sales, a device, a cash session): run it on a COPY of a test database,
// never on the store's server. Needs the seed accounts (npm run db:seed) and playwright-core with Firefox:
//   cd apps/api && PGLITE_DIR=/tmp/copy-of-demo PORT=3000 node src/server.ts     # a copy, not data/demo
//   cd apps/client && npx vite --port 5173
//   node apps/client/scripts/jounen-tes.mjs        (PLAYWRIGHT_FROM=/path/to/node_modules/ if not installed here)
// Options (environment): BASE, API, PASSWORD, PIN, ONLINE, OFFLINE, SHOTS.
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url);
const { firefox } = require('playwright-core');
const SHOTS = process.env.SHOTS ?? tmpdir();
const BASE = process.env.BASE ?? 'http://localhost:5173';
const API = process.env.API ?? `${BASE}/api/v1`;
const PASSWORD = process.env.PASSWORD ?? 'mdmarket123';
const PIN = process.env.PIN ?? '1234';
const ONLINE = Number(process.env.ONLINE ?? 10), OFFLINE = Number(process.env.OFFLINE ?? 20), OPENING = 2000_00;
const DEVICE = 'Kès jounen tès ' + (Date.now() % 10000);
const log = (...a) => console.log('•', ...a);
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Port-au-Prince' }).format(new Date());
async function api(method, path, token, body) {
  const t0 = performance.now();
  const res = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} ${res.status} ${JSON.stringify(json)}`);
  api.last = performance.now() - t0;
  return json;
}
const htgText = (cents) => (cents / 100).toFixed(2);

const { accessToken: mgr } = await api('POST', '/auth/login', null, { email: 'manager@mdmarket.ht', password: PASSWORD });
const { items } = await api('GET', '/products?active=true&pageSize=100', mgr);
const picked = items.filter((p) => p.barcode).slice(0, 5);
for (const p of picked) await api('POST', '/stock/moves', mgr, { id: crypto.randomUUID(), productId: p.id, type: 'in', qty: 200, reason: 'Jounen tès' });
const before = new Map();
for (const p of picked) before.set(p.id, (await api('GET', `/products/${p.id}`, mgr)).stock);
const basket = picked.reduce((n, p) => n + p.salePrice, 0);
log(`basket: ${picked.map((p) => p.name).join(', ')} = ${htgText(basket)} HTG`);
const daily0 = await api('GET', `/reports/sales-daily?from=${today}&to=${today}`, mgr);

const browser = await firefox.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
const shot = (n) => page.screenshot({ path: `${SHOTS}/jounen-tes-${n}.png` });
const times = { online: [], offline: [] };

async function sell(kind) {
  const search = page.getByTestId('pos-search');
  const lines = page.getByTestId('cart-lines').locator('> li');
  const t0 = performance.now();
  for (let i = 0; i < picked.length; i++) {
    await search.fill(picked[i].barcode);
    await search.press('Enter');
    await lines.nth(i).filter({ hasText: picked[i].name }).waitFor({ timeout: 10000 });
  }
  await page.keyboard.press('F8');
  await page.getByRole('button', { name: 'Egzak' }).click();
  const finish = page.getByRole('button', { name: 'Fini vant lan' });
  const saved = page.getByText('Vant lan anrejistre');
  await Promise.race([saved.waitFor({ timeout: 15000 }), finish.waitFor({ timeout: 15000 }).then(() => finish.click())]);
  await saved.waitFor({ timeout: 15000 });
  times[kind].push(performance.now() - t0);
  await page.keyboard.press('Enter');
  await page.getByText('Panye a vid').waitFor({ timeout: 10000 });
}

try {
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Nouvo kès (admin)' }).click();
  await page.getByLabel('Email administratè').fill('admin@mdmarket.ht');
  await page.getByLabel('Modpas').fill(PASSWORD);
  await page.getByLabel('Non kès la (egz. Kès 1)').fill(DEVICE);
  await page.getByLabel('Prefiks nimewo vant (egz. K1)').fill('JT' + (Date.now() % 1000));
  await page.getByRole('button', { name: 'Anrejistre aparèy la' }).click();
  await page.getByRole('button', { name: /Kesye 1/ }).click({ timeout: 30000 });
  await page.keyboard.type(PIN);
  await page.getByLabel('Lajan de baz (HTG)').fill(htgText(OPENING));
  await page.getByRole('button', { name: 'Louvri kès la' }).click();
  await page.getByTestId('pos-search').waitFor({ timeout: 15000 });

  for (let i = 0; i < ONLINE; i++) await sell('online');
  log(`online: ${ONLINE} sales`);

  await context.setOffline(true);
  for (let i = 0; i < OFFLINE; i++) await sell('offline');
  const offlineBar = (await page.locator('header').innerText()).replace(/\s+/g, ' ');
  log('top bar while offline:', offlineBar.slice(0, 140));
  await shot('offline');

  // Void the last sale (still offline): reason, then the manager's PIN.
  await page.getByRole('button', { name: 'Dènye vant' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('ul > li > button').first().click();
  await dialog.getByRole('button', { name: 'Anile vant lan' }).click();
  await dialog.getByLabel('Rezon anilasyon an').fill('Tès anilasyon (jounen tès)');
  await dialog.getByRole('button', { name: 'Konfime' }).click();
  await page.getByRole('heading', { name: 'Otorizasyon manadjè' }).waitFor({ timeout: 10000 });
  await page.getByRole('dialog').last().getByRole('button', { name: /Manadjè/ }).click();
  await page.keyboard.type(PIN);
  await dialog.getByText('Anile', { exact: true }).first().waitFor({ timeout: 10000 });
  log('void: done offline');
  await page.getByRole('heading', { name: 'Otorizasyon manadjè' }).waitFor({ state: 'detached', timeout: 10000 });
  await dialog.getByRole('button', { name: 'Fèmen' }).first().click();
  await dialog.waitFor({ state: 'detached', timeout: 10000 });

  // Back online: everything must reach the server.
  const tBack = performance.now();
  await context.setOffline(false);
  await page.waitForFunction(() => !/\d+ ap tann/.test(document.querySelector('header')?.innerText ?? ''), null, { timeout: 120000 });
  log(`back online: queue empty after ${((performance.now() - tBack) / 1000).toFixed(1)} s`);

  const completed = ONLINE + OFFLINE - 1;
  const expectedCash = OPENING + completed * basket;
  await page.getByRole('button', { name: 'Fèmen kès' }).click();
  const loose = page.getByText('Monnen', { exact: true }).first().locator('xpath=following-sibling::div//input');
  await loose.fill(htgText(expectedCash));
  await page.getByRole('button', { name: 'Fèmen kès la' }).click();
  await page.getByText('Rapò fèmti kès').first().waitFor({ timeout: 15000 });
  await shot('closed');
  const report = (await page.locator('main, body').first().innerText()).replace(/\s+/g, ' ');
  log('closing report:', (report.match(/Lajan atann.{0,80}/) ?? [''])[0]);
  await page.waitForFunction(() => !/\d+ ap tann/.test(document.querySelector('header')?.innerText ?? ''), null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(3000);

  // ------------------------------------------------ what the server says
  let ok = true;
  const check = (label, actual, expected) => {
    const pass = actual === expected;
    ok &&= pass;
    log(`${pass ? 'OK ' : 'NOK'} ${label}: ${actual}${pass ? '' : ` (expected ${expected})`}`);
  };
  for (const p of picked) check(`stock ${p.name}`, (await api('GET', `/products/${p.id}`, mgr)).stock, before.get(p.id) - completed);
  const daily = await api('GET', `/reports/sales-daily?from=${today}&to=${today}`, mgr);
  log('sales-daily totals:', JSON.stringify(daily.totals ?? daily).slice(0, 300));
  const t = (x) => x.totals ?? x;
  check('sales today (count)', t(daily).salesCount - t(daily0).salesCount, completed);
  check('revenue today (cents)', t(daily).total - t(daily0).total, completed * basket);
  const sessions = await api('GET', `/reports/cash-sessions?from=${today}&to=${today}`, mgr);
  const list = sessions.items ?? sessions.rows ?? sessions;
  const mine = (Array.isArray(list) ? list : []).find((s) => JSON.stringify(s).includes(DEVICE)) ?? (Array.isArray(list) ? list.at(-1) : null);
  log('session (server):', JSON.stringify(mine).slice(0, 400));
  if (mine) {
    check('session expected HTG', mine.expectedHtg, expectedCash);
    check('session counted HTG', mine.countedHtg, expectedCash);
  }

  // ------------------------------------------------ timings
  const stats = (a) => `avg ${(a.reduce((x, y) => x + y, 0) / a.length / 1000).toFixed(2)} s, max ${(Math.max(...a) / 1000).toFixed(2)} s`;
  log(`5-item sale (scan 5 + pay + receipt), online: ${stats(times.online)}; offline: ${stats(times.offline)}`);
  for (const r of ['sales-daily', 'sales-by-cashier', 'sales-by-product', 'cash-sessions']) {
    const ms = [];
    for (let i = 0; i < 5; i++) {
      await api('GET', `/reports/${r}?from=${today.slice(0, 8)}01&to=${today}`, mgr);
      ms.push(api.last);
    }
    log(`report ${r}: avg ${(ms.reduce((x, y) => x + y, 0) / ms.length).toFixed(0)} ms, max ${Math.max(...ms).toFixed(0)} ms`);
  }
  log(ok ? 'RESULT: PASS' : 'RESULT: FAIL');
  process.exitCode = ok ? 0 : 1;
} catch (err) {
  log('FAILED', err.message.split('\n')[0]);
  process.exitCode = 1;
  await shot('failed');
} finally {
  log('errors:', errors.length ? errors.join(' | ') : 'none');
  await browser.close();
}
