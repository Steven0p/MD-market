import type { ProductImportRow, Role, Settings } from '@mdmarket/shared';
import type { UserSession } from '../lib/user-session.ts';

/** Typed back-office calls (SPEC §8). Shapes mirror the API services. */

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
type Query = Record<string, string | number | boolean | undefined>;
/** Answer of every DELETE: the row is gone from the lists; sales, reports and the journal keep it. */
export interface Deleted {
  id: string;
}

// ---------------------------------------------------------------- catalogue
export interface Category {
  id: string;
  name: string;
  active: boolean;
}

export interface Product {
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
  stock: number;
}

export interface ProductInput {
  name: string;
  sku: string | null;
  barcode: string | null;
  categoryId: string | null;
  salePrice: number;
  costPrice: number;
  taxRate: number;
  minStock: number;
  quickKey: boolean;
  active: boolean;
}

export const listCategories = (s: UserSession) => s.request<Category[]>('GET', '/categories');
export const createCategory = (s: UserSession, name: string) => s.request<Category>('POST', '/categories', { body: { name } });
export const updateCategory = (s: UserSession, id: string, patch: Partial<Pick<Category, 'name' | 'active'>>) =>
  s.request<Category>('PATCH', `/categories/${id}`, { body: patch });
export const deleteCategory = (s: UserSession, id: string) => s.request<Deleted>('DELETE', `/categories/${id}`);

export const listProducts = (
  s: UserSession,
  query: { q?: string; categoryId?: string; active?: boolean; /** Also the deleted ones. */ deleted?: boolean; page?: number; pageSize?: number },
) => s.request<Page<Product>>('GET', '/products', { query: query as Query });
export const createProduct = (s: UserSession, input: ProductInput & { id?: string }) =>
  s.request<Product>('POST', '/products', { body: input });
export const updateProduct = (s: UserSession, id: string, patch: Partial<ProductInput>) =>
  s.request<Product>('PATCH', `/products/${id}`, { body: patch });
export const deleteProduct = (s: UserSession, id: string) => s.request<Deleted>('DELETE', `/products/${id}`);

/** Spreadsheet import (SPEC §6.11): dryRun for the preview, then the same rows for real. */
export interface ImportRowResult {
  row: number;
  name: string;
  action: 'create' | 'update' | 'unchanged' | 'error';
  productId?: string;
  changes?: string[];
  before?: Record<string, unknown>;
  stock?: number;
  note?: string;
  error?: { code: string; message: string };
}
export interface ImportResult {
  dryRun: boolean;
  created: number;
  updated: number;
  unchanged: number;
  failed: number;
  newCategories: string[];
  rows: ImportRowResult[];
}
export const importProducts = (s: UserSession, rows: ProductImportRow[], dryRun: boolean) =>
  s.request<ImportResult>('POST', '/products/import', { body: { dryRun, rows } });

// ---------------------------------------------------------------- stock
export type StockMoveType = 'in' | 'out' | 'adjust' | 'loss';

export interface StockRow {
  productId: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  categoryId: string | null;
  minStock: number;
  costPrice: number;
  stock: number;
}

export interface StockMove {
  id: string;
  qty: number;
  type: StockMoveType;
  sourceType: string;
  sourceId: string | null;
  reason: string | null;
  userName: string | null;
  createdAt: string;
}

export interface InventorySummary {
  id: string;
  note: string | null;
  userName: string | null;
  createdAt: string;
  lines: number;
  adjustments: number;
}

export interface Inventory {
  id: string;
  note: string | null;
  createdAt: string;
  items: { id: string; productId: string; expected: number; counted: number; diff: number }[];
}

export const listStock = (
  s: UserSession,
  query: { q?: string; categoryId?: string; belowMin?: boolean; page?: number; pageSize?: number },
) => s.request<Page<StockRow>>('GET', '/stock', { query: query as Query });

/** Every active product with its stock, for a full count sheet. */
export async function listAllStock(s: UserSession): Promise<StockRow[]> {
  const rows: StockRow[] = [];
  for (let page = 1; page < 200; page++) {
    const res = await listStock(s, { page, pageSize: 500 });
    rows.push(...res.items);
    if (rows.length >= res.total || res.items.length === 0) break;
  }
  return rows;
}

export const listMoves = (s: UserSession, productId: string, page = 1) =>
  s.request<Page<StockMove>>('GET', `/stock/${productId}/moves`, { query: { page, pageSize: 50 } });
export const createMove = (
  s: UserSession,
  move: { id: string; productId: string; type: StockMoveType; qty: number; reason: string | null },
) => s.request<StockMove>('POST', '/stock/moves', { body: move });

export const listInventories = (s: UserSession, page = 1) =>
  s.request<Page<InventorySummary>>('GET', '/stock/inventories', { query: { page, pageSize: 50 } });
export const getInventory = (s: UserSession, id: string) => s.request<Inventory>('GET', `/stock/inventories/${id}`);
export const createInventory = (
  s: UserSession,
  input: { id: string; note: string | null; counts: { productId: string; counted: number }[] },
) => s.request<Inventory>('POST', '/stock/inventory', { body: input });

// ---------------------------------------------------------------- purchases
export interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  active: boolean;
}
export type SupplierInput = Omit<Supplier, 'id'>;

export type PurchaseStatus = 'draft' | 'received' | 'cancelled';

export interface PurchaseSummary {
  id: string;
  supplierId: string;
  supplierName: string;
  status: PurchaseStatus;
  total: number;
  note: string | null;
  createdAt: string;
  receivedAt: string | null;
}

export interface PurchaseItem {
  id: string;
  productId: string;
  qty: number;
  unitCost: number;
  receivedQty: number | null;
  expiryDate: string | null;
}

export interface Purchase {
  id: string;
  supplierId: string;
  supplier: Supplier;
  status: PurchaseStatus;
  total: number;
  note: string | null;
  createdAt: string;
  receivedAt: string | null;
  items: PurchaseItem[];
}

export interface PurchaseInput {
  supplierId: string;
  note: string | null;
  items: { productId: string; qty: number; unitCost: number; expiryDate: string | null }[];
}

export const listSuppliers = (s: UserSession, active?: boolean) =>
  s.request<Supplier[]>('GET', '/suppliers', { query: { active } });
export const createSupplier = (s: UserSession, input: Omit<SupplierInput, 'active'>) =>
  s.request<Supplier>('POST', '/suppliers', { body: input });
export const updateSupplier = (s: UserSession, id: string, patch: Partial<SupplierInput>) =>
  s.request<Supplier>('PATCH', `/suppliers/${id}`, { body: patch });
export const deleteSupplier = (s: UserSession, id: string) => s.request<Deleted>('DELETE', `/suppliers/${id}`);

export const listPurchases = (s: UserSession, query: { status?: PurchaseStatus; supplierId?: string; page?: number }) =>
  s.request<Page<PurchaseSummary>>('GET', '/purchases', { query: { ...query, pageSize: 50 } });
export const getPurchase = (s: UserSession, id: string) => s.request<Purchase>('GET', `/purchases/${id}`);
export const createPurchase = (s: UserSession, input: PurchaseInput & { id: string }) =>
  s.request<Purchase>('POST', '/purchases', { body: input });
export const updatePurchase = (s: UserSession, id: string, input: PurchaseInput) =>
  s.request<Purchase>('PATCH', `/purchases/${id}`, { body: input });
export const receivePurchase = (
  s: UserSession,
  id: string,
  items: { purchaseItemId: string; receivedQty: number; expiryDate: string | null }[],
) => s.request<Purchase>('POST', `/purchases/${id}/receive`, { body: { items } });
export const cancelPurchase = (s: UserSession, id: string) => s.request<Purchase>('POST', `/purchases/${id}/cancel`);
/** Draft or cancelled orders only: a received one moved the stock. */
export const deletePurchase = (s: UserSession, id: string) => s.request<Deleted>('DELETE', `/purchases/${id}`);

// ---------------------------------------------------------------- reports
export interface DateRange {
  from: string;
  to: string;
}

export interface DailyRow {
  day: string;
  salesCount: number;
  total: number;
  discount: number;
  tax: number;
  refunds: number;
  net: number;
  averageTicket: number;
}
export interface DailyReport {
  rows: DailyRow[];
  totals: Omit<DailyRow, 'day'>;
}

export interface CashierRow {
  userId: string;
  name: string;
  salesCount: number;
  total: number;
  discount: number;
  voidedCount: number;
  averageTicket: number;
}

export interface ProductSalesRow {
  productId: string;
  name: string;
  qty: number;
  refundedQty: number;
  netQty: number;
  revenue: number;
  refundedAmount: number;
  netRevenue: number;
  cost: number;
}

export interface ProfitRow {
  day: string;
  netRevenue: number;
  cost: number;
  profit: number;
  marginPct: number;
}
export interface ProfitReport {
  rows: ProfitRow[];
  totals: Omit<ProfitRow, 'day'>;
}

export interface SessionRow {
  sessionId: string;
  userName: string;
  deviceName: string;
  openedAt: string;
  closedAt: string;
  openingHtg: number;
  expectedHtg: number;
  countedHtg: number;
  diffHtg: number;
  openingUsd: number;
  expectedUsd: number;
  countedUsd: number;
  diffUsd: number;
}
export interface SessionsReport {
  rows: SessionRow[];
  totals: { sessions: number; diffHtg: number; diffUsd: number; withDifference: number };
}

export const salesDaily = (s: UserSession, r: DateRange) => s.request<DailyReport>('GET', '/reports/sales-daily', { query: { ...r } });
export const salesByCashier = (s: UserSession, r: DateRange) =>
  s.request<{ rows: CashierRow[] }>('GET', '/reports/sales-by-cashier', { query: { ...r } });
export const salesByProduct = (s: UserSession, r: DateRange, order: 'asc' | 'desc' = 'desc', limit = 50) =>
  s.request<{ rows: ProductSalesRow[] }>('GET', '/reports/sales-by-product', { query: { ...r, order, limit } });
export const profitReport = (s: UserSession, r: DateRange) => s.request<ProfitReport>('GET', '/reports/profit', { query: { ...r } });
export const cashSessionsReport = (s: UserSession, r: DateRange) =>
  s.request<SessionsReport>('GET', '/reports/cash-sessions', { query: { ...r } });
export const lowStockReport = (s: UserSession) => s.request<{ rows: StockRow[]; total: number }>('GET', '/reports/low-stock');

/** A received purchase line still (partly) in stock that expires soon; remaining is a FIFO estimate. */
export interface ExpiringRow {
  purchaseItemId: string;
  purchaseId: string;
  productId: string;
  name: string;
  barcode: string | null;
  sku: string | null;
  expiryDate: string;
  /** Negative: expired that many days ago. */
  daysLeft: number;
  lotQty: number;
  remaining: number;
  stock: number;
  unitCost: number;
  value: number;
  supplierName: string | null;
  receivedAt: string;
}
export interface ExpiringReport {
  days: number;
  rows: ExpiringRow[];
  totals: { lots: number; products: number; expired: number; remaining: number; value: number };
}
export const expiringReport = (s: UserSession, days?: number) =>
  s.request<ExpiringReport>('GET', '/reports/expiring', { query: { days } });

// ---------------------------------------------------------------- users & settings
export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  hasPin: boolean;
  lockedUntil: string | null;
}

export interface UserCreateInput {
  name: string;
  email: string;
  password: string;
  role: Role;
  pin?: string;
}
export interface UserPatch {
  name?: string;
  email?: string;
  role?: Role;
  active?: boolean;
  password?: string;
  pin?: string | null;
}

export const listUsers = (s: UserSession) => s.request<User[]>('GET', '/users');
export const createUser = (s: UserSession, input: UserCreateInput) => s.request<User>('POST', '/users', { body: input });
export const updateUser = (s: UserSession, id: string, patch: UserPatch) => s.request<User>('PATCH', `/users/${id}`, { body: patch });
export const deleteUser = (s: UserSession, id: string) => s.request<Deleted>('DELETE', `/users/${id}`);

export const getSettings = (s: UserSession) => s.request<Settings>('GET', '/settings');
export const updateSettings = (s: UserSession, patch: Partial<Settings>) => s.request<Settings>('PATCH', '/settings', { body: patch });

// ---------------------------------------------------------------- customers (SPEC §6.9)
export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  creditLimit: number;
  note: string | null;
  active: boolean;
  balance: number;
  createdAt: string;
}
export interface CustomerDetail extends Customer {
  recentSales: { id: string; number: string; total: number; status: 'completed' | 'voided'; createdAt: string }[];
  recentPayments: { id: string; amount: number; method: 'cash' | 'card' | 'mobile'; note: string | null; createdAt: string }[];
}
export interface CustomerInput {
  name: string;
  phone?: string | null;
  email?: string | null;
  creditLimit?: number;
  note?: string | null;
  active?: boolean;
}

export const listCustomers = (s: UserSession, q: { q?: string; active?: boolean; owing?: boolean; page?: number; pageSize?: number }) =>
  s.request<Page<Customer> & { totalOwed: number }>('GET', '/customers', { query: q });
export const getCustomer = (s: UserSession, id: string) => s.request<CustomerDetail>('GET', `/customers/${id}`);
export const createCustomer = (s: UserSession, input: CustomerInput) => s.request<CustomerDetail>('POST', '/customers', { body: input });
export const updateCustomer = (s: UserSession, id: string, patch: Partial<CustomerInput>) =>
  s.request<CustomerDetail>('PATCH', `/customers/${id}`, { body: patch });
export const deleteCustomer = (s: UserSession, id: string) => s.request<Deleted>('DELETE', `/customers/${id}`);

// ---------------------------------------------------------------- audit log (SPEC §10)
export interface AuditEntry {
  id: string;
  action: string;
  entity: string;
  entityId: string | null;
  /** Name of the product, person, register… (older servers omit it). */
  entityName?: string | null;
  detail: Record<string, unknown> | null;
  userId: string | null;
  userName: string | null;
  deviceId: string | null;
  ip: string | null;
  createdAt: string;
}
export interface AuditQuery {
  action?: string;
  entity?: string;
  entityId?: string;
  userId?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}
export const listAudit = (s: UserSession, q: AuditQuery) => s.request<Page<AuditEntry>>('GET', '/audit', { query: { ...q } });

// ---------------------------------------------------------------- devices (admin)
export interface Device {
  id: string;
  name: string;
  prefix: string;
  active: boolean;
  lastSeenAt: string | null;
  createdAt: string;
}
export interface DeviceWithSecret {
  device: Device;
  secret: string;
}
export const listDevices = (s: UserSession) => s.request<Device[]>('GET', '/devices');
export const createDevice = (s: UserSession, input: { name: string; prefix: string }) =>
  s.request<DeviceWithSecret>('POST', '/devices', { body: input });
export const updateDevice = (s: UserSession, id: string, patch: { name?: string; prefix?: string; active?: boolean }) =>
  s.request<Device>('PATCH', `/devices/${id}`, { body: patch });
export const deleteDevice = (s: UserSession, id: string) => s.request<Deleted>('DELETE', `/devices/${id}`);
export const rotateDeviceSecret = (s: UserSession, id: string) => s.request<DeviceWithSecret>('POST', `/devices/${id}/rotate-secret`);

// ---------------------------------------------------------------- backups (owner, admin)
export interface BackupStatus {
  configured: boolean;
  lastSuccess: { at: string; file: string; size: string } | null;
  lastError: { at: string; message: string } | null;
}

export const backupStatus = (s: UserSession) => s.request<BackupStatus>('GET', '/system/backup');
