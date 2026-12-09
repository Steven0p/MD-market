import { describe, expect, it } from 'vitest';
import { allocate, CalcError, checkPayments, computeSale, roundDiv, toBase } from './money.ts';
import { formatSaleNumber, SALE_NUMBER_RE } from './sale-number.ts';

describe('roundDiv', () => {
  it('rounds half away from zero', () => {
    expect(roundDiv(5, 2)).toBe(3);
    expect(roundDiv(4, 2)).toBe(2);
    expect(roundDiv(7, 3)).toBe(2);
    expect(roundDiv(-5, 2)).toBe(-3);
  });
});

describe('allocate', () => {
  it('always sums to the total', () => {
    const parts = allocate(100, [1, 1, 1]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100);
    expect(parts).toEqual([34, 33, 33]);
  });
  it('is proportional', () => {
    expect(allocate(1000, [3000, 1000])).toEqual([750, 250]);
  });
  it('handles zero', () => {
    expect(allocate(0, [10, 20])).toEqual([0, 0]);
    expect(allocate(10, [0, 0])).toEqual([0, 0]);
  });
});

describe('computeSale', () => {
  it('computes tax-inclusive prices (TTC)', () => {
    // 2 x 110.00 HTG at 10% TCA, tax included.
    const t = computeSale([{ unitPrice: 11000, qty: 2, taxRate: 1000 }], 0, { pricesIncludeTax: true });
    expect(t.subtotal).toBe(22000);
    expect(t.tax).toBe(2000);
    expect(t.total).toBe(22000);
  });

  it('computes tax-exclusive prices (HT)', () => {
    const t = computeSale([{ unitPrice: 10000, qty: 2, taxRate: 1000 }], 0, { pricesIncludeTax: false });
    expect(t.subtotal).toBe(20000);
    expect(t.tax).toBe(2000);
    expect(t.total).toBe(22000);
  });

  it('applies line and cart discounts exactly', () => {
    const t = computeSale(
      [
        { unitPrice: 5000, qty: 1, discount: 500, taxRate: 0 },
        { unitPrice: 3000, qty: 3, taxRate: 0 },
      ],
      1000,
      { pricesIncludeTax: true },
    );
    expect(t.subtotal).toBe(14000);
    expect(t.lineDiscount).toBe(500);
    expect(t.discount).toBe(1500);
    expect(t.total).toBe(12500);
    expect(t.lines.reduce((a, l) => a + l.cartDiscountShare, 0)).toBe(1000);
  });

  it('rejects discounts bigger than the amount', () => {
    expect(() =>
      computeSale([{ unitPrice: 100, qty: 1, discount: 200, taxRate: 0 }], 0, { pricesIncludeTax: true }),
    ).toThrow(CalcError);
    expect(() =>
      computeSale([{ unitPrice: 100, qty: 1, taxRate: 0 }], 101, { pricesIncludeTax: true }),
    ).toThrow(CalcError);
  });

  it('rejects bad quantities', () => {
    expect(() => computeSale([{ unitPrice: 100, qty: 0, taxRate: 0 }], 0, { pricesIncludeTax: true })).toThrow(
      CalcError,
    );
  });
});

describe('payments', () => {
  it('converts USD to HTG', () => {
    expect(toBase(2000, 132.5)).toBe(265000);
    expect(toBase(1, 132.3333)).toBe(132);
  });

  it('accepts exact payment with change', () => {
    const r = checkPayments(
      25000,
      [{ method: 'cash', currency: 'HTG', amount: 30000, rate: 1, amountBase: 30000 }],
      5000,
    );
    expect(r.ok).toBe(true);
  });

  it('accepts mixed USD cash + card', () => {
    const r = checkPayments(
      300000,
      [
        { method: 'cash', currency: 'USD', amount: 2000, rate: 132, amountBase: 264000 },
        { method: 'card', currency: 'HTG', amount: 36000, rate: 1, amountBase: 36000 },
      ],
      0,
    );
    expect(r.ok).toBe(true);
  });

  it('rejects change without cash and wrong totals', () => {
    expect(
      checkPayments(1000, [{ method: 'card', currency: 'HTG', amount: 2000, rate: 1, amountBase: 2000 }], 1000).ok,
    ).toBe(false);
    expect(
      checkPayments(1000, [{ method: 'cash', currency: 'HTG', amount: 900, rate: 1, amountBase: 900 }], 0).ok,
    ).toBe(false);
  });
});

describe('sale number', () => {
  it('formats in the store time zone', () => {
    // 2026-12-09 03:00 UTC is still 2026-12-08 in Port-au-Prince (UTC-5).
    const n = formatSaleNumber('K1', new Date('2026-12-09T03:00:00Z'), 42, 'America/Port-au-Prince');
    expect(n).toBe('K1-20261208-0042');
    expect(SALE_NUMBER_RE.test(n)).toBe(true);
  });
});
