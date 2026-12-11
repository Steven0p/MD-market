import { can, DEFAULT_SETTINGS, type Settings } from '@mdmarket/shared';
import { create } from 'zustand';
import { useLang } from '../i18n/index.ts';
import { type DeviceConfig, LocalDb, type LocalCustomer, type LocalSession, type LocalUser } from '../db/local.ts';
import { forgetSealedData, openCustomers, openDevice, openUsers, protectLocalData, sealDevice } from '../db/sealed.ts';
import { ApiClient } from '../lib/api.ts';
import { setFileSaver } from '../lib/files.ts';
import { nativeBridge } from '../lib/native.ts';
import { DEFAULT_PRINTER, type PrinterConfig } from '../lib/printers.ts';
import { defaultServerUrl } from '../lib/server-url.ts';
import { Vault, type VaultInfo } from '../lib/vault.ts';
import { UserSession } from '../lib/user-session.ts';
import { listCategories } from '../office/api.ts';
import { hasOfficeAccess } from '../office/sections.ts';
import { loadAllProducts, loadOfficeBasics } from '../office/standalone.ts';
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
  /** Back-office without a register on this device (office/standalone.ts): what to prefill… */
  serverUrl: string;
  officeEmail: string;
  /** …and the products, read again when a write makes `officeVersion` move past `catalogueVersion`. */
  productNames: Map<string, string>;
  officeVersion: number;
  catalogueVersion: number;

  boot(): Promise<void>;
  setPrinter(printer: PrinterConfig): Promise<void>;
  /** Saves the device and (re)starts sync. `keepPhase` stays on the current screen (new secret). */
  configureDevice(device: DeviceConfig, options?: { keepPhase?: boolean }): Promise<void>;
  /** Same register, other server address; throws (and changes nothing) when that server does not know the register. */
  changeServer(serverUrl: string): Promise<void>;
  /** This device stops being a register: its local data goes and the first screen comes back. */
  forgetDevice(): Promise<void>;
  login(user: Pick<LocalUser, 'id' | 'name' | 'role'>, office?: UserSession | null): void;
  lock(): void;
  setOffice(office: UserSession | null): void;
  /**
   * Opens the back-office on a device that is not a register: no register name nor sale prefix.
   * False for an account that only sells (it needs a register).
   */
  openOffice(serverUrl: string, email: string, password: string): Promise<boolean>;
  /** After a back-office write: brings it to this register, or refreshes what the screens read. */
  officeChanged(): void;
  /** Without a register, the products come from the API (once, then after each write). */
  loadOfficeCatalogue(): Promise<void>;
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
let catalogueLoad: Promise<void> | null = null;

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
  serverUrl: '',
  officeEmail: '',
  productNames: new Map(),
  officeVersion: 0,
  catalogueVersion: -1,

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

      if (!stored) return set({ phase: 'setup', serverUrl: (await db.getMeta('serverUrl')) ?? (native ? defaultServerUrl() : '') });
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

  async changeServer(serverUrl) {
    const { device } = get();
    if (!device) return;
    const credentials = { deviceId: device.deviceId, secret: device.secret };
    await new ApiClient(serverUrl).request('POST', '/auth/device-token', { body: credentials });
    // Versions are numbered by each database: a cursor from the old one could hide changes of this one.
    get().engine?.stop();
    await db.setMeta('cursor', 0);
    await get().configureDevice({ ...device, serverUrl }, { keepPhase: true });
  },

  async forgetDevice() {
    const { engine, device, office } = get();
    void office?.logout();
    engine?.stop();
    const serverUrl = device?.serverUrl ?? '';
    useCart.getState().clear();
    await db.transaction('rw', db.tables, async () => {
      const kept = (await db.meta.toArray()).filter((m) => m.key === 'printer' || m.key === 'vault');
      for (const table of db.tables) await table.clear();
      await db.meta.bulkPut(kept);
      if (serverUrl) await db.setMeta('serverUrl', serverUrl);
    });
    set({
      phase: 'setup',
      engine: null,
      device: null,
      api: new ApiClient(''),
      user: null,
      office: null,
      session: null,
      users: [],
      customers: [],
      balances: new Map(),
      stock: new Map(),
      catalogue: buildCatalogue([], []),
      settings: DEFAULT_SETTINGS,
      sync: emptySync,
      serverUrl,
    });
  },

  login(user, office = null) {
    const actor: Actor = { id: user.id, name: user.name, role: user.role };
    set({ user: actor, office, phase: routeFor(actor, get().session) });
  },

  lock() {
    void get().office?.logout();
    if (get().device) return set({ user: null, office: null, phase: 'login' });
    // No register here: back to the first screen, without the store's data.
    set({ user: null, office: null, phase: 'setup', users: [], catalogue: buildCatalogue([], []), productNames: new Map(), catalogueVersion: -1 });
  },

  setOffice(office) {
    set({ office });
  },

  async openOffice(serverUrl, email, password) {
    const api = new ApiClient(serverUrl);
    const office = await UserSession.login(api, email, password);
    const { id, name, role } = office.user;
    if (!hasOfficeAccess(role)) {
      void office.logout();
      return false;
    }
    await db.setMeta('serverUrl', serverUrl);
    // The defaults do until the next write if the server stops answering right now.
    const basics = await loadOfficeBasics(office).catch(() => null);
    if (basics) useLang.getState().setDefaultLang(basics.settings.defaultLanguage);
    set({
      api,
      serverUrl,
      officeEmail: office.user.email,
      user: { id, name, role },
      office,
      ...(basics && { users: basics.users, settings: { ...DEFAULT_SETTINGS, ...basics.settings } }),
      catalogueVersion: -1,
      phase: 'office',
    });
    return true;
  },

  officeChanged() {
    const { engine, office } = get();
    if (engine) return void engine.syncNow({ force: true });
    if (!office) return;
    set((s) => ({ officeVersion: s.officeVersion + 1 }));
    loadOfficeBasics(office)
      .then(({ users, settings }) => get().office === office && set({ users, settings: { ...DEFAULT_SETTINGS, ...settings } }))
      .catch(() => undefined); // the screens show their own errors
  },

  loadOfficeCatalogue() {
    const { office, device, officeVersion, catalogueVersion } = get();
    if (!office || device || catalogueVersion === officeVersion) return Promise.resolve();
    catalogueLoad ??= (async () => {
      try {
        const [products, categories] = await Promise.all([loadAllProducts(office), listCategories(office)]);
        if (get().office !== office) return; // signed out meanwhile
        set({
          catalogue: buildCatalogue(products, categories.map((c) => ({ ...c, version: 0 }))),
          productNames: new Map(products.map((p) => [p.id, p.name])),
          catalogueVersion: officeVersion,
        });
      } finally {
        catalogueLoad = null;
      }
    })();
    return catalogueLoad;
  },

  leaveOffice() {
    const { user, session, device } = get();
    if (user && device && can(user.role, 'sale.create')) set({ phase: routeFor(user, session) });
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
    if (settings) useLang.getState().setDefaultLang(settings.defaultLanguage);
    dropMissingCustomer();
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

/** A customer deleted in the office while in this cart (or in a cart put aside) cannot be sold to any more. */
export function dropMissingCustomer(): void {
  const { customerId, setCustomer } = useCart.getState();
  if (customerId && !useApp.getState().customers.some((c) => c.id === customerId)) setCustomer(null);
}

// Persist the current cart so a crash or a refresh never loses it.
useCart.subscribe(() => {
  if (cartSaveTimer) clearTimeout(cartSaveTimer);
  cartSaveTimer = setTimeout(() => void db.setMeta('cart', getCartSnapshot()), 300);
});
