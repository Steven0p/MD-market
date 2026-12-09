import { DEFAULT_SETTINGS, type Settings, settingsSchema } from '@mdmarket/shared';
import { eq } from 'drizzle-orm';
import type { DB } from '../../db/client.ts';
import { settings } from '../../db/schema.ts';
import { audit, type ServiceContext } from '../../lib/context.ts';
import { badRequest } from '../../lib/errors.ts';

export async function getSettings(db: DB): Promise<Settings> {
  const [row] = await db.select({ data: settings.data }).from(settings).where(eq(settings.id, 1));
  return { ...DEFAULT_SETTINGS, ...((row?.data as Partial<Settings> | undefined) ?? {}) };
}

export async function updateSettings(db: DB, patch: Partial<Settings>, ctx: ServiceContext): Promise<Settings> {
  const current = await getSettings(db);
  const next = settingsSchema.parse({ ...current, ...patch });
  try {
    new Intl.DateTimeFormat('en', { timeZone: next.timezone });
  } catch {
    throw badRequest('INVALID_TIMEZONE', `Fus orè "${next.timezone}" pa egziste`);
  }
  await db
    .insert(settings)
    .values({ id: 1, data: next })
    .onConflictDoUpdate({ target: settings.id, set: { data: next } });
  await audit(db, ctx, { action: 'settings.update', entity: 'settings', entityId: '1', detail: { changes: patch } });
  return next;
}
