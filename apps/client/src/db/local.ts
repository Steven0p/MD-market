import type { PaymentMethod, Role, SaleCreateInput, Settings, SyncOpType } from '@mdmarket/shared';
import Dexie, { type EntityTable, type Table } from 'dexie';
import type { PrinterConfig } from '../lib/printers.ts';
import type { Vault, VaultRecord, VaultStorage } from '../lib/vault.ts';

/**
 * Local store (offline-first, SPEC §9). IndexedDB via Dexie for browser and Electron.
 * Capacitor builds will get a native SQLite adapter behind the same functions (phase 4).
 */

export interface LocalProduct {
  id: string;
  sku: string | null;
  barcode: string | null;
  name: string;
  categoryId: string | null;
  salePrice: number;
  costPrice: number;
  taxRate: number;
  minStock: number;
  quickKey: boolean;
  active: boolean;
  version: number;
}

export interface LocalCategory {
  id: string;
  name: string;
  active: boolean;
  version: number;
}

export interface LocalUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  pinHash: string | null;
  version: number;
}

export interface LocalCustomer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  creditLimit: number;
  note: string | null;
  active: boolean;
  /** Server balance at last pull (credit owed by the customer). */
  balance: number;
  version: number;
}

export interface StockLevel {
  productId: string;
  /** Server stock at last pull. Local pending sales are subtracted on top. */
  qty: number;
}

export type SyncStatus = 'pending' | 'done' | 'conflict';

export interface LocalSaleLine {
  productId: string;
  name: string;
  qty: number;
  unitPrice: number;
  discount: number;
  total: number;
  taxRate: number;
}

export interface LocalSale {
  id: string;
  number: string;
  sessionId: string;
  userId: string;
  userName: string;
  customerId: string | null;
  customerName: string | null;
  createdAt: string;
  status: 'completed' | 'voided';
  syncStatus: SyncStatus;
  lines: LocalSaleLine[];
  body: SaleCreateInput;
  voidReason?: string;
}

export interface LocalRefundLine {
  saleItemId: string;
  productId: string;
  name: string;
  qty: number;
  amount: number;
}

/** A refund made on this register (SPEC §6.5); the server recomputes the same amounts. */
export interface LocalRefund {
  id: string;
  saleId: string;
  saleNumber: string;
  /** Session open on this register when the refund was made (cash leaves its drawer). */
  sessionId: string | null;
  customerId: string | null;
  customerName: string | null;
  createdAt: string;
  /** The manager who approved it: the actor of the sync op. */
  userId: string;
  userName: string;
  method: PaymentMethod;
  amount: number;
  restock: boolean;
  reason: string;
  lines: LocalRefundLine[];
  syncStatus: SyncStatus;
}

/** A customer paying back credit at this register (SPEC §6.9). */
export interface LocalCustomerPayment {
  id: string;
  customerId: string;
  customerName: string;
  sessionId: string | null;
  createdAt: string;
  userId: string;
  userName: string;
  amount: number;
  method: 'cash' | 'card' | 'mobile';
  note: string | null;
  syncStatus: SyncStatus;
}

export type OutboxStatus = 'pending' | 'sending' | 'done' | 'failed' | 'conflict';

export interface OutboxOp {
  seq?: number;
  opId: string;
  type: SyncOpType;
  actorId: string;
  data: Record<string, unknown>;
  /** Id of the entity the op is about (sale id, session id…), to reflect sync status locally. */
  entityId: string;
  status: OutboxStatus;
  attempts: number;
  nextAttemptAt: number;
  lastError?: { code: string; message: string };
  createdAt: string;
}

export interface HeldCart {
  id: string;
  createdAt: string;
  userId: string;
  label: string;
  cart: CartSnapshot;
}

export interface CartLineSnapshot {
  id: string;
  productId: string;
  name: string;
  unitPrice: number;
  taxRate: number;
  qty: number;
  discount: number;
}

export interface CartSnapshot {
  lines: CartLineSnapshot[];
  cartDiscount: number;
  customerId: string | null;
  discountApprovedBy: string | null;
}

export interface DeviceConfig {
  serverUrl: string;
  deviceId: string;
  /** Sealed by the vault when stored (SPEC §10.1); in clear in memory. */
  secret: string;
  name: string;
  prefix: string;
}

export interface LocalSession {
  id: string;
  userId: string;
  userName: string;
  openedAt: string;
  openingHtg: number;
  openingUsd: number;
}

/** Typed key/value settings stored on the device. */
export interface MetaValues {
  device: DeviceConfig;
  /** Server of a device used for the back-office only (no register on it). */
  serverUrl: string;
  cursor: number;
  settings: Settings;
  session: LocalSession | null;
  saleSeq: { date: string; seq: number };
  cart: CartSnapshot;
  lastSyncAt: string;
  printer: PrinterConfig;
  /** The key that seals secrets and contacts on this register (lib/vault.ts). */
  vault: VaultRecord;
}

interface MetaRow {
  key: string;
  value: unknown;
}

export class LocalDb extends Dexie {
  products!: EntityTable<LocalProduct, 'id'>;
  categories!: EntityTable<LocalCategory, 'id'>;
  users!: EntityTable<LocalUser, 'id'>;
  customers!: EntityTable<LocalCustomer, 'id'>;
  stock!: EntityTable<StockLevel, 'productId'>;
  sales!: EntityTable<LocalSale, 'id'>;
  outbox!: Table<OutboxOp, number>;
  held!: EntityTable<HeldCart, 'id'>;
  refunds!: EntityTable<LocalRefund, 'id'>;
  customerPayments!: EntityTable<LocalCustomerPayment, 'id'>;
  meta!: EntityTable<MetaRow, 'key'>;
  /** Set at boot: seals the device secret, PIN hashes and customer contacts (db/sealed.ts). */
  vault: Vault | null = null;

  constructor(name = 'mdmarket-pos') {
    super(name);
    this.version(1).stores({
      products: 'id, barcode, sku, name, categoryId',
      categories: 'id, name',
      users: 'id, email, role',
      customers: 'id, name, phone',
      stock: 'productId',
      sales: 'id, number, sessionId, createdAt, syncStatus',
      outbox: '++seq, &opId, status, type, entityId',
      held: 'id, createdAt',
      meta: 'key',
    });
    this.version(2).stores({
      refunds: 'id, saleId, sessionId, createdAt, syncStatus',
      customerPayments: 'id, customerId, sessionId, createdAt, syncStatus',
    });
  }

  async getMeta<K extends keyof MetaValues>(key: K): Promise<MetaValues[K] | undefined> {
    const row = await this.meta.get(key);
    return row?.value as MetaValues[K] | undefined;
  }

  async setMeta<K extends keyof MetaValues>(key: K, value: MetaValues[K]): Promise<void> {
    await this.meta.put({ key, value });
  }

  vaultStorage(): VaultStorage {
    return { get: () => this.getMeta('vault'), put: (record) => this.setMeta('vault', record) };
  }
}

/** Adds an op to the outbox. Call it inside the same transaction as the local write. */
export function outboxEntry(
  type: SyncOpType,
  actorId: string,
  entityId: string,
  data: Record<string, unknown>,
  opId: string,
): OutboxOp {
  return {
    opId,
    type,
    actorId,
    data,
    entityId,
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: new Date().toISOString(),
  };
}
