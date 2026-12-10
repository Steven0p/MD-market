import type { MessageKey } from '../i18n/index.ts';
import { money } from '../lib/format.ts';
import type { AuditEntry } from './api.ts';

/** One readable line for the detail of a journal entry; the raw values are under the row (AuditPage). */

type Translate = (key: MessageKey) => string;

/** Keys whose values are amounts in cents. */
const MONEY_KEYS = new Set([
  'amount', 'total', 'discount', 'subtotal', 'balance', 'creditLimit', 'salePrice', 'costPrice',
  'openingHtg', 'openingUsd', 'expectedHtg', 'expectedUsd', 'countedHtg', 'countedUsd', 'diffHtg', 'diffUsd',
]);
/** Values that are codes, and where their names are. */
const VALUE_NAMES: Record<string, string> = {
  role: 'role.',
  method: 'pay.method.',
  type: 'office.move.',
  status: 'office.purchase.status.',
  reason: 'audit.reason.',
};

/** Fields whose name is already somewhere else in the app. */
const FIELD_NAMES: Record<string, MessageKey> = {
  categoryId: 'office.product.category',
  taxRate: 'office.product.tax',
  minStock: 'office.product.minStock',
  quickKey: 'office.product.quickKey',
  phone: 'customer.phone',
  address: 'office.supplier.address',
  note: 'office.note',
  storeName: 'office.settings.storeName',
  receiptFooter: 'office.settings.receiptFooter',
  usdRate: 'office.settings.usdRate',
  usdEnabled: 'office.settings.usdEnabled',
  pricesIncludeTax: 'office.settings.pricesIncludeTax',
  defaultTaxRate: 'office.settings.defaultTax',
  cashierMaxDiscountPct: 'office.settings.cashierMaxDiscount',
  sessionLockMinutes: 'office.settings.lockMinutes',
  expiryAlertDays: 'office.settings.expiryAlertDays',
  timezone: 'office.settings.timezone',
  defaultLanguage: 'office.settings.language',
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function describeAudit(detail: AuditEntry['detail'], t: Translate): string {
  if (!detail) return '';
  const name = (key: string, fallback: string) => {
    const label = t(key as MessageKey);
    return label === key ? fallback : label;
  };
  const field = (key: string) => (FIELD_NAMES[key] ? t(FIELD_NAMES[key]) : name(`audit.detail.${key}`, key));
  const show = (key: string, v: unknown): string => {
    if (typeof v === 'boolean') return t(v ? 'office.import.yes' : 'office.import.no');
    if (v === null || v === '') return '—';
    if (typeof v === 'number') return MONEY_KEYS.has(key) ? money(v) : String(key === 'defaultTaxRate' ? v / 100 : v);
    return VALUE_NAMES[key] ? name(VALUE_NAMES[key] + String(v), String(v)) : String(v);
  };
  const parts: string[] = [];
  for (const [key, v] of Object.entries(detail)) {
    if (key === 'changes' && isRecord(v)) {
      for (const [k, to] of Object.entries(v)) parts.push(`${field(k)}: ${show(k, to)}`);
    } else if (key === 'changed' && Array.isArray(v)) {
      // Shown with its values already: "role: cashier → manager".
      const others = v.map(String).filter((k) => !isRecord(detail[k]));
      if (others.length > 0) parts.push(`${t('audit.detail.changed')}: ${others.map(field).join(', ')}`);
    } else if (key === 'active') {
      parts.push(`${field(key)}: ${show(key, v)}`);
    } else if (v === null || v === undefined || v === false || v === '' || /Id$|By$/.test(key)) {
      // Ids mean nothing to a person, and "not changed" is not worth saying.
    } else if (typeof v !== 'object') {
      parts.push(`${field(key)}: ${show(key, v)}`);
    } else if ('from' in v && 'to' in v) {
      if (v.from !== v.to) parts.push(`${field(key)}: ${show(key, v.from)} → ${show(key, v.to)}`);
    } else if ((key === 'products' || key === 'items') && Array.isArray(v)) {
      parts.push(`${field(key)}: ${v.length}`);
    }
  }
  return parts.join(' · ');
}

/** The same, starting with what the entry is about, unless the line says it already. */
export function describeEntry(e: Pick<AuditEntry, 'entityName' | 'userName' | 'detail'>, t: Translate): string {
  const about = e.entityName;
  const said = !about || about === e.userName || Object.values(e.detail ?? {}).includes(about);
  return [said ? '' : about, describeAudit(e.detail, t)].filter(Boolean).join(' · ');
}
