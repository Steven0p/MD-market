/**
 * Development data: users for each role, two registers, a small catalogue with stock.
 * Refuses to run in production. Run: npm run db:seed
 */
import { count } from 'drizzle-orm';
import { loadConfig } from '../config.ts';
import { hashSecret, newId, randomToken } from '../lib/crypto.ts';
import { createDatabase } from './client.ts';
import { categories, devices, products, stockMoves, suppliers, users } from './schema.ts';

const config = loadConfig();
if (config.env === 'production') {
  console.error('Seed la pa ka kouri nan pwodiksyon.');
  process.exit(1);
}

const database = await createDatabase({ url: config.databaseUrl, pgliteDir: config.pgliteDir });
await database.migrate();
const { db } = database;

const [existing] = await db.select({ n: count() }).from(users);
if ((existing?.n ?? 0) > 0) {
  console.info('Baz la gen done deja; seed la pa fè anyen.');
  await database.close();
  process.exit(0);
}

const PASSWORD = 'mdmarket123';
const PIN = '1234';
const passwordHash = await hashSecret(PASSWORD);
const pinHash = await hashSecret(PIN);
const people = [
  { name: 'Administratè', email: 'admin@mdmarket.ht', role: 'admin' as const },
  { name: 'Pwopriyetè', email: 'owner@mdmarket.ht', role: 'owner' as const },
  { name: 'Manadjè', email: 'manager@mdmarket.ht', role: 'manager' as const },
  { name: 'Kesye 1', email: 'kesye1@mdmarket.ht', role: 'cashier' as const },
  { name: 'Kesye 2', email: 'kesye2@mdmarket.ht', role: 'cashier' as const },
];
const userIds: Record<string, string> = {};
for (const p of people) {
  const id = newId();
  userIds[p.role] ??= id;
  await db.insert(users).values({ id, ...p, passwordHash, pinHash: p.role === 'admin' ? null : pinHash });
}

const deviceSecrets: { name: string; id: string; secret: string }[] = [];
for (const [name, prefix] of [
  ['Kès 1', 'K1'],
  ['Kès 2', 'K2'],
] as const) {
  const id = newId();
  const secret = randomToken(32);
  await db.insert(devices).values({ id, name, prefix, secretHash: await hashSecret(secret) });
  deviceSecrets.push({ name, id, secret });
}

const catalogue: Record<string, [string, string, number, number, number][]> = {
  // [name, barcode, sale price HTG, cost HTG, tax %]
  'Manje sèk': [
    ['Diri Bon Gou 5 liv', '7460000000011', 750, 600, 0],
    ['Pwa nwa 1 liv', '7460000000028', 175, 130, 0],
    ['Mayi moulen 2 liv', '7460000000035', 200, 150, 0],
    ['Espageti 500 g', '7460000000042', 110, 80, 10],
    ['Farin frans 1 liv', '7460000000059', 90, 65, 0],
  ],
  Bwason: [
    ['Dlo Culligan 500 ml', '7460000000066', 50, 30, 10],
    ['Kola Couronne 12 oz', '7460000000073', 75, 50, 10],
    ['Ji Tampico 16 oz', '7460000000080', 125, 90, 10],
    ['Kafe Rebo 8 oz', '7460000000097', 300, 220, 10],
  ],
  Lwil_ak_epis: [
    ['Lwil Mazola 1 L', '7460000000103', 450, 350, 10],
    ['Sèl 1 liv', '7460000000110', 40, 25, 0],
    ['Maggi kib (pake 10)', '7460000000127', 60, 40, 10],
  ],
  Ijyèn: [
    ['Savon Lave 200 g', '7460000000134', 85, 60, 10],
    ['Pat dan Colgate', '7460000000141', 225, 170, 10],
    ['Papye ijyenik (4 woulo)', '7460000000158', 275, 200, 10],
  ],
};

const supplierId = newId();
await db.insert(suppliers).values({ id: supplierId, name: 'Distribitè Pòtoprens', phone: '+509 2222-0000' });

const now = new Date();
for (const [categoryName, items] of Object.entries(catalogue)) {
  const categoryId = newId();
  await db.insert(categories).values({ id: categoryId, name: categoryName.replaceAll('_', ' ') });
  for (const [name, barcode, price, cost, taxPct] of items) {
    const productId = newId();
    await db.insert(products).values({
      id: productId,
      name,
      barcode,
      categoryId,
      salePrice: price * 100,
      costPrice: cost * 100,
      taxRate: taxPct * 100,
      minStock: 10,
      quickKey: categoryName === 'Bwason',
    });
    await db.insert(stockMoves).values({
      id: newId(),
      productId,
      qty: 24 + Math.floor(Math.random() * 60),
      type: 'in',
      sourceType: 'manual',
      reason: 'Stock depa (seed)',
      userId: userIds.manager!,
      createdAt: now,
    });
  }
}

await database.close();
console.info(`
Done devlopman kreye (${database.kind}).

  Itilizatè (modpas: ${PASSWORD}, PIN: ${PIN})
${people.map((p) => `    ${p.role.padEnd(8)} ${p.email}`).join('\n')}

  Aparèy (sekrè a pa parèt ankò):
${deviceSecrets.map((d) => `    ${d.name}  id=${d.id}  secret=${d.secret}`).join('\n')}
`);
