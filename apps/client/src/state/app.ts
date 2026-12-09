import { can, DEFAULT_SETTINGS, type Settings } from '@mdmarket/shared';
import { create } from 'zustand';
import { type DeviceConfig, LocalDb, type LocalCustomer, type LocalSession, type LocalUser } from '../db/local.ts';
import { forgetSealedData, openCustomers, openDevice, openUsers, protectLocalData, sealDevice } from '../db/sealed.ts';
import { ApiClient } from '../lib/api.ts';
import { setFileSaver } from '../lib/files.ts';
import { nativeBridge } from '../lib/native.ts';
import { DEFAULT_PRINTER, type PrinterConfig } from '../lib/printers.ts';
import { Vault, type VaultInfo } from '../lib/vault.ts';
import type { UserSession } from '../lib/user-session.ts';
import { hasOfficeAccess } from '../office/sections.ts';
import { getCartSnapshot, useCart } from '../pos/cart.ts';
import { buildCatalogue, type Catalogue } from '../pos/catalogue.ts';
import { type Actor, localStockLevels, pendingCustomerDeltas } from '../pos/operations.ts';
import { SyncEngine, type SyncState } from '../sync/engine.ts';
import { applyPrinter } from '../ui/printing.ts';

export type Phase = 'boot' | 'setup' | 'login' | 'open-session' | 'session-busy' | 'pos' | 'close-session' | 'office';

interface AppState {
  phase: Phase;
  db: LocalDb;
  api: ApiClient;
  engine: SyncEngine | null;
  device: DeviceConfig | null;
  settings: Settings;
  user: Actor | null;
  /** Email + password session for back-office calls (online only); null after a lock. */
  office: UserSession | null;
  session: LocalSession | null;
  catalogue: Catalogue;
  stock: Map<string, number>;
  users: LocalUser[];
  customers: LocalCustomer[];
  /** Customer balances including what this register has not synced yet. */
  balances: Map<string, number>;
  sync: SyncState;
  /** Receipt printer of this register (stored on the device). */
  printer: PrinterConfig;
  /** Where the key that seals local secrets lives (SPEC §10.1). */
  vault: VaultInfo | null;
  /**
   * The vault key was lost (profile copied to another computer, OS key store reset): the device
   * secret is unreadable and the register must be connected again with a new secret.
   */
  recovery: Pick<DeviceConfig, 'serverUrl' | 'deviceId' | 'name'> | null;

  boot(): Promise<void>;
  setPrinter(printer: PrinterConfig): Promise<void>;
  /** Saves the device and (re)starts sync. `keepPhase` stays on the current screen (new secret). */
  configureDevice(device: DeviceConfig, options?: { keepPhase?: boolean }): Promise<void>;
  login(user: Pick<LocalUser, 'id' | 'name' | 'role'>, office?: UserSession | null): void;
  lock(): void;
  setOffice(office: UserSession | null): void;
  /** Back to the register (or to the login screen for someone who cannot sell). */
  leaveOffice(): void;
  setSession(session: LocalSession | null): void;
  refreshCaches(): Promise<void>;
  /** Recomputes what depends on unsynced local writes: stock levels and customer balances. */
  refreshStock(): Promise<void>;
  goto(phase: Phase): void;
}

export const db = new LocalDb();
const emptySync: SyncState = { online: true, syncing: false, pending: 0, conflicts: 0, lastSyncAt: null, lastError: null };

function routeFor(user: Actor | null, session: LocalSession | null): Phase {
  if (!user) return 'login';
  if (!can(user.role, 'sale.create')) return hasOfficeAccess(user.role) ? 'office' : 'login';
  if (!session) return 'open-session';
  if (session.userId !== user.id && !can(user.role, 'cash.session.manage')) return 'session-busy';
  return 'pos';
}

let cartSaveTimer: ReturnType<typeof setTimeout> | undefined;
let booting: Promise<void> | null = null;

export const useApp = create<AppState>((set, get) => ({
  phase: 'boot',
  db,
  api: new ApiClient(''),
  engine: null,
  device: null,
  settings: DEFAULT_SETTINGS,
  user: null,
  office: null,
  session: null,
  catalogue: buildCatalogue([], []),
  stock: new Map(),
  users: [],
  customers: [],
  balances: new Map(),
  sync: emptySync,
  printer: DEFAULT_PRINTER,
  vault: null,
  recovery: null,

  boot() {
    // Idempotent: React StrictMode runs effects twice in development.
    booting ??= (async () => {
      // Android app: generated files (exports) go through the share sheet, not a download link.
      const native = nativeBridge();
      if (native?.saveFile) {
        const save = native.saveFile;
        setFileSaver(async (name, blob) => save(name, new Uint8Array(await blob.arrayBuffer()), blob.type));
      }
      const printer = await db.getMeta('printer');
      if (printer) {
        applyPrinter(printer);
        set({ printer });
      }
      // Local data protection (SPEC §10.1): open the vault before anything reads a secret.
      const { vault, lost } = await Vault.load(db.vaultStorage());
      db.vault = vault;
      set({ vault: vault.info });
      const stored = await db.getMeta('device');
      let device: DeviceConfig | null = null;
      try {
        device = stored ? await openDevice(db, stored) : null;
      } catch {
        // sealed with a key this register no longer has (handled below)
      }
      // What the old key sealed is unreadable: drop it and pull it again. Sales and outbox stay.
      if (lost || (stored && !device)) await forgetSealedData(db);
      await protectLocalData(db);

      if (!stored) return set({ phase: 'setup' });
      if (!device) return set({ phase: 'setup', recovery: { serverUrl: stored.serverUrl, deviceId: stored.deviceId, name: stored.name } });
      await get().configureDevice(device);
    })();
    return booting;
  },

  async setPrinter(printer) {
    await db.setMeta('printer', printer);
    applyPrinter(printer);
    set({ printer });
  },

  async configureDevice(device, options = {}) {
    await db.setMeta('device', await sealDevice(db, device));
    const api = new ApiClient(device.serverUrl, { deviceId: device.deviceId, secret: device.secret });
    get().engine?.stop();
    const engine = new SyncEngine(db, api, {
      onPulled: () => get().refreshCaches(),
      onPushed: () => get().refreshStock(),
    });
    engine.subscribe((sync) => set({ sync }));
    const [settings, session, cart] = await Promise.all([db.getMeta('settings'), db.getMeta('session'), db.getMeta('cart')]);
    if (cart) useCart.getState().load(cart);
    set({
      device,
      api,
      engine,
      settings: { ...DEFAULT_SETTINGS, ...settings }, // a cached copy may predate newer settings
      session: session ?? null,
      recovery: null,
      ...(options.keepPhase ? {} : { phase: 'login' as const }),
    });
    await get().refreshCaches();
    engine.start();
  },

  login(user, office = null) {
    const actor: Actor = { id: user.id, name: user.name, role: user.role };
    set({ user: actor, office, phase: routeFor(actor, get().session) });
  },

  lock() {
    void get().office?.logout();
    set({ user: null, office: null, phase: 'login' });
  },

  setOffice(office) {
    set({ office });
  },

  leaveOffice() {
    const { user, session } = get();
    if (user && can(user.role, 'sale.create')) set({ phase: routeFor(user, session) });
    else get().lock();
  },

  setSession(session) {
    set({ session, phase: routeFor(get().user, session) });
  },

  async refreshCaches() {
    const [products, categories, users, customers, settings] = await Promise.all([
      db.products.toArray(),
      db.categories.toArray(),
      db.users.toArray().then((rows) => openUsers(db, rows)),
      db.customers.toArray().then((rows) => openCustomers(db, rows)),
      db.getMeta('settings'),
    ]);
    set({
      catalogue: buildCatalogue(products, categories),
      users: users.filter((u) => u.active).sort((a, b) => a.name.localeCompare(b.name, 'fr')),
      customers: customers.filter((c) => c.active),
      settings: settings ? { ...DEFAULT_SETTINGS, ...settings } : get().settings,
    });
    await get().refreshStock();
  },

  async refreshStock() {
    const [stock, deltas] = await Promise.all([localStockLevels(db), pendingCustomerDeltas(db)]);
    const balances = new Map(get().customers.map((c) => [c.id, c.balance + (deltas.get(c.id) ?? 0)]));
    set({ stock, balances });
  },

  goto(phase) {
    set({ phase });
  },
}));

// Persist the current cart so a crash or a refresh never loses it.
useCart.subscribe(() => {
  if (cartSaveTimer) clearTimeout(cartSaveTimer);
  cartSaveTimer = setTimeout(() => void db.setMeta('cart', getCartSnapshot()), 300);
});
