import { type Currency, type PaymentMethod, toBase } from '@mdmarket/shared';
import { newId } from '../lib/ids.ts';

/** One tender in the payment dialog (SPEC §6.2). */
export interface PaymentEntry {
  id: string;
  method: PaymentMethod;
  currency: Currency;
  /** Cents in `currency`. */
  amount: number;
  /** HTG for 1 unit of `currency`. */
  rate: number;
  /** HTG cents. */
  amountBase: number;
  reference?: string | null;
}

export function makePayment(
  method: PaymentMethod,
  currency: Currency,
  amount: number,
  usdRate: number,
  reference?: string | null,
): PaymentEntry {
  const rate = currency === 'HTG' ? 1 : usdRate;
  return { id: newId(), method, currency, amount, rate, amountBase: toBase(amount, rate), reference: reference || null };
}

export type PaymentProblem = 'overpayNonCash' | 'creditNeedsCustomer' | 'tooMany';

export interface PaymentSummary {
  paidBase: number;
  cashBase: number;
  remaining: number;
  change: number;
  canComplete: boolean;
  problem: PaymentProblem | null;
}

/** What the payment dialog shows; mirrors the server's checkPayments rules. */
export function summarizePayments(total: number, payments: readonly PaymentEntry[], hasCustomer: boolean): PaymentSummary {
  const paidBase = payments.reduce((a, p) => a + p.amountBase, 0);
  const cashBase = payments.filter((p) => p.method === 'cash').reduce((a, p) => a + p.amountBase, 0);
  const nonCash = paidBase - cashBase;
  let problem: PaymentProblem | null = null;
  if (nonCash > total) problem = 'overpayNonCash';
  else if (payments.some((p) => p.method === 'credit') && !hasCustomer) problem = 'creditNeedsCustomer';
  else if (payments.length > 10) problem = 'tooMany';
  const remaining = Math.max(0, total - paidBase);
  const change = Math.max(0, paidBase - total);
  return {
    paidBase,
    cashBase,
    remaining,
    change,
    problem,
    canComplete: total > 0 && payments.length > 0 && remaining === 0 && problem === null,
  };
}

function roundUpAmounts(remaining: number, notes: number[]): number[] {
  if (remaining <= 0) return [];
  const ups = notes.map((n) => Math.ceil(remaining / n) * n).filter((v) => v > remaining);
  return [remaining, ...[...new Set(ups)].sort((a, b) => a - b).slice(0, 3)];
}

/** Quick cash buttons: exact amount, then the next round HTG amounts above it. */
export const quickCashAmounts = (remaining: number) =>
  roundUpAmounts(remaining, [5_000, 10_000, 25_000, 50_000, 100_000, 200_000, 500_000]);

/** Same for US dollars (cents of USD). */
export const usdQuickAmounts = (remaining: number) => roundUpAmounts(remaining, [100, 500, 1_000, 2_000, 5_000, 10_000]);

/** HTG cents → USD cents, rounded up so the USD amount always covers the HTG due. */
export const htgToUsd = (cents: number, rate: number) => Math.ceil(cents / rate - 1e-9);
