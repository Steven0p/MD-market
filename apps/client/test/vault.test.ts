import { describe, expect, it } from 'vitest';
import type { LocalCustomer, LocalUser } from '../src/db/local.ts';
import { outboxEntry } from '../src/db/local.ts';
import {
  forgetSealedData,
  openCustomers,
  openDevice,
  openUsers,
  protectLocalData,
  sealDevice,
} from '../src/db/sealed.ts';
import { type NativeBridge, toBase64 } from '../src/lib/native.ts';
import { isSealed, SEALED_PREFIX, Vault, type VaultRecord, type VaultStorage } from '../src/lib/vault.ts';
import { device, freshDb, uuid } from './fixtures.ts';

/** Local data protection (cahier §10, SPEC §10.1). */

const memoryStorage = (): VaultStorage & { record?: VaultRecord } => {
  const box: VaultStorage & { record?: VaultRecord } = {
    get: async () => box.record,
    put: async (r) => {
      box.record = r;
    },
  };
  return box;
};

/** A stand-in for safeStorage / Android Keystore: wraps with a per-"computer" XOR pad. */
function osKeyStore(store: string, pad = 0x5a): NativeBridge {
  const xor = (b64: string) => toBase64(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0) ^ pad));
  return {
    platform: 'electron',
    printRaw: async () => {},
    protectKey: async (key) => ({ wrapped: xor(btoa(key)), store }),
    unprotectKey: async (wrapped) => {
      const key = atob(xor(wrapped));
      if (!/^[A-Za-z0-9+/=]{44}$/.test(key)) throw new Error('decrypt failed'); // another computer
      return key;
    },
  };
}

const user = (over: Partial<LocalUser> = {}): LocalUser => ({
  id: uuid(),
  name: 'Jan',
  email: 'jan@mdmarket.ht',
  role: 'cashier',
  active: true,
  pinHash: '$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA',
  version: 1,
  ...over,
});

const customer = (over: Partial<LocalCustomer> = {}): LocalCustomer => ({
  id: uuid(),
  name: 'Mari',
  phone: '3712-3456',
  email: 'mari@example.ht',
  creditLimit: 0,
  note: 'Kliyan fidèl',
  active: true,
  balance: 0,
  version: 1,
  ...over,
});

describe('vault', () => {
  it('seals with AES-GCM: a random IV each time, clear text passes through open', async () => {
    const { vault, lost } = await Vault.load(memoryStorage(), null);
    expect(lost).toBe(false);
    const a = await vault.seal('sekrè aparèy');
    const b = await vault.seal('sekrè aparèy');
    expect(a.startsWith(SEALED_PREFIX)).toBe(true);
    expect(a).not.toBe(b);
    expect(a).not.toContain('sekr');
    expect(await vault.open(a)).toBe('sekrè aparèy');
    expect(await vault.open('pa chifre')).toBe('pa chifre'); // written before the vault existed
    expect(await vault.sealField(null)).toBeNull();
    expect(await vault.sealField('')).toBe('');
    expect(await vault.sealField(a)).toBe(a); // never sealed twice

    // A damaged value: open throws, openField gives null.
    const damaged = a.slice(0, -4) + (a.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    await expect(vault.open(damaged)).rejects.toThrow();
    expect(await vault.openField(damaged)).toBeNull();
  });

  it('in a browser: a non-extractable key kept in IndexedDB, found again at the next start (weak)', async () => {
    const db = freshDb();
    const first = await Vault.load(db.vaultStorage(), null);
    expect(first.vault.info).toEqual({ kind: 'browser', store: 'indexeddb', strong: false });
    const record = await db.getMeta('vault');
    expect(record?.kind).toBe('browser');
    if (record?.kind === 'browser') expect(record.key.extractable).toBe(false);

    const sealed = await first.vault.seal('PIN');
    const again = await Vault.load(db.vaultStorage(), null);
    expect(again.lost).toBe(false);
    expect(await again.vault.open(sealed)).toBe('PIN');
  });

  it('in the apps: the key is wrapped by the OS key store; another computer cannot open it', async () => {
    const storage = memoryStorage();
    const { vault } = await Vault.load(storage, osKeyStore('dpapi'));
    expect(vault.info).toEqual({ kind: 'native', store: 'dpapi', strong: true });
    expect(storage.record).toMatchObject({ v: 1, kind: 'native', store: 'dpapi' });
    expect(JSON.stringify(storage.record)).not.toMatch(/"key"/);
    const sealed = await vault.seal('secret');

    const sameComputer = await Vault.load(storage, osKeyStore('dpapi'));
    expect(sameComputer.lost).toBe(false);
    expect(await sameComputer.vault.open(sealed)).toBe('secret');

    // Profile copied to another computer: the OS store cannot unwrap, a new vault replaces it.
    const copy = memoryStorage();
    copy.record = storage.record;
    const elsewhere = await Vault.load(copy, osKeyStore('dpapi', 0x33));
    expect(elsewhere.lost).toBe(true);
    expect(await elsewhere.vault.openField(sealed)).toBeNull();
    expect(copy.record).not.toBe(storage.record);

    // The native shell is gone (same profile opened in a browser): lost too.
    const inBrowser = memoryStorage();
    inBrowser.record = storage.record;
    expect((await Vault.load(inBrowser, null)).lost).toBe(true);
  });

  it('a key wrapped weakly is wrapped again once a keyring answers (same key, nothing re-sealed)', async () => {
    const storage = memoryStorage();
    let store = 'basic_text';
    const shell: NativeBridge = { ...osKeyStore('x'), protectKey: async (key) => ({ ...(await osKeyStore(store).protectKey!(key)), store }) };
    const first = await Vault.load(storage, shell);
    expect(first.vault.info).toMatchObject({ store: 'basic_text', strong: false });
    const sealed = await first.vault.seal('PIN');

    const stillWeak = await Vault.load(storage, shell);
    expect(stillWeak.vault.info.strong).toBe(false);
    expect(storage.record).toMatchObject({ store: 'basic_text' });

    store = 'kwallet6'; // KWallet enabled later
    const now = await Vault.load(storage, shell);
    expect(now).toMatchObject({ lost: false, vault: { info: { kind: 'native', store: 'kwallet6', strong: true } } });
    expect(storage.record).toMatchObject({ store: 'kwallet6' });
    expect(await now.vault.open(sealed)).toBe('PIN');
    expect((await Vault.load(storage, shell)).vault.info.store).toBe('kwallet6');
  });

  it('Linux without a keyring is weak; no OS store at all falls back to the browser key', async () => {
    expect((await Vault.load(memoryStorage(), osKeyStore('basic_text'))).vault.info.strong).toBe(false);
    expect((await Vault.load(memoryStorage(), osKeyStore('android_keystore'))).vault.info).toMatchObject({ strong: true });
    const failing: NativeBridge = {
      ...osKeyStore('dpapi'),
      protectKey: async () => {
        throw new Error('NO_KEY_STORE');
      },
    };
    expect((await Vault.load(memoryStorage(), failing)).vault.info.kind).toBe('browser');
  });
});

describe('sealed local data', () => {
  it('protectLocalData seals what an older version left in clear, once', async () => {
    const db = freshDb();
    const u1 = user();
    const u2 = user({ pinHash: null });
    const c1 = customer();
    const c2 = customer({ phone: null, email: null, note: null });
    await db.users.bulkPut([u1, u2]);
    await db.customers.bulkPut([c1, c2]);
    await db.setMeta('device', device);
    const done = { ...outboxEntry('customer.upsert', u1.id, c1.id, { id: c1.id, name: 'Mari', phone: '3712-3456' }, uuid()), status: 'done' as const };
    const pending = outboxEntry('customer.upsert', u1.id, c2.id, { id: c2.id, name: 'Pòl', phone: '3800-0000' }, uuid());
    await db.outbox.bulkAdd([done, pending]);

    db.vault = (await Vault.load(db.vaultStorage(), null)).vault;
    await protectLocalData(db);

    const storedDevice = (await db.getMeta('device'))!;
    expect(isSealed(storedDevice.secret)).toBe(true);
    expect(await openDevice(db, storedDevice)).toEqual(device);

    const rawUsers = await db.users.toArray();
    expect(rawUsers.find((u) => u.id === u1.id)?.pinHash).toMatch(/^enc1:/);
    expect(rawUsers.find((u) => u.id === u2.id)?.pinHash).toBeNull();
    expect((await openUsers(db, rawUsers)).find((u) => u.id === u1.id)?.pinHash).toBe(u1.pinHash);

    const rawC1 = (await db.customers.get(c1.id))!;
    expect([rawC1.phone, rawC1.email, rawC1.note].every(isSealed)).toBe(true);
    expect(rawC1.name).toBe('Mari'); // names stay searchable
    expect(await openCustomers(db, [rawC1])).toEqual([c1]);
    expect(await db.customers.get(c2.id)).toEqual(c2);

    // Ops the server already has lose the phone; pending ones keep it (it still has to be sent).
    const ops = await db.outbox.orderBy('seq').toArray();
    expect(ops.map((o) => o.data.phone)).toEqual([null, '3800-0000']);

    // Idempotent: nothing is sealed twice.
    await protectLocalData(db);
    expect((await db.users.get(u1.id))?.pinHash).toBe(rawUsers.find((u) => u.id === u1.id)?.pinHash);
    expect(await openCustomers(db, [(await db.customers.get(c1.id))!])).toEqual([c1]);
  });

  it('a lost key: the device secret cannot be opened, contacts and PINs are pulled again', async () => {
    const db = freshDb();
    const storage = memoryStorage();
    db.vault = (await Vault.load(storage, osKeyStore('dpapi'))).vault;
    await db.setMeta('device', await sealDevice(db, device));
    await db.users.put(user());
    await db.customers.put(customer());
    await protectLocalData(db);
    await db.setMeta('cursor', 42);
    await db.sales.put({ id: uuid() } as never);

    const next = await Vault.load(storage, osKeyStore('dpapi', 0x11));
    expect(next.lost).toBe(true);
    db.vault = next.vault;
    await expect(openDevice(db, (await db.getMeta('device'))!)).rejects.toThrow();
    await forgetSealedData(db);
    expect(await db.users.count()).toBe(0);
    expect(await db.customers.count()).toBe(0);
    expect(await db.getMeta('cursor')).toBe(0);
    expect(await db.sales.count()).toBe(1); // sales are never touched
  });

  it('without a vault (tests, before boot) every helper is a no-op', async () => {
    const db = freshDb();
    const c = customer();
    expect(await openCustomers(db, [c])).toEqual([c]);
    expect(await sealDevice(db, device)).toBe(device);
    await protectLocalData(db);
  });
});
