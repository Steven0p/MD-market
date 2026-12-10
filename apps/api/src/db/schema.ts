import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// Helpers -------------------------------------------------------------------
const money = (name: string) => bigint(name, { mode: 'number' });
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
/** Set by the `sync_bump` trigger from the global `sync_version_seq` sequence. */
const version = () => bigint('version', { mode: 'number' }).notNull().default(0);
const createdAt = () => ts('created_at').notNull().defaultNow();
const updatedAt = () => ts('updated_at').notNull().defaultNow();
/**
 * Set when someone deletes the row (always with active = false). The row stays: past sales, the
 * journal and registers that were offline still refer to it. Unique values become free again.
 */
const deletedAt = () => ts('deleted_at');

// Enums ---------------------------------------------------------------------
export const roleEnum = pgEnum('role', ['cashier', 'manager', 'owner', 'admin']);
export const stockMoveTypeEnum = pgEnum('stock_move_type', ['in', 'out', 'adjust', 'loss']);
export const stockSourceEnum = pgEnum('stock_source', ['sale', 'void', 'refund', 'purchase', 'inventory', 'manual']);
export const saleStatusEnum = pgEnum('sale_status', ['completed', 'voided']);
export const paymentMethodEnum = pgEnum('payment_method', ['cash', 'card', 'mobile', 'credit']);
export const currencyEnum = pgEnum('currency', ['HTG', 'USD']);
export const purchaseStatusEnum = pgEnum('purchase_status', ['draft', 'received', 'cancelled']);

// Users, auth, devices --------------------------------------------------------
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    pinHash: text('pin_hash'),
    role: roleEnum('role').notNull(),
    active: boolean('active').notNull().default(true),
    failedLogins: integer('failed_logins').notNull().default(0),
    lockedUntil: ts('locked_until'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
    version: version(),
  },
  (t) => [uniqueIndex('users_email_unique').on(t.email).where(sql`${t.deletedAt} is null`)],
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    familyId: uuid('family_id').notNull(),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    replacedBy: uuid('replaced_by'),
    createdAt: createdAt(),
  },
  (t) => [index('refresh_tokens_family_idx').on(t.familyId)],
);

export const devices = pgTable(
  'devices',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    secretHash: text('secret_hash').notNull(),
    active: boolean('active').notNull().default(true),
    lastSeenAt: ts('last_seen_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
    version: version(),
  },
  (t) => [uniqueIndex('devices_prefix_unique').on(t.prefix).where(sql`${t.deletedAt} is null`)],
);

// Catalogue -----------------------------------------------------------------
export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
    version: version(),
  },
  (t) => [uniqueIndex('categories_name_unique').on(t.name).where(sql`${t.deletedAt} is null`)],
);

export const products = pgTable(
  'products',
  {
    id: uuid('id').primaryKey(),
    sku: text('sku'),
    barcode: text('barcode'),
    name: text('name').notNull(),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'restrict' }),
    costPrice: money('cost_price').notNull().default(0),
    salePrice: money('sale_price').notNull(),
    taxRate: integer('tax_rate').notNull().default(0),
    minStock: integer('min_stock').notNull().default(0),
    quickKey: boolean('quick_key').notNull().default(false),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
    version: version(),
  },
  (t) => [
    uniqueIndex('products_sku_unique').on(t.sku).where(sql`${t.deletedAt} is null`),
    uniqueIndex('products_barcode_unique').on(t.barcode).where(sql`${t.deletedAt} is null`),
    index('products_name_idx').on(t.name),
    index('products_category_idx').on(t.categoryId),
    index('products_version_idx').on(t.version),
    check('products_prices_chk', sql`${t.costPrice} >= 0 and ${t.salePrice} >= 0`),
    check('products_tax_chk', sql`${t.taxRate} between 0 and 10000`),
    check('products_min_stock_chk', sql`${t.minStock} >= 0`),
  ],
);

// Stock ---------------------------------------------------------------------
export const stockMoves = pgTable(
  'stock_moves',
  {
    id: uuid('id').primaryKey(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    /** Signed delta: positive adds stock, negative removes it. */
    qty: integer('qty').notNull(),
    type: stockMoveTypeEnum('type').notNull(),
    sourceType: stockSourceEnum('source_type').notNull(),
    sourceId: uuid('source_id'),
    reason: text('reason'),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    version: version(),
  },
  (t) => [
    index('stock_moves_product_created_idx').on(t.productId, t.createdAt),
    index('stock_moves_source_idx').on(t.sourceId),
    index('stock_moves_version_idx').on(t.version),
    check('stock_moves_qty_chk', sql`${t.qty} <> 0`),
  ],
);

export const inventories = pgTable('inventories', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'restrict' }),
  note: text('note'),
  createdAt: createdAt(),
});

export const inventoryItems = pgTable(
  'inventory_items',
  {
    id: uuid('id').primaryKey(),
    inventoryId: uuid('inventory_id')
      .notNull()
      .references(() => inventories.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    expected: integer('expected').notNull(),
    counted: integer('counted').notNull(),
    diff: integer('diff').notNull(),
  },
  (t) => [index('inventory_items_inventory_idx').on(t.inventoryId)],
);

// Purchases -----------------------------------------------------------------
export const suppliers = pgTable('suppliers', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  phone: text('phone'),
  email: text('email'),
  address: text('address'),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: deletedAt(),
  version: version(),
});

export const purchases = pgTable(
  'purchases',
  {
    id: uuid('id').primaryKey(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    status: purchaseStatusEnum('status').notNull().default('draft'),
    total: money('total').notNull().default(0),
    note: text('note'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    receivedBy: uuid('received_by').references(() => users.id, { onDelete: 'restrict' }),
    receivedAt: ts('received_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('purchases_supplier_idx').on(t.supplierId), index('purchases_created_idx').on(t.createdAt)],
);

export const purchaseItems = pgTable(
  'purchase_items',
  {
    id: uuid('id').primaryKey(),
    purchaseId: uuid('purchase_id')
      .notNull()
      .references(() => purchases.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    qty: integer('qty').notNull(),
    unitCost: money('unit_cost').notNull(),
    receivedQty: integer('received_qty'),
    expiryDate: date('expiry_date', { mode: 'string' }),
  },
  (t) => [
    index('purchase_items_purchase_idx').on(t.purchaseId),
    check('purchase_items_qty_chk', sql`${t.qty} > 0 and ${t.unitCost} >= 0`),
    check('purchase_items_received_chk', sql`${t.receivedQty} is null or ${t.receivedQty} >= 0`),
  ],
);

// Customers -----------------------------------------------------------------
export const customers = pgTable(
  'customers',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    phone: text('phone'),
    email: text('email'),
    creditLimit: money('credit_limit').notNull().default(0),
    note: text('note'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
    version: version(),
  },
  (t) => [
    index('customers_name_idx').on(t.name),
    index('customers_phone_idx').on(t.phone),
    check('customers_credit_chk', sql`${t.creditLimit} >= 0`),
  ],
);

// Cash sessions -------------------------------------------------------------
export const cashSessions = pgTable(
  'cash_sessions',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'restrict' }),
    openingHtg: money('opening_htg').notNull(),
    openingUsd: money('opening_usd').notNull().default(0),
    expectedHtg: money('expected_htg'),
    expectedUsd: money('expected_usd'),
    countedHtg: money('counted_htg'),
    countedUsd: money('counted_usd'),
    diffHtg: money('diff_htg'),
    diffUsd: money('diff_usd'),
    openedAt: ts('opened_at').notNull(),
    closedAt: ts('closed_at'),
    closedBy: uuid('closed_by').references(() => users.id, { onDelete: 'restrict' }),
    note: text('note'),
  },
  (t) => [
    uniqueIndex('cash_sessions_one_open_per_device').on(t.deviceId).where(sql`${t.closedAt} is null`),
    index('cash_sessions_opened_idx').on(t.openedAt),
    check('cash_sessions_opening_chk', sql`${t.openingHtg} >= 0 and ${t.openingUsd} >= 0`),
  ],
);

export const customerPayments = pgTable(
  'customer_payments',
  {
    id: uuid('id').primaryKey(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    amount: money('amount').notNull(),
    method: paymentMethodEnum('method').notNull(),
    sessionId: uuid('session_id').references(() => cashSessions.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'restrict' }),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    index('customer_payments_customer_idx').on(t.customerId),
    index('customer_payments_session_idx').on(t.sessionId),
    check('customer_payments_amount_chk', sql`${t.amount} > 0`),
  ],
);

// Sales ---------------------------------------------------------------------
export const sales = pgTable(
  'sales',
  {
    id: uuid('id').primaryKey(),
    number: text('number').notNull().unique(),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'restrict' }),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => cashSessions.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'restrict' }),
    subtotal: money('subtotal').notNull(),
    lineDiscount: money('line_discount').notNull().default(0),
    cartDiscount: money('cart_discount').notNull().default(0),
    discount: money('discount').notNull().default(0),
    tax: money('tax').notNull().default(0),
    total: money('total').notNull(),
    changeDue: money('change_due').notNull().default(0),
    pricesIncludeTax: boolean('prices_include_tax').notNull(),
    status: saleStatusEnum('status').notNull().default('completed'),
    discountApprovedBy: uuid('discount_approved_by').references(() => users.id, { onDelete: 'restrict' }),
    note: text('note'),
    voidReason: text('void_reason'),
    voidedBy: uuid('voided_by').references(() => users.id, { onDelete: 'restrict' }),
    voidedAt: ts('voided_at'),
    createdAt: ts('created_at').notNull(),
    receivedAt: ts('received_at').notNull().defaultNow(),
  },
  (t) => [
    index('sales_created_idx').on(t.createdAt),
    index('sales_session_idx').on(t.sessionId),
    index('sales_user_idx').on(t.userId),
    index('sales_customer_idx').on(t.customerId),
    check(
      'sales_amounts_chk',
      sql`${t.subtotal} >= 0 and ${t.discount} >= 0 and ${t.tax} >= 0 and ${t.total} >= 0 and ${t.changeDue} >= 0`,
    ),
  ],
);

export const saleItems = pgTable(
  'sale_items',
  {
    id: uuid('id').primaryKey(),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sales.id, { onDelete: 'restrict' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    qty: integer('qty').notNull(),
    unitPrice: money('unit_price').notNull(),
    unitCost: money('unit_cost').notNull(),
    taxRate: integer('tax_rate').notNull(),
    discount: money('discount').notNull().default(0),
    cartDiscountShare: money('cart_discount_share').notNull().default(0),
    tax: money('tax').notNull().default(0),
    total: money('total').notNull(),
  },
  (t) => [
    index('sale_items_sale_idx').on(t.saleId),
    index('sale_items_product_idx').on(t.productId),
    check('sale_items_qty_chk', sql`${t.qty} > 0`),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey(),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sales.id, { onDelete: 'restrict' }),
    method: paymentMethodEnum('method').notNull(),
    currency: currencyEnum('currency').notNull(),
    amount: money('amount').notNull(),
    rate: numeric('rate', { precision: 12, scale: 4, mode: 'number' }).notNull(),
    amountBase: money('amount_base').notNull(),
    reference: text('reference'),
  },
  (t) => [
    index('payments_sale_idx').on(t.saleId),
    check('payments_amount_chk', sql`${t.amount} > 0 and ${t.amountBase} > 0 and ${t.rate} > 0`),
  ],
);

export const refunds = pgTable(
  'refunds',
  {
    id: uuid('id').primaryKey(),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sales.id, { onDelete: 'restrict' }),
    sessionId: uuid('session_id').references(() => cashSessions.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'restrict' }),
    reason: text('reason').notNull(),
    method: paymentMethodEnum('method').notNull(),
    amount: money('amount').notNull(),
    restock: boolean('restock').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    index('refunds_sale_idx').on(t.saleId),
    index('refunds_session_idx').on(t.sessionId),
    index('refunds_created_idx').on(t.createdAt),
    check('refunds_amount_chk', sql`${t.amount} >= 0`),
  ],
);

export const refundItems = pgTable(
  'refund_items',
  {
    id: uuid('id').primaryKey(),
    refundId: uuid('refund_id')
      .notNull()
      .references(() => refunds.id, { onDelete: 'restrict' }),
    saleItemId: uuid('sale_item_id')
      .notNull()
      .references(() => saleItems.id, { onDelete: 'restrict' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    qty: integer('qty').notNull(),
    amount: money('amount').notNull(),
    tax: money('tax').notNull().default(0),
  },
  (t) => [
    index('refund_items_refund_idx').on(t.refundId),
    index('refund_items_sale_item_idx').on(t.saleItemId),
    check('refund_items_qty_chk', sql`${t.qty} > 0 and ${t.amount} >= 0`),
  ],
);

// Settings, audit, sync ------------------------------------------------------
export const settings = pgTable(
  'settings',
  {
    id: integer('id').primaryKey(),
    data: jsonb('data').notNull(),
    updatedAt: updatedAt(),
    version: version(),
  },
  (t) => [check('settings_singleton_chk', sql`${t.id} = 1`)],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'restrict' }),
    deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'restrict' }),
    action: text('action').notNull(),
    entity: text('entity'),
    entityId: text('entity_id'),
    detail: jsonb('detail'),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_log_created_idx').on(t.createdAt),
    index('audit_log_entity_idx').on(t.entity, t.entityId),
    index('audit_log_action_idx').on(t.action),
  ],
);

export const syncOps = pgTable('sync_ops', {
  opId: uuid('op_id').primaryKey(),
  deviceId: uuid('device_id')
    .notNull()
    .references(() => devices.id, { onDelete: 'restrict' }),
  type: text('type').notNull(),
  status: text('status').notNull(),
  result: jsonb('result'),
  createdAt: createdAt(),
});

// Relations (for db.query.* with `with`) -------------------------------------
export const salesRelations = relations(sales, ({ many, one }) => ({
  items: many(saleItems),
  payments: many(payments),
  refunds: many(refunds),
  user: one(users, { fields: [sales.userId], references: [users.id] }),
  customer: one(customers, { fields: [sales.customerId], references: [customers.id] }),
}));
export const saleItemsRelations = relations(saleItems, ({ one }) => ({
  sale: one(sales, { fields: [saleItems.saleId], references: [sales.id] }),
}));
export const paymentsRelations = relations(payments, ({ one }) => ({
  sale: one(sales, { fields: [payments.saleId], references: [sales.id] }),
}));
export const refundsRelations = relations(refunds, ({ one, many }) => ({
  sale: one(sales, { fields: [refunds.saleId], references: [sales.id] }),
  items: many(refundItems),
}));
export const refundItemsRelations = relations(refundItems, ({ one }) => ({
  refund: one(refunds, { fields: [refundItems.refundId], references: [refunds.id] }),
}));
export const purchasesRelations = relations(purchases, ({ one, many }) => ({
  supplier: one(suppliers, { fields: [purchases.supplierId], references: [suppliers.id] }),
  items: many(purchaseItems),
}));
export const purchaseItemsRelations = relations(purchaseItems, ({ one }) => ({
  purchase: one(purchases, { fields: [purchaseItems.purchaseId], references: [purchases.id] }),
}));
export const inventoriesRelations = relations(inventories, ({ many }) => ({
  items: many(inventoryItems),
}));
export const inventoryItemsRelations = relations(inventoryItems, ({ one }) => ({
  inventory: one(inventories, { fields: [inventoryItems.inventoryId], references: [inventories.id] }),
}));
