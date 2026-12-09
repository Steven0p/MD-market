import { type AnyColumn, type SQL, sql } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { getSettings } from '../modules/settings/service.ts';

/**
 * Date filters are days of the store (settings.timezone), not UTC days: in Port-au-Prince a
 * sale at 22:00 is already the next day in UTC. Returns the conditions for
 * [from 00:00, to + 1 day 00:00) on `column`, for whichever bounds are given.
 */
export async function storeDayFilters(db: DB, column: AnyColumn, range: { from?: string; to?: string }): Promise<SQL[]> {
  if (!range.from && !range.to) return [];
  const { timezone } = await getSettings(db);
  const filters: SQL[] = [];
  if (range.from) filters.push(sql`${column} >= ((${range.from}::date)::timestamp at time zone ${timezone})`);
  if (range.to) filters.push(sql`${column} < (((${range.to}::date) + 1)::timestamp at time zone ${timezone})`);
  return filters;
}
