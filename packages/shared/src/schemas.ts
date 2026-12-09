import { z } from 'zod';
import { ROLES } from './permissions.ts';
import { DEVICE_PREFIX_RE, SALE_NUMBER_RE } from './sale-number.ts';

// ---------------------------------------------------------------- primitives
export const uuidSchema = z.uuid();
/** Integer cents, >= 0. */
export const centsSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const positiveCentsSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
/** Basis points, 0..10000. */
export const taxRateSchema = z.number().int().min(0).max(10_000);
export const roleSchema = z.enum(ROLES);
export const currencySchema = z.enum(['HTG', 'USD']);
export const paymentMethodSchema = z.enum(['cash', 'card', 'mobile', 'credit']);
export const stockMoveTypeSchema = z.enum(['in', 'out', 'adjust', 'loss']);
export const dateTimeSchema = z.iso.datetime({ offset: true });
export const dateSchema = z.iso.date();
const optionalText = (max: number) => z.string().trim().max(max).nullish();

// ---------------------------------------------------------------- settings
export const settingsSchema = z.object({
  storeName: z.string().trim().min(1).max(100),
  address: z.string().max(200),
  phone: z.string().max(50),
  logoUrl: z.string().max(500),
  receiptFooter: z.string().max(300),
  usdEnabled: z.boolean(),
  /** HTG for 1 USD. */
  usdRate: z.number().positive().max(100_000),
  pricesIncludeTax: z.boolean(),
  defaultTaxRate: taxRateSchema,
  cashierMaxDiscountPct: z.number().min(0).max(100),
  timezone: z.string().min(1).max(64),
  defaultLanguage: z.enum(['ht', 'fr', 'en']),
  sessionLockMinutes: z.number().int().min(1).max(240),
  /** Lots that expire within this many days show up in the expiry alert (0 = only expired ones). */
  expiryAlertDays: z.number().int().min(0).max(365),
});
export type Settings = z.infer<typeof settingsSchema>;
export const settingsPatchSchema = settingsSchema.partial();

export const DEFAULT_SETTINGS: Settings = {
  storeName: 'MD Market',
  address: '',
  phone: '',
  logoUrl: '',
  receiptFooter: 'Mèsi! Tounen ankò.',
  usdEnabled: true,
  usdRate: 132,
  pricesIncludeTax: true,
  defaultTaxRate: 1000,
  cashierMaxDiscountPct: 5,
  timezone: 'America/Port-au-Prince',
  defaultLanguage: 'ht',
  sessionLockMinutes: 5,
  expiryAlertDays: 30,
};

// ---------------------------------------------------------------- auth & users
export const loginSchema = z.object({
  email: z.email().max(200),
  password: z.string().min(1).max(200),
});
export const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200) });
export const deviceTokenSchema = z.object({ deviceId: uuidSchema, secret: z.string().min(20).max(200) });
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200),
});

export const pinSchema = z.string().regex(/^\d{4,6}$/, 'PIN dwe gen 4 a 6 chif');

export const userCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.email().max(200),
  password: z.string().min(8).max(200),
  role: roleSchema,
  pin: pinSchema.optional(),
});
export const userUpdateSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  email: z.email().max(200).optional(),
  role: roleSchema.optional(),
  active: z.boolean().optional(),
  password: z.string().min(8).max(200).optional(),
  pin: pinSchema.nullable().optional(),
});

export const deviceCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  prefix: z.string().regex(DEVICE_PREFIX_RE, 'Prefiks: 1 a 6 lèt majiskil oswa chif'),
});
export const deviceUpdateSchema = deviceCreateSchema.partial().extend({ active: z.boolean().optional() });

// ---------------------------------------------------------------- catalogue
export const categoryCreateSchema = z.object({
  id: uuidSchema.optional(),
  name: z.string().trim().min(1).max(100),
});
export const categoryUpdateSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  active: z.boolean().optional(),
});

export const productCreateSchema = z.object({
  id: uuidSchema.optional(),
  sku: optionalText(50),
  barcode: optionalText(64),
  name: z.string().trim().min(1).max(200),
  categoryId: uuidSchema.nullish(),
  costPrice: centsSchema.optional(),
  salePrice: centsSchema,
  taxRate: taxRateSchema.optional(),
  minStock: z.number().int().min(0).optional(),
  quickKey: z.boolean().optional(),
  active: z.boolean().optional(),
});
export const productUpdateSchema = productCreateSchema.omit({ id: true }).partial();

/** Product import from a spreadsheet (SPEC §6.11): one call per batch, rows keep their line number. */
export const PRODUCT_IMPORT_MAX_ROWS = 1000;
export const productImportRowSchema = z.object({
  /** Line in the file, echoed back in the results. */
  row: z.number().int().min(1),
  name: z.string().trim().min(1).max(200),
  sku: optionalText(50),
  barcode: optionalText(64),
  /** Category name; created when it does not exist (matched without case). */
  category: optionalText(100),
  salePrice: centsSchema,
  costPrice: centsSchema.optional(),
  taxRate: taxRateSchema.optional(),
  minStock: z.number().int().min(0).max(1_000_000).optional(),
  quickKey: z.boolean().optional(),
  /** Opening stock, for new products only (a stock move `in`). */
  stock: z.number().int().min(0).max(1_000_000).optional(),
});
export const productImportSchema = z.object({
  /** Plan only: nothing is written. */
  dryRun: z.boolean().default(false),
  rows: z.array(productImportRowSchema).min(1).max(PRODUCT_IMPORT_MAX_ROWS),
});

// ---------------------------------------------------------------- stock & purchases
export const stockMoveCreateSchema = z
  .object({
    id: uuidSchema,
    productId: uuidSchema,
    type: stockMoveTypeSchema,
    /** Positive for in/out/loss (the sign is applied by the server); signed for adjust. */
    qty: z.number().int().refine((n) => n !== 0, 'Kantite pa ka 0'),
    reason: optionalText(300),
    createdAt: dateTimeSchema.optional(),
  })
  .refine((m) => m.type === 'adjust' || m.qty > 0, { message: 'Kantite dwe pozitif', path: ['qty'] })
  .refine((m) => m.type === 'in' || (m.reason ?? '').length > 0, {
    message: 'Rezon obligatwa pou mouvman sa a',
    path: ['reason'],
  });

export const inventoryCreateSchema = z.object({
  id: uuidSchema,
  note: optionalText(300),
  counts: z
    .array(z.object({ productId: uuidSchema, counted: z.number().int().min(0) }))
    .min(1)
    .max(20_000),
});

export const supplierCreateSchema = z.object({
  name: z.string().trim().min(1).max(150),
  phone: optionalText(50),
  email: z.email().max(200).nullish(),
  address: optionalText(300),
});
export const supplierUpdateSchema = supplierCreateSchema.partial().extend({ active: z.boolean().optional() });

const purchaseItemSchema = z.object({
  productId: uuidSchema,
  qty: z.number().int().positive(),
  unitCost: centsSchema,
  expiryDate: dateSchema.nullish(),
});
export const purchaseCreateSchema = z.object({
  id: uuidSchema.optional(),
  supplierId: uuidSchema,
  note: optionalText(500),
  items: z.array(purchaseItemSchema).min(1).max(1000),
});
export const purchaseUpdateSchema = purchaseCreateSchema.omit({ id: true }).partial();
export const purchaseReceiveSchema = z.object({
  items: z
    .array(
      z.object({
        purchaseItemId: uuidSchema,
        receivedQty: z.number().int().min(0),
        expiryDate: dateSchema.nullish(),
      }),
    )
    .optional(),
});

// ---------------------------------------------------------------- customers
export const customerUpsertSchema = z.object({
  id: uuidSchema.optional(),
  name: z.string().trim().min(1).max(150),
  phone: optionalText(50),
  email: z.email().max(200).nullish(),
  creditLimit: centsSchema.optional(),
  note: optionalText(500),
  active: z.boolean().optional(),
});
export const customerUpdateSchema = customerUpsertSchema.omit({ id: true }).partial();
export const customerPaymentSchema = z.object({
  id: uuidSchema,
  amount: positiveCentsSchema,
  method: z.enum(['cash', 'card', 'mobile']),
  note: optionalText(300),
  createdAt: dateTimeSchema.optional(),
});

// ---------------------------------------------------------------- cash sessions
export const cashSessionOpenSchema = z.object({
  id: uuidSchema,
  openingHtg: centsSchema,
  openingUsd: centsSchema.optional(),
  openedAt: dateTimeSchema.optional(),
});
export const cashSessionCloseSchema = z.object({
  countedHtg: centsSchema,
  countedUsd: centsSchema.optional(),
  closedAt: dateTimeSchema.optional(),
  note: optionalText(500),
});

// ---------------------------------------------------------------- sales
export const saleItemInputSchema = z.object({
  id: uuidSchema,
  productId: uuidSchema,
  qty: z.number().int().positive().max(100_000),
  unitPrice: centsSchema,
  discount: centsSchema.optional(),
  taxRate: taxRateSchema,
});
export const paymentInputSchema = z.object({
  id: uuidSchema,
  method: paymentMethodSchema,
  currency: currencySchema,
  amount: positiveCentsSchema,
  /** HTG for 1 unit of `currency` (1 for HTG). */
  rate: z.number().positive().max(100_000),
  amountBase: positiveCentsSchema,
  reference: optionalText(100),
});
export const saleCreateSchema = z.object({
  id: uuidSchema,
  number: z.string().regex(SALE_NUMBER_RE, 'Nimewo vant envalid'),
  sessionId: uuidSchema,
  customerId: uuidSchema.nullish(),
  createdAt: dateTimeSchema,
  pricesIncludeTax: z.boolean(),
  items: z.array(saleItemInputSchema).min(1).max(500),
  cartDiscount: centsSchema.optional(),
  totals: z.object({
    subtotal: centsSchema,
    discount: centsSchema,
    tax: centsSchema,
    total: centsSchema,
  }),
  payments: z.array(paymentInputSchema).min(1).max(10),
  changeDue: centsSchema,
  discountApprovedBy: uuidSchema.nullish(),
  note: optionalText(500),
});
export const saleVoidSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export const saleRefundSchema = z.object({
  id: uuidSchema,
  reason: z.string().trim().min(3).max(500),
  method: paymentMethodSchema,
  restock: z.boolean().optional(),
  items: z
    .array(z.object({ saleItemId: uuidSchema, qty: z.number().int().positive() }))
    .min(1)
    .max(500),
  createdAt: dateTimeSchema.optional(),
});

// ---------------------------------------------------------------- reports & lists
export const dateRangeSchema = z
  .object({ from: dateSchema, to: dateSchema })
  .refine((r) => r.from <= r.to, { message: '`from` dwe anvan `to`', path: ['to'] });

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(50),
});

// ---------------------------------------------------------------- sync
export const SYNC_OP_TYPES = [
  'cash_session.open',
  'cash_session.close',
  'sale.create',
  'sale.void',
  'sale.refund',
  'stock_move.create',
  'customer.upsert',
  'customer_payment.create',
] as const;
export type SyncOpType = (typeof SYNC_OP_TYPES)[number];

export const syncOpDataSchemas = {
  'cash_session.open': cashSessionOpenSchema,
  'cash_session.close': cashSessionCloseSchema.extend({ sessionId: uuidSchema }),
  'sale.create': saleCreateSchema,
  'sale.void': saleVoidSchema.extend({ saleId: uuidSchema }),
  'sale.refund': saleRefundSchema.extend({ saleId: uuidSchema }),
  'stock_move.create': stockMoveCreateSchema,
  'customer.upsert': customerUpsertSchema.extend({ id: uuidSchema }),
  'customer_payment.create': customerPaymentSchema.extend({ customerId: uuidSchema }),
} as const satisfies Record<SyncOpType, z.ZodType>;

export const syncPushSchema = z.object({
  ops: z
    .array(
      z.object({
        opId: uuidSchema,
        type: z.enum(SYNC_OP_TYPES),
        actorId: uuidSchema,
        data: z.record(z.string(), z.unknown()),
      }),
    )
    .min(1)
    .max(200),
});
export const syncPullQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(5000).default(1000),
});

// ---------------------------------------------------------------- inferred types
export type LoginInput = z.infer<typeof loginSchema>;
export type UserCreateInput = z.infer<typeof userCreateSchema>;
export type UserUpdateInput = z.infer<typeof userUpdateSchema>;
export type ProductCreateInput = z.infer<typeof productCreateSchema>;
export type ProductUpdateInput = z.infer<typeof productUpdateSchema>;
export type ProductImportRow = z.infer<typeof productImportRowSchema>;
export type ProductImportInput = z.input<typeof productImportSchema>;
export type StockMoveCreateInput = z.infer<typeof stockMoveCreateSchema>;
export type InventoryCreateInput = z.infer<typeof inventoryCreateSchema>;
export type PurchaseCreateInput = z.infer<typeof purchaseCreateSchema>;
export type PurchaseReceiveInput = z.infer<typeof purchaseReceiveSchema>;
export type CustomerUpsertInput = z.infer<typeof customerUpsertSchema>;
export type CustomerPaymentInput = z.infer<typeof customerPaymentSchema>;
export type CashSessionOpenInput = z.infer<typeof cashSessionOpenSchema>;
export type CashSessionCloseInput = z.infer<typeof cashSessionCloseSchema>;
export type SaleCreateInput = z.infer<typeof saleCreateSchema>;
export type SaleRefundInput = z.infer<typeof saleRefundSchema>;
export type SyncPushInput = z.infer<typeof syncPushSchema>;
