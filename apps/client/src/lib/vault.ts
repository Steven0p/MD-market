import { nativeBridge, toBase64, type NativeBridge } from './native.ts';

/**
 * Local data protection (cahier §10, SPEC §10.1). The secrets a stolen register would give away
 * are sealed with AES-256-GCM before they reach IndexedDB: the device secret, the users' PIN
 * hashes and the customers' phone, email and note. Sales and the outbox stay in clear so a
 * lost key can never lose a sale.
 *
 * The AES key is wrapped by the operating system when the app runs in a native shell:
 * Electron safeStorage (DPAPI on Windows, Keychain on macOS, libsecret/kwallet on Linux) or the
 * Android Keystore. In a plain browser it is a non-extractable CryptoKey kept in IndexedDB:
 * page scripts cannot read it, but someone who copies the browser profile can (weak).
 *
 * WebCrypto calls are not IndexedDB requests: never await seal/open inside a Dexie transaction
 * (it would commit early). Seal before, open after.
 */

export const SEALED_PREFIX = 'enc1:';
const CHECK = 'mdmarket-vault';

export type VaultRecord =
  | { v: 1; kind: 'native'; store: string; wrapped: string; check: string }
  | { v: 1; kind: 'browser'; key: CryptoKey; check: string };

/** Where the vault key lives, for the settings screen and the tests. */
export interface VaultInfo {
  kind: 'native' | 'browser';
  /** dpapi, keychain, gnome_libsecret, kwallet…, basic_text, android_keystore, indexeddb. */
  store: string;
  /** True when copying the app's files to another computer does not give the key away. */
  strong: boolean;
}

export interface VaultStorage {
  get(): Promise<VaultRecord | undefined>;
  put(record: VaultRecord): Promise<void>;
}

/** The OS stores that a copied profile cannot open. Linux "basic_text" is a hard-coded password. */
const STRONG_STORES = new Set(['dpapi', 'keychain', 'gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6', 'android_keystore']);

const subtle = () => globalThis.crypto.subtle;

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function isSealed(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(SEALED_PREFIX);
}

export class Vault {
  private constructor(
    private readonly key: CryptoKey,
    readonly info: VaultInfo,
  ) {}

  async seal(text: string): Promise<string> {
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, this.key, new TextEncoder().encode(text)));
    const out = new Uint8Array(iv.length + ct.length);
    out.set(iv);
    out.set(ct, iv.length);
    return SEALED_PREFIX + toBase64(out);
  }

  /** Clear text in, clear text out (values written before the vault existed). Throws on a wrong key. */
  async open(value: string): Promise<string> {
    if (!isSealed(value)) return value;
    const bytes = fromBase64(value.slice(SEALED_PREFIX.length));
    const plain = await subtle().decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, this.key, bytes.subarray(12));
    return new TextDecoder().decode(plain);
  }

  /** Same, for a nullable field; null when the value cannot be read (damaged, other key). */
  async openField(value: string | null | undefined): Promise<string | null> {
    if (value == null) return null;
    try {
      return await this.open(value);
    } catch {
      return null;
    }
  }

  async sealField(value: string | null | undefined): Promise<string | null> {
    return value == null || value === '' || isSealed(value) ? (value ?? null) : this.seal(value);
  }

  /**
   * Opens the vault of this register, creating it on first use. `lost` means a key exists but
   * cannot be opened any more (profile copied to another computer, OS key store reset): a new
   * vault is created and whatever was sealed with the old one is unreadable.
   */
  static async load(storage: VaultStorage, native: NativeBridge | null = nativeBridge()): Promise<{ vault: Vault; lost: boolean }> {
    const record = await storage.get();
    if (record) {
      try {
        const { vault, upgraded } = await Vault.fromRecord(record, native);
        if ((await vault.open(record.check)) === CHECK) {
          if (upgraded) await storage.put(upgraded);
          return { vault, lost: false };
        }
      } catch {
        // falls through: the key is gone
      }
    }
    const { vault, record: fresh } = await Vault.create(native);
    await storage.put(fresh);
    return { vault, lost: record !== undefined };
  }

  /**
   * A key wrapped by a weak store (Linux basic_text) is wrapped again when a strong one answers now
   * (keyring installed or unlocked later): `upgraded` is the record to save. Same AES key, nothing to re-seal.
   */
  private static async fromRecord(record: VaultRecord, native: NativeBridge | null): Promise<{ vault: Vault; upgraded?: VaultRecord }> {
    if (record.kind === 'browser') return { vault: new Vault(record.key, { kind: 'browser', store: 'indexeddb', strong: false }) };
    if (!native?.unprotectKey) throw new Error('NO_KEY_STORE');
    const encoded = await native.unprotectKey(record.wrapped);
    const raw = fromBase64(encoded);
    const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    raw.fill(0);
    let info: VaultInfo = { kind: 'native', store: record.store, strong: STRONG_STORES.has(record.store) };
    let upgraded: VaultRecord | undefined;
    if (!info.strong && native.protectKey) {
      try {
        const again = await native.protectKey(encoded);
        if (STRONG_STORES.has(again.store)) {
          upgraded = { ...record, store: again.store, wrapped: again.wrapped };
          info = { kind: 'native', store: again.store, strong: true };
        }
      } catch {
        // still weak: keep the record as it is
      }
    }
    return { vault: new Vault(key, info), upgraded };
  }

  private static async create(native: NativeBridge | null): Promise<{ vault: Vault; record: VaultRecord }> {
    if (native?.protectKey) {
      try {
        const raw = globalThis.crypto.getRandomValues(new Uint8Array(32));
        const { wrapped, store } = await native.protectKey(toBase64(raw));
        const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
        raw.fill(0);
        const vault = new Vault(key, { kind: 'native', store, strong: STRONG_STORES.has(store) });
        return { vault, record: { v: 1, kind: 'native', store, wrapped, check: await vault.seal(CHECK) } };
      } catch {
        // No OS key store on this machine (e.g. Linux without a keyring and no fallback): browser key.
      }
    }
    const key = await subtle().generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const vault = new Vault(key, { kind: 'browser', store: 'indexeddb', strong: false });
    return { vault, record: { v: 1, kind: 'browser', key, check: await vault.seal(CHECK) } };
  }
}

const STORE_LABELS: Record<string, string> = {
  dpapi: 'Windows DPAPI',
  keychain: 'macOS Keychain',
  gnome_libsecret: 'GNOME Keyring',
  kwallet: 'KWallet',
  kwallet5: 'KWallet',
  kwallet6: 'KWallet',
  basic_text: 'Linux basic_text',
  android_keystore: 'Android Keystore',
  indexeddb: 'IndexedDB',
};

export const storeLabel = (store: string) => STORE_LABELS[store] ?? store;
