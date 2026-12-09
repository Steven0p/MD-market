import { loadConfig } from '../config.ts';
import { createDatabase } from './client.ts';

const config = loadConfig();
const database = await createDatabase({ url: config.databaseUrl, pgliteDir: config.pgliteDir });
await database.migrate();
await database.close();
console.info(`Migrasyon yo aplike (${database.kind}).`);
