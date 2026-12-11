import { localDateKey, roundDiv } from '@mdmarket/shared';
import { normalize } from '../lib/format.ts';
import type { DateRange } from './api.ts';

/** Pure helpers for the back-office screens (tested in test/office.test.ts). */

/**
 * Gross margin of a product in % of the price without tax, or null without a price.
 * With TCA 10 % included: price 110, cost 70 → net 100 → margin 30 %.
 */
export function marginPct(salePrice: number, costPrice: number, taxRate: number, pricesIncludeTax: boolean): number | null {
  const net = pricesIncludeTax ? roundDiv(salePrice * 10_000, 10_000 + taxRate) : salePrice;
  if (net <= 0) return null;
  return Math.round(((net - costPrice) * 1000) / net) / 10;
}

/** Only the fields that changed, so the server audits a price change only when there is one. */
export function changedFields<T extends object>(original: T, next: T): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(next) as (keyof T)[]) {
    if (next[key] !== original[key]) out[key] = next[key];
  }
  return out;
}

export const emptyToNull = (value: string): string | null => {
  const v = value.trim();
  return v ? v : null;
};

/** TCA typed in percent ("10", "8,5 %") → basis points; null when it is not a rate between 0 and 100 %. */
export function parseTaxRate(input: string): number | null {
  const pct = parseDecimal(input.replace('%', ''));
  return pct === null || pct > 100 ? null : Math.round(pct * 100);
}

/** The category with this name, whatever the capitals, accents and spaces. */
export function findCategory<T extends { name: string }>(categories: T[], name: string): T | undefined {
  const key = (s: string) => normalize(s).replace(/\s+/g, ' ');
  return categories.find((c) => key(c.name) === key(name));
}

// ---------------------------------------------------------------- inventory
export interface CountPlan {
  counts: { productId: string; counted: number }[];
  /** Counted lines whose quantity differs from the stock loaded on screen. */
  differences: number;
  invalid: string[];
}

/** Turns the count sheet into the API body. Blank cells mean "not counted" and are left out. */
export function planInventory(rows: { productId: string; stock: number }[], cells: Readonly<Record<string, string>>): CountPlan {
  const plan: CountPlan = { counts: [], differences: 0, invalid: [] };
  for (const row of rows) {
    const raw = (cells[row.productId] ?? '').trim();
    if (raw === '') continue;
    if (!/^\d{1,7}$/.test(raw)) {
      plan.invalid.push(row.productId);
      continue;
    }
    const counted = Number(raw);
    plan.counts.push({ productId: row.productId, counted });
    if (counted !== row.stock) plan.differences++;
  }
  return plan;
}

/** A count in progress, kept on the device: what was counted, and the stock of each product at that moment. */
export interface CountDraft {
  cells: Record<string, string>;
  base: Record<string, number>;
  note: string;
  /** Last change (ISO). */
  at: string;
}

export const emptyCount = (): CountDraft => ({ cells: {}, base: {}, note: '', at: '' });

/**
 * Takes a count up again. A product sold or received since it was counted is taken out: its count says
 * nothing any more, and validating it would put back on paper what has left the shelf.
 */
export function resumeCount<R extends { productId: string; stock: number }>(draft: CountDraft, rows: R[]): { draft: CountDraft; moved: R[] } {
  const isCounted = (r: R) => (draft.cells[r.productId] ?? '') !== '';
  const moved = rows.filter((r) => isCounted(r) && draft.base[r.productId] !== r.stock);
  const gone = new Set(moved.map((r) => r.productId));
  const keep = <T>(of: Record<string, T>) => Object.fromEntries(Object.entries(of).filter(([id]) => !gone.has(id)));
  return { draft: { ...draft, cells: keep(draft.cells), base: keep(draft.base) }, moved };
}

// ---------------------------------------------------------------- dates
/** YYYY-MM-DD of `date` in the store's time zone. */
export function isoDay(date: Date, timeZone: string): string {
  const k = localDateKey(date, timeZone);
  return `${k.slice(0, 4)}-${k.slice(4, 6)}-${k.slice(6, 8)}`;
}

/** Calendar arithmetic on YYYY-MM-DD strings (no time zone involved). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export type RangePreset = 'today' | 'yesterday' | 'last7' | 'thisMonth' | 'lastMonth';

export function presetRange(preset: RangePreset, now: Date, timeZone: string): DateRange {
  const today = isoDay(now, timeZone);
  const monthStart = `${today.slice(0, 8)}01`;
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const y = addDays(today, -1);
      return { from: y, to: y };
    }
    case 'last7':
      return { from: addDays(today, -6), to: today };
    case 'thisMonth':
      return { from: monthStart, to: today };
    case 'lastMonth': {
      const lastDay = addDays(monthStart, -1);
      return { from: `${lastDay.slice(0, 8)}01`, to: lastDay };
    }
  }
}

/** Parses "132,5" or "132.5"; null when empty, negative or not a number. */
export function parseDecimal(input: string): number | null {
  const raw = input.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(raw)) return null;
  return Number(raw);
}

// ---------------------------------------------------------------- backups
export type BackupHealth = 'ok' | 'stale' | 'error' | 'never' | 'unwired';

/** Backups run every night: older than 36 h means at least one night was missed. */
/** Colour of an expiry date: already expired, within a week, or later. */
export function expiryTone(daysLeft: number): 'red' | 'amber' | 'slate' {
  if (daysLeft < 0) return 'red';
  return daysLeft <= 7 ? 'amber' : 'slate';
}

export const BACKUP_MAX_AGE_MS = 36 * 3_600_000;

export function backupHealth(
  status: { configured: boolean; lastSuccess: { at: string } | null; lastError: { at: string } | null },
  now: Date,
): BackupHealth {
  if (!status.configured) return 'unwired';
  const success = status.lastSuccess ? Date.parse(status.lastSuccess.at) : null;
  const error = status.lastError ? Date.parse(status.lastError.at) : null;
  if (error !== null && (success === null || error > success)) return 'error';
  if (success === null) return 'never';
  return now.getTime() - success > BACKUP_MAX_AGE_MS ? 'stale' : 'ok';
}
