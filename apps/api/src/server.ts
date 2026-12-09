import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createDatabase } from './db/client.ts';
import { ensureAdminFromEnv } from './db/create-admin.ts';

const config = loadConfig();
const database = await createDatabase({ url: config.databaseUrl, pgliteDir: config.pgliteDir });
await database.migrate();
await ensureAdminFromEnv(database.db);

const app = await buildApp({ config, database });
app.log.info({ db: database.kind }, 'database ready');

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await database.close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ port: config.port, host: config.host });
