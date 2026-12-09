// Report speed with a realistic volume (test report, cahier §2 "rapò anba 5 segonn"): DAYS days of sales on
// 2 registers (PER_DAY sales each, 1–6 lines), one cash session per register per day, then each report timed.
// Runs on PGlite in memory, slower than the production PostgreSQL, so the times are an upper bound.
//   npm run bench:reports -w @mdmarket/api                 (180 days × 2 × 60 ≈ 21 600 sales, about 10 min)
//   DAYS=30 PER_DAY=20 npm run bench:reports -w @mdmarket/api
import { buildSale, createProduct, openSession, setup } from './helpers.ts';

const DAYS = Number(process.env.DAYS ?? 180);
const PER_DAY = Number(process.env.PER_DAY ?? 60); // per register
const PRODUCTS = 300;
const t0 = performance.now();
const env = await setup();
const products: Awaited<ReturnType<typeof createProduct>>[] = [];
for (let i = 0; i < PRODUCTS; i++) {
  const price = 2_500 + Math.round(Math.random() * 150) * 500;
  products.push(await createProduct(env, { name: `Pwodwi volim ${i}`, salePrice: price, costPrice: Math.round(price * 0.75), minStock: 5 }, 100_000));
}
const registers = [
  { token: env.tokens.cashier, device: env.device },
  { token: env.tokens.cashier2, device: env.device2 },
];
const pick = () => products[Math.floor(Math.random() * products.length)]!;
const start = Date.now() - DAYS * 86_400_000;
let sales = 0;
for (let d = 0; d < DAYS; d++) {
  const day = new Date(start + d * 86_400_000);
  day.setUTCHours(13, 0, 0, 0); // 8:00 in Port-au-Prince
  for (const r of registers) {
    const sessionId = await openSession(env, r.token, r.device.id, 200_000);
    let cash = 0;
    for (let i = 0; i < PER_DAY; i++) {
      const n = 1 + Math.floor(Math.random() * 6);
      const lines = Array.from({ length: n }, () => ({ product: pick(), qty: 1 + Math.floor(Math.random() * 3) }));
      const body = buildSale({ sessionId, prefix: r.device.prefix, lines, createdAt: new Date(day.getTime() + i * 8 * 60_000).toISOString() });
      const res = await env.call('POST', '/sales', { token: r.token, deviceId: r.device.id, body });
      if (res.status !== 201) throw new Error(`sale ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
      cash += body.totals.total;
      sales++;
    }
    const close = await env.call('POST', `/cash-sessions/${sessionId}/close`, { token: r.token, deviceId: r.device.id, body: { countedHtg: 200_000 + cash } });
    if (close.status !== 200) throw new Error(`close ${close.status} ${JSON.stringify(close.body).slice(0, 300)}`);
  }
  if (d % 30 === 29) console.log(`• ${d + 1} days, ${sales} sales, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}
console.log(`• loaded: ${sales} sales, ${PRODUCTS} products, ${DAYS * 2} cash sessions in ${((performance.now() - t0) / 1000).toFixed(0)} s`);

const fmt = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Port-au-Prince' }).format(d);
const to = fmt(new Date());
const ranges = { 'jou a': fmt(new Date()), '30 jou': fmt(new Date(Date.now() - 30 * 86_400_000)), [`${DAYS} jou`]: fmt(new Date(start)) };
const time = async (url: string, token: string) => {
  const ms: number[] = [];
  let status = 0;
  for (let i = 0; i < 3; i++) {
    const a = performance.now();
    status = (await env.call('GET', url, { token })).status;
    ms.push(performance.now() - a);
  }
  return `${status} · ${Math.max(...ms).toFixed(0)} ms (max of 3)`;
};
for (const [label, from] of Object.entries(ranges)) {
  for (const r of ['sales-daily', 'sales-by-cashier', 'sales-by-product', 'cash-sessions']) {
    console.log(`• ${r} [${label}]: ${await time(`/reports/${r}?from=${from}&to=${to}`, env.tokens.manager)}`);
  }
  console.log(`• profit [${label}]: ${await time(`/reports/profit?from=${from}&to=${to}`, env.tokens.owner)}`);
}
console.log(`• low-stock: ${await time('/reports/low-stock', env.tokens.manager)}`);
console.log(`• expiring: ${await time('/reports/expiring', env.tokens.manager)}`);
console.log(`• products list (search): ${await time('/products?q=volim%2012&pageSize=50', env.tokens.manager)}`);
await env.close();
