import { isSealed } from '../lib/vault.ts';
import type { DeviceConfig, LocalCustomer, LocalDb, LocalUser } from './local.ts';

/**
 * Which local fields are sealed by the vault (SPEC §10.1) and how. Every helper is a no-op while
 * `db.vault` is not set (tests, or before boot opened it): clear values are read as they are,
 * and the next boot seals them (protectLocalData).
 *
 * Never call these inside a Dexie transaction: seal the rows first, then write them.
 */

const CUSTOMER_FIELDS = ['phone', 'email', 'note'] as const;

export async function sealUsers(db: LocalDb, users: LocalUser[]): Promise<LocalUser[]> {
  const vault = db.vault;
  if (!vault) return users;
  return Promise.all(users.map(async (u) => ({ ...u, pinHash: await vault.sealField(u.pinHash) })));
}

/** A PIN hash that cannot be opened becomes null: that user cannot log in with a PIN until the next pull. */
export async function openUsers(db: LocalDb, users: LocalUser[]): Promise<LocalUser[]> {
  const vault = db.vault;
  if (!vault) return users;
  return Promise.all(users.map(async (u) => (isSealed(u.pinHash) ? { ...u, pinHash: await vault.openField(u.pinHash) } : u)));
}

export async function sealCustomers(db: LocalDb, customers: LocalCustomer[]): Promise<LocalCustomer[]> {
  const vault = db.vault;
  if (!vault) return customers;
  return Promise.all(
    customers.map(async (c) => {
      const out = { ...c };
      for (const f of CUSTOMER_FIELDS) out[f] = await vault.sealField(c[f]);
      return out;
    }),
  );
}

export async function openCustomers(db: LocalDb, customers: LocalCustomer[]): Promise<LocalCustomer[]> {
  const vault = db.vault;
  if (!vault) return customers;
  return Promise.all(
    customers.map(async (c) => {
      if (!CUSTOMER_FIELDS.some((f) => isSealed(c[f]))) return c;
      const out = { ...c };
      for (const f of CUSTOMER_FIELDS) out[f] = await vault.openField(c[f]);
      return out;
    }),
  );
}

export async function sealDevice(db: LocalDb, device: DeviceConfig): Promise<DeviceConfig> {
  return db.vault && !isSealed(device.secret) ? { ...device, secret: await db.vault.seal(device.secret) } : device;
}

/** Throws when the secret was sealed with a key this register no longer has. */
export async function openDevice(db: LocalDb, device: DeviceConfig): Promise<DeviceConfig> {
  return db.vault && isSealed(device.secret) ? { ...device, secret: await db.vault.open(device.secret) } : device;
}

/**
 * Seals what an older version (or a write made before the vault was open) left in clear, and
 * drops the phone from customer ops the server already has. Idempotent; run at boot, before sync starts.
 */
export async function protectLocalData(db: LocalDb): Promise<void> {
  if (!db.vault) return;
  const device = await db.getMeta('device');
  if (device && !isSealed(device.secret)) await db.setMeta('device', await sealDevice(db, device));

  const users = (await db.users.toArray()).filter((u) => u.pinHash != null && !isSealed(u.pinHash));
  if (users.length) await db.users.bulkPut(await sealUsers(db, users));

  const customers = (await db.customers.toArray()).filter((c) => CUSTOMER_FIELDS.some((f) => c[f] != null && c[f] !== '' && !isSealed(c[f])));
  if (customers.length) await db.customers.bulkPut(await sealCustomers(db, customers));

  await redactDoneCustomerOps(db);
}

/** A customer op the server accepted is never sent again: its phone has no reason to stay on the register. */
export async function redactDoneCustomerOps(db: LocalDb): Promise<void> {
  await db.outbox
    .where('type')
    .equals('customer.upsert')
    .filter((op) => op.status === 'done' && op.data.phone != null)
    .modify((op) => {
      op.data = { ...op.data, phone: null };
    });
}

/**
 * The vault key was lost: PIN hashes and customer contacts sealed with it are unreadable.
 * Drop those rows and pull everything again (the server has them). Sales and the outbox are untouched.
 */
export async function forgetSealedData(db: LocalDb): Promise<void> {
  await db.transaction('rw', [db.users, db.customers, db.meta], async () => {
    await db.users.clear();
    await db.customers.clear();
    await db.setMeta('cursor', 0);
  });
}
