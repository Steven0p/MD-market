import { can, computeSale, type Role, type SaleTotals } from '@mdmarket/shared';
import { create } from 'zustand';
import type { CartLineSnapshot, CartSnapshot, LocalProduct } from '../db/local.ts';
import { newId } from '../lib/ids.ts';

export type CartLine = CartLineSnapshot;

export const emptyCart = (): CartSnapshot => ({ lines: [], cartDiscount: 0, customerId: null, discountApprovedBy: null });

// ---------------------------------------------------------------- pure helpers
export function addProduct(cart: CartSnapshot, product: LocalProduct, qty = 1): { cart: CartSnapshot; lineId: string } {
  const existing = cart.lines.find((l) => l.productId === product.id && l.unitPrice === product.salePrice);
  if (existing) {
    return {
      cart: { ...cart, lines: cart.lines.map((l) => (l === existing ? { ...l, qty: l.qty + qty } : l)) },
      lineId: existing.id,
    };
  }
  const line: CartLine = {
    id: newId(),
    productId: product.id,
    name: product.name,
    unitPrice: product.salePrice,
    taxRate: product.taxRate,
    qty,
    discount: 0,
  };
  return { cart: { ...cart, lines: [...cart.lines, line] }, lineId: line.id };
}

export function setLineQty(cart: CartSnapshot, lineId: string, qty: number): CartSnapshot {
  if (qty <= 0) return removeLine(cart, lineId);
  return tidyDiscounts({
    ...cart,
    lines: cart.lines.map((l) =>
      l.id === lineId ? { ...l, qty, discount: Math.min(l.discount, l.unitPrice * qty) } : l,
    ),
  });
}

export function removeLine(cart: CartSnapshot, lineId: string): CartSnapshot {
  const lines = cart.lines.filter((l) => l.id !== lineId);
  return tidyDiscounts({ ...cart, lines });
}

/**
 * A cart that shrank cannot be discounted by more than what is left in it; and a manager's approval goes
 * with the discount it was given for, not with the next one.
 */
function tidyDiscounts(cart: CartSnapshot): CartSnapshot {
  const max = cart.lines.reduce((a, l) => a + l.unitPrice * l.qty - l.discount, 0);
  const cartDiscount = Math.min(cart.cartDiscount, Math.max(0, max));
  const discounted = cartDiscount > 0 || cart.lines.some((l) => l.discount > 0);
  return { ...cart, cartDiscount, discountApprovedBy: discounted ? cart.discountApprovedBy : null };
}

export function cartTotals(cart: CartSnapshot, pricesIncludeTax: boolean): SaleTotals {
  return computeSale(
    cart.lines.map((l) => ({ unitPrice: l.unitPrice, qty: l.qty, discount: l.discount, taxRate: l.taxRate })),
    cart.cartDiscount,
    { pricesIncludeTax },
  );
}

export const itemCount = (cart: CartSnapshot) => cart.lines.reduce((a, l) => a + l.qty, 0);

/** SPEC §6.3: a cashier above the discount cap needs a manager's approval. */
export function discountNeedsApproval(totals: SaleTotals, role: Role, maxPct: number): boolean {
  if (totals.discount === 0 || can(role, 'sale.discount.unlimited')) return false;
  if (totals.subtotal === 0) return false;
  return (totals.discount * 100) / totals.subtotal > maxPct + 1e-9;
}

// ---------------------------------------------------------------- store
interface CartStore extends CartSnapshot {
  selectedId: string | null;
  add: (product: LocalProduct, qty?: number) => void;
  setQty: (lineId: string, qty: number) => void;
  remove: (lineId: string) => void;
  setLineDiscount: (lineId: string, cents: number) => void;
  setCartDiscount: (cents: number) => void;
  setCustomer: (customerId: string | null) => void;
  setApproval: (userId: string | null) => void;
  select: (lineId: string | null) => void;
  moveSelection: (delta: number) => void;
  load: (snapshot: CartSnapshot) => void;
  clear: () => void;
}

const snapshotOf = (s: CartSnapshot): CartSnapshot => ({
  lines: s.lines,
  cartDiscount: s.cartDiscount,
  customerId: s.customerId,
  discountApprovedBy: s.discountApprovedBy,
});

export const useCart = create<CartStore>((set, get) => ({
  ...emptyCart(),
  selectedId: null,
  add: (product, qty = 1) => {
    const { cart, lineId } = addProduct(snapshotOf(get()), product, qty);
    set({ ...cart, selectedId: lineId });
  },
  setQty: (lineId, qty) => {
    const cart = setLineQty(snapshotOf(get()), lineId, qty);
    set({ ...cart, selectedId: cart.lines.some((l) => l.id === lineId) ? lineId : (cart.lines.at(-1)?.id ?? null) });
  },
  remove: (lineId) => {
    const cart = removeLine(snapshotOf(get()), lineId);
    set({ ...cart, selectedId: cart.lines.at(-1)?.id ?? null });
  },
  setLineDiscount: (lineId, cents) =>
    set((s) =>
      tidyDiscounts({
        ...snapshotOf(s),
        lines: s.lines.map((l) => (l.id === lineId ? { ...l, discount: Math.max(0, Math.min(cents, l.unitPrice * l.qty)) } : l)),
      }),
    ),
  setCartDiscount: (cents) => set((s) => tidyDiscounts({ ...snapshotOf(s), cartDiscount: Math.max(0, cents) })),
  setCustomer: (customerId) => set({ customerId }),
  setApproval: (userId) => set({ discountApprovedBy: userId }),
  select: (lineId) => set({ selectedId: lineId }),
  moveSelection: (delta) => {
    const { lines, selectedId } = get();
    if (lines.length === 0) return;
    const idx = lines.findIndex((l) => l.id === selectedId);
    const next = Math.min(lines.length - 1, Math.max(0, (idx < 0 ? lines.length : idx) + delta));
    set({ selectedId: lines[next]!.id });
  },
  load: (snapshot) => set({ ...snapshot, selectedId: snapshot.lines.at(-1)?.id ?? null }),
  clear: () => set({ ...emptyCart(), selectedId: null }),
}));

export const getCartSnapshot = (): CartSnapshot => snapshotOf(useCart.getState());
