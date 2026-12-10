import { and, count, eq, isNull } from 'drizzle-orm';
import { fileURLToPath } from 'node:url';
import { hashSecret, newId } from '../lib/crypto.ts';
import type { DB } from './client.ts';
import { users } from './schema.ts';

export async function createAdmin(db: DB, input: { name: string; email: string; password: string }) {
  if (input.password.length < 8) throw new Error('Modpas la dwe gen omwen 8 karaktè');
  const email = input.email.trim().toLowerCase();
  const [existing] = await db.select({ id: users.id }).from(users).where(and(eq(users.email, email), isNull(users.deletedAt)));
  if (existing) throw new Error(`Gen yon itilizatè ak email ${email} deja`);
  const id = newId();
  await db.insert(users).values({ id, name: input.name, email, passwordHash: await hashSecret(input.password), role: 'admin' });
  return id;
}

/** On first start with an empty database, create the admin from ADMIN_EMAIL / ADMIN_PASSWORD. */
export async function ensureAdminFromEnv(db: DB): Promise<void> {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) return;
  const [row] = await db.select({ n: count() }).from(users);
  if ((row?.n ?? 0) > 0) return;
  await createAdmin(db, { name: process.env.ADMIN_NAME ?? 'Administratè', email, password });
  console.info(`Premye administratè a kreye: ${email}`);
}

// CLI: node src/db/create-admin.ts <email> <password> [name]
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [email, password, name = 'Administratè'] = process.argv.slice(2);
  if (!email || !password) {
    console.error('Itilizasyon: npm run create-admin -- <email> <modpas> [non]');
    process.exit(1);
  }
  const { loadConfig } = await import('../config.ts');
  const { createDatabase } = await import('./client.ts');
  const config = loadConfig();
  const database = await createDatabase({ url: config.databaseUrl, pgliteDir: config.pgliteDir });
  await database.migrate();
  try {
    await createAdmin(database.db, { name, email, password });
    console.info(`Administratè ${email} kreye.`);
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  } finally {
    await database.close();
  }
}
