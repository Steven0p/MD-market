import { can, type Settings } from '@mdmarket/shared';
import type { LocalProduct, LocalUser } from '../db/local.ts';
import type { UserSession } from '../lib/user-session.ts';
import { getSettings, listProducts, listUsers } from './api.ts';

/**
 * Back-office on a device that is not a register (SPEC §8.1): the admin, the owner and the managers
 * sign in with email and password only. Nothing is pulled through /sync, so what the screens usually
 * read from the register comes from the API, and stays in memory.
 */

/** Store settings, and the people the admin manages (the API refuses that list to the others). */
export async function loadOfficeBasics(s: UserSession): Promise<{ settings: Settings; users: LocalUser[] }> {
  const [settings, users] = await Promise.all([getSettings(s), can(s.user.role, 'user.manage') ? listUsers(s) : []]);
  return {
    settings,
    users: users
      .filter((u) => u.active)
      .map(({ id, name, email, role, active }) => ({ id, name, email, role, active, pinHash: null, version: 0 }))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr')),
  };
}

const PAGE_SIZE = 500; // the most the API accepts

/** Every product, deleted ones too: names for old purchases and inventories; search for new orders finds the active ones. */
export async function loadAllProducts(s: UserSession): Promise<LocalProduct[]> {
  const rows: LocalProduct[] = [];
  for (let page = 1; ; page++) {
    const res = await listProducts(s, { deleted: true, page, pageSize: PAGE_SIZE });
    rows.push(...res.items.map((p) => ({ ...p, version: 0 })));
    if (res.items.length < PAGE_SIZE || rows.length >= res.total) return rows;
  }
}
