import { describe, expect, it } from 'vitest';
import { parseMoney } from '../src/lib/format.ts';
import { normalizeServerUrl } from '../src/lib/server-url.ts';
import { countTotal, HTG_DENOMINATIONS } from '../src/pos/cash-count.ts';
import { addProduct, cartTotals, discountNeedsApproval, emptyCart, itemCount, removeLine, setLineQty, useCart } from '../src/pos/cart.ts';
import { buildCatalogue, readQuery } from '../src/pos/catalogue.ts';
import { htgToUsd, makePayment, quickCashAmounts, summarizePayments, usdQuickAmounts } from '../src/pos/payment.ts';
import { product } from './fixtures.ts';

describe('parseMoney', () => {
  it.each([
    ['1725', 172_500],
    ['1 725,50', 172_550],
    ['1,725.50', 172_550],
    ['1725,5', 172_550],
    ['12.5', 1_250],
    ['0.05', 5],
    ['1.000.000', 100_000_000],
  ])('%s → %i', (input, cents) => expect(parseMoney(input)).toBe(cents));

  it.each(['', '   ', 'abc', '-5', '1.2.3', '12,5,0'])('rejects %j', (input) => expect(parseMoney(input)).toBeNull());
});

describe('cart', () => {
  const diri = product({ salePrice: 11_000 });

  it('merges the same product and clamps discounts when quantity drops', () => {
    let cart = addProduct(emptyCart(), diri).cart;
    const added = addProduct(cart, diri, 2);
    cart = added.cart;
    expect(cart.lines).toHaveLength(1);
    expect(itemCount(cart)).toBe(3);
    cart = { ...cart, lines: cart.lines.map((l) => ({ ...l, discount: 30_000 })) };
    cart = setLineQty(cart, added.lineId, 1);
    expect(cart.lines[0]!.discount).toBe(11_000);
    expect(setLineQty(cart, added.lineId, 0).lines).toHaveLength(0);
  });

  it('keeps the cart discount within what is left after removing a line', () => {
    let cart = addProduct(emptyCart(), diri).cart;
    const second = addProduct(cart, product({ salePrice: 5_000 }));
    cart = { ...second.cart, cartDiscount: 14_000 };
    cart = removeLine(cart, second.lineId);
    expect(cart.cartDiscount).toBe(11_000);
  });

  it('keeps the cart discount within what is left when a quantity drops', () => {
    const added = addProduct(emptyCart(), diri, 3);
    const cart = setLineQty({ ...added.cart, cartDiscount: 30_000 }, added.lineId, 1);
    expect(cart.cartDiscount).toBe(11_000);
  });

  it("drops a manager's approval with the discount it was given for", () => {
    const { add, setCartDiscount, setLineDiscount, setApproval, clear } = useCart.getState();
    const approvedBy = () => useCart.getState().discountApprovedBy;
    clear();
    add(diri);
    const line = useCart.getState().lines[0]!.id;
    setCartDiscount(5_000);
    setApproval('manager');
    setLineDiscount(line, 1_000);
    expect(approvedBy()).toBe('manager');
    setCartDiscount(0);
    expect(approvedBy()).toBe('manager'); // the line is still discounted
    setLineDiscount(line, 0);
    expect(approvedBy()).toBeNull();
    clear();
  });

  it('computes TCA included in the price', () => {
    const cart = addProduct(emptyCart(), diri, 2).cart;
    const totals = cartTotals(cart, true);
    expect(totals.total).toBe(22_000);
    expect(totals.tax).toBe(2_000);
    expect(cartTotals(cart, false).total).toBe(24_200);
  });

  it('asks a manager above the cashier cap (5 %)', () => {
    const cart = addProduct(emptyCart(), product({ salePrice: 10_000 })).cart;
    const at = (discount: number) => cartTotals({ ...cart, cartDiscount: discount }, true);
    expect(discountNeedsApproval(at(500), 'cashier', 5)).toBe(false);
    expect(discountNeedsApproval(at(501), 'cashier', 5)).toBe(true);
    expect(discountNeedsApproval(at(5_000), 'manager', 5)).toBe(false);
    expect(discountNeedsApproval(at(0), 'cashier', 0)).toBe(false);
  });
});

describe('payments', () => {
  it('gives change in HTG on cash only', () => {
    const cash = summarizePayments(15_000, [makePayment('cash', 'HTG', 20_000, 132)], false);
    expect(cash).toMatchObject({ change: 5_000, remaining: 0, canComplete: true, problem: null });
    const card = summarizePayments(15_000, [makePayment('card', 'HTG', 20_000, 132)], false);
    expect(card).toMatchObject({ canComplete: false, problem: 'overpayNonCash' });
  });

  it('mixes USD and HTG at the day rate', () => {
    const usd = makePayment('cash', 'USD', 10_000, 132);
    expect(usd.amountBase).toBe(1_320_000);
    const s = summarizePayments(1_500_000, [usd, makePayment('mobile', 'HTG', 180_000, 132)], false);
    expect(s).toMatchObject({ remaining: 0, change: 0, canComplete: true });
  });

  it('refuses credit without a customer and incomplete payments', () => {
    expect(summarizePayments(10_000, [makePayment('credit', 'HTG', 10_000, 132)], false).problem).toBe('creditNeedsCustomer');
    expect(summarizePayments(10_000, [makePayment('credit', 'HTG', 10_000, 132)], true).canComplete).toBe(true);
    expect(summarizePayments(10_000, [makePayment('cash', 'HTG', 9_999, 132)], false)).toMatchObject({ remaining: 1, canComplete: false });
  });

  it('rounds USD up so the dollars always cover the gourdes', () => {
    expect(htgToUsd(13_200, 132)).toBe(100);
    expect(htgToUsd(13_201, 132)).toBe(101);
    expect(htgToUsd(1_315_000, 131.5)).toBe(10_000);
    for (const cents of [1, 999, 17_250, 1_234_567]) {
      expect(makePayment('cash', 'USD', htgToUsd(cents, 131.75), 131.75).amountBase).toBeGreaterThanOrEqual(cents);
    }
  });

  it('suggests exact cash then round notes', () => {
    expect(quickCashAmounts(17_250)).toEqual([17_250, 20_000, 25_000, 50_000]);
    expect(quickCashAmounts(0)).toEqual([]);
    expect(usdQuickAmounts(1_250)).toEqual([1_250, 1_300, 1_500, 2_000]);
  });
});

describe('cash count', () => {
  it('adds bills and loose coins', () => {
    expect(countTotal(HTG_DENOMINATIONS, { 100_000: 2, 2_500: 1 }, 50)).toBe(202_550);
    expect(countTotal(HTG_DENOMINATIONS, {})).toBe(0);
  });
});

describe('catalogue', () => {
  const cafe = product({ name: 'Kafé Rebo 250g', barcode: '7460001', sku: 'KAF-250', categoryId: 'c1' });
  const lwil = product({ name: 'Lwil soya 1L', sku: 'LW-1', categoryId: 'c2', quickKey: true });
  const old = product({ name: 'Kafe ansyen', active: false });
  const catalogue = buildCatalogue([cafe, lwil, old], [{ id: 'c1', name: 'Kafe', active: true, version: 1 }]);

  it('finds by barcode or SKU, never inactive products', () => {
    expect(catalogue.byCode('7460001')?.id).toBe(cafe.id);
    expect(catalogue.byCode(' LW-1 ')?.id).toBe(lwil.id);
    expect(catalogue.search('kafe').map((p) => p.id)).toEqual([cafe.id]);
  });

  it('reads "3*code" as a quantity, but not a product called "6x330ml"', () => {
    const cat = buildCatalogue([product({ name: 'Prestige 6x330ml' }), product({ name: 'Prestige 330ml', barcode: '75330' })], []);
    expect(readQuery(cat, '3*75330')).toEqual({ qty: 3, code: '75330' });
    expect(readQuery(cat, ' 2 x prestige ')).toEqual({ qty: 2, code: 'prestige' });
    expect(readQuery(cat, '6x330')).toEqual({ qty: 1, code: '6x330' });
    expect(readQuery(cat, '0*75330').qty).toBe(1);
    expect(readQuery(cat, '75330')).toEqual({ qty: 1, code: '75330' });
  });

  it('searches without accents, by every word, within a category', () => {
    expect(catalogue.search('REBO kafé')).toHaveLength(1);
    expect(catalogue.search('', { categoryId: 'c2' }).map((p) => p.id)).toEqual([lwil.id]);
    expect(catalogue.quickKeys.map((p) => p.id)).toEqual([lwil.id]);
  });
});

describe('server address', () => {
  it.each([
    ['', ''],
    ['  pos.magazen.ht ', 'https://pos.magazen.ht'],
    ['https://pos.magazen.ht/', 'https://pos.magazen.ht'],
    ['HTTPS://pos.magazen.ht/api/v1?x=1', 'https://pos.magazen.ht'],
    ['http://pos.magazen.ht', 'http://pos.magazen.ht'],
    ['192.168.1.10:3000', 'http://192.168.1.10:3000'],
    ['localhost:3000', 'http://localhost:3000'],
    ['10.0.0.5', 'http://10.0.0.5'],
    ['172.20.0.1', 'http://172.20.0.1'],
    ['172.32.0.1', 'https://172.32.0.1'],
    ['http://mdserver:3000', 'http://mdserver:3000'],
    ['mdserver:3000', 'http://mdserver:3000'],
    ['pos.magazen.ht:8443', 'https://pos.magazen.ht:8443'],
  ])('%j → %j', (typed, url) => expect(normalizeServerUrl(typed)).toBe(url));

  it.each(['magazen', 'https://', 'pos magazen.ht', 'ftp://pos.magazen.ht', 'kesye@pos.magazen.ht', 'magazen:', 'file://etc/x'])('refuses %j', (typed) =>
    expect(normalizeServerUrl(typed)).toBeNull());
});
