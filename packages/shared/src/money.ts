/**
 * Money maths shared by the client and the server (SPEC §6.1, §6.2).
 * All amounts are integer cents. Tax rates are basis points (10% = 1000).
 */

export const BASIS_POINTS = 10_000;
/** Exchange rates are stored with 4 decimals. */
export const RATE_SCALE = 10_000;

export class CalcError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'CalcError';
    this.code = code;
  }
}

function assertCents(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new CalcError('INVALID_AMOUNT', `${label} dwe yon antye pozitif (santim)`);
  }
}

/** Integer division, rounded half away from zero. */
export function roundDiv(numerator: number, denominator: number): number {
  if (denominator <= 0) throw new RangeError('denominator must be > 0');
  const sign = numerator < 0 ? -1 : 1;
  const n = BigInt(Math.abs(numerator));
  const d = BigInt(denominator);
  return sign * Number((2n * n + d) / (2n * d));
}

/**
 * SPEC §6.5: the part of a sale line (total or tax) that a refund of `qty` units gives back.
 * Computed as a cumulative difference, so several partial refunds always add up exactly
 * to the line value. `alreadyRefunded` is the quantity refunded before this one.
 */
export function refundShare(lineValue: number, lineQty: number, alreadyRefunded: number, qty: number): number {
  const share = (k: number) => roundDiv(lineValue * k, lineQty);
  return share(alreadyRefunded + qty) - share(alreadyRefunded);
}

/**
 * Split `total` across `weights` proportionally, using the largest remainder
 * method so the parts always add up exactly to `total`.
 */
export function allocate(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (total === 0 || sum === 0) return weights.map(() => 0);
  const T = BigInt(total);
  const S = BigInt(sum);
  const parts = weights.map((w, i) => {
    const raw = T * BigInt(w);
    return { i, base: raw / S, rem: raw % S };
  });
  let rest = T - parts.reduce((a, p) => a + p.base, 0n);
  const order = [...parts].sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.i - b.i));
  for (const p of order) {
    if (rest <= 0n) break;
    p.base += 1n;
    rest -= 1n;
  }
  return parts.map((p) => Number(p.base));
}

export interface SaleLineInput {
  unitPrice: number;
  qty: number;
  /** Line discount in cents. */
  discount?: number;
  /** Basis points. */
  taxRate: number;
}

export interface SaleLineTotals {
  gross: number;
  discount: number;
  cartDiscountShare: number;
  net: number;
  tax: number;
  total: number;
}

export interface SaleTotals {
  subtotal: number;
  lineDiscount: number;
  cartDiscount: number;
  discount: number;
  tax: number;
  total: number;
  lines: SaleLineTotals[];
}

export interface SaleCalcOptions {
  pricesIncludeTax: boolean;
}

export function computeSale(
  lines: readonly SaleLineInput[],
  cartDiscount: number,
  options: SaleCalcOptions,
): SaleTotals {
  assertCents(cartDiscount, 'Rabè total la');
  const prepared = lines.map((line, idx) => {
    assertCents(line.unitPrice, `Pri liy ${idx + 1}`);
    const discount = line.discount ?? 0;
    assertCents(discount, `Rabè liy ${idx + 1}`);
    if (!Number.isSafeInteger(line.qty) || line.qty <= 0) {
      throw new CalcError('INVALID_QTY', `Kantite liy ${idx + 1} dwe plis pase 0`);
    }
    if (!Number.isInteger(line.taxRate) || line.taxRate < 0 || line.taxRate > BASIS_POINTS) {
      throw new CalcError('INVALID_TAX_RATE', `To taks liy ${idx + 1} envalid`);
    }
    const gross = line.unitPrice * line.qty;
    if (!Number.isSafeInteger(gross)) throw new CalcError('INVALID_AMOUNT', 'Montan twò gwo');
    if (discount > gross) {
      throw new CalcError('DISCOUNT_TOO_HIGH', `Rabè liy ${idx + 1} pi gwo pase montan liy lan`);
    }
    return { gross, discount, afterLine: gross - discount, taxRate: line.taxRate };
  });

  const afterLineSum = prepared.reduce((a, l) => a + l.afterLine, 0);
  if (cartDiscount > afterLineSum) {
    throw new CalcError('DISCOUNT_TOO_HIGH', 'Rabè total la pi gwo pase montan vant lan');
  }
  const shares = allocate(
    cartDiscount,
    prepared.map((l) => l.afterLine),
  );

  const lineTotals: SaleLineTotals[] = prepared.map((l, i) => {
    const cartDiscountShare = shares[i] ?? 0;
    const net = l.afterLine - cartDiscountShare;
    if (options.pricesIncludeTax) {
      const tax = roundDiv(net * l.taxRate, BASIS_POINTS + l.taxRate);
      return { gross: l.gross, discount: l.discount, cartDiscountShare, net, tax, total: net };
    }
    const tax = roundDiv(net * l.taxRate, BASIS_POINTS);
    return { gross: l.gross, discount: l.discount, cartDiscountShare, net, tax, total: net + tax };
  });

  const sum = (pick: (l: SaleLineTotals) => number) => lineTotals.reduce((a, l) => a + pick(l), 0);
  const lineDiscount = sum((l) => l.discount);
  return {
    subtotal: sum((l) => l.gross),
    lineDiscount,
    cartDiscount,
    discount: lineDiscount + cartDiscount,
    tax: sum((l) => l.tax),
    total: sum((l) => l.total),
    lines: lineTotals,
  };
}

/** Convert an amount in a foreign currency (cents) to base currency cents (HTG). */
export function toBase(amount: number, rate: number): number {
  const scaledRate = Math.round(rate * RATE_SCALE);
  return roundDiv(amount * scaledRate, RATE_SCALE);
}

export type PaymentMethod = 'cash' | 'card' | 'mobile' | 'credit';
export type Currency = 'HTG' | 'USD';

export interface PaymentLike {
  method: PaymentMethod;
  currency: Currency;
  amount: number;
  rate: number;
  amountBase: number;
}

export interface PaymentCheck {
  ok: boolean;
  paidBase: number;
  cashBase: number;
  errors: string[];
}

/** SPEC §6.2: Σ amountBase − changeDue must equal the sale total exactly. */
export function checkPayments(
  total: number,
  payments: readonly PaymentLike[],
  changeDue: number,
): PaymentCheck {
  const errors: string[] = [];
  let paidBase = 0;
  let cashBase = 0;
  payments.forEach((p, i) => {
    if (!Number.isSafeInteger(p.amount) || p.amount <= 0) errors.push(`Peman ${i + 1}: montan envalid`);
    if (p.currency === 'HTG' && p.rate !== 1) errors.push(`Peman ${i + 1}: to HTG dwe 1`);
    if (!(p.rate > 0)) errors.push(`Peman ${i + 1}: to chanj envalid`);
    const expected = toBase(p.amount, p.rate);
    if (Math.abs(expected - p.amountBase) > 1) {
      errors.push(`Peman ${i + 1}: amountBase dwe ${expected}`);
    }
    paidBase += p.amountBase;
    if (p.method === 'cash') cashBase += p.amountBase;
  });
  if (!Number.isSafeInteger(changeDue) || changeDue < 0) errors.push('Monnen envalid');
  if (changeDue > 0 && changeDue > cashBase) errors.push('Monnen an pa ka depase lajan kach resevwa');
  if (paidBase - changeDue !== total) {
    errors.push(`Peman yo (${paidBase - changeDue}) pa egal total la (${total})`);
  }
  return { ok: errors.length === 0, paidBase, cashBase, errors };
}

/** Format cents as a human string, e.g. 123456 -> "1,234.56". */
export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const units = Math.floor(abs / 100).toLocaleString('en-US');
  return `${sign}${units}.${String(abs % 100).padStart(2, '0')}`;
}
