import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { LocalProduct, LocalSale } from '../../db/local.ts';
import { useT } from '../../i18n/index.ts';
import { htg, money, usd } from '../../lib/format.ts';
import { finePointer } from '../../lib/pointer.ts';
import { cartTotals, itemCount, useCart } from '../../pos/cart.ts';
import { htgToUsd } from '../../pos/payment.ts';
import { useApp } from '../../state/app.ts';
import { OfficeButton, PrinterButton, TopBar } from '../../ui/TopBar.tsx';
import { anyModalOpen, Button, cx } from '../../ui/kit.tsx';
import { DiscountDialog, QtyDialog } from './CartDialogs.tsx';
import { CustomerDialog } from './CustomerDialog.tsx';
import { PaymentDialog } from './PaymentDialog.tsx';
import { ReceiptDialog } from './Receipt.tsx';
import { RefundDialog } from './RefundDialog.tsx';
import { HeldDialog, holdCurrentCart, RecentSalesDialog } from './SalesDialogs.tsx';
import { Icon } from '../../ui/Icon.tsx';

type Dialog =
  | { kind: 'pay' }
  | { kind: 'discount'; lineId: string | null }
  | { kind: 'qty'; lineId: string }
  | { kind: 'customer' }
  | { kind: 'held' }
  | { kind: 'recent' }
  | { kind: 'refund' }
  | { kind: 'receipt'; sale: LocalSale };

/** "3*7501234567890" sells 3 of the scanned product. */
function parseScan(input: string): { qty: number; code: string } {
  const m = input.trim().match(/^(\d{1,5})\s*[*xX]\s*(.+)$/);
  return m && Number(m[1]) > 0 ? { qty: Number(m[1]), code: m[2]!.trim() } : { qty: 1, code: input.trim() };
}

const isTypingTarget = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

export function PosScreen() {
  const t = useT();
  const catalogue = useApp((s) => s.catalogue);
  const stock = useApp((s) => s.stock);
  const settings = useApp((s) => s.settings);
  const customers = useApp((s) => s.customers);
  const goto = useApp((s) => s.goto);
  const lock = useApp((s) => s.lock);
  const cart = useCart();
  const totals = useMemo(() => cartTotals(cart, settings.pricesIncludeTax), [cart, settings.pricesIncludeTax]);
  const customer = customers.find((c) => c.id === cart.customerId);

  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // Phones show one pane at a time: the catalogue (with the total at the bottom) or the cart.
  const [cartOpen, setCartOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const results = useMemo(() => {
    if (query.trim()) return catalogue.search(parseScan(query).code, { categoryId });
    if (categoryId) return catalogue.search('', { categoryId });
    return catalogue.quickKeys.length > 0 ? catalogue.quickKeys : catalogue.products.slice(0, 60);
  }, [catalogue, query, categoryId]);

  const focusSearch = () => {
    if (finePointer()) searchRef.current?.focus();
  };

  useEffect(() => {
    if (!dialog) focusSearch();
  }, [dialog]);

  // Small screens show a few lines of the cart: keep the one just scanned in view.
  const selectedRef = useRef<HTMLLIElement>(null);
  useEffect(() => selectedRef.current?.scrollIntoView({ block: 'nearest' }), [cart.selectedId, cart.lines, cartOpen]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  const addProduct = (product: LocalProduct, qty = 1) => {
    cart.add(product, qty);
    setQuery('');
    setNotice(null);
    focusSearch();
  };

  const onSearchEnter = () => {
    const raw = query.trim();
    if (!raw) return;
    const { qty, code } = parseScan(raw);
    const exact = catalogue.byCode(code);
    if (exact) return addProduct(exact, qty);
    const found = catalogue.search(code, { limit: 2 });
    if (found.length === 1) return addProduct(found[0]!, qty);
    if (found.length === 0) {
      setNotice(t('pos.notFound', { q: code }));
      setQuery('');
    }
  };

  const pay = () => {
    if (cart.lines.length > 0 && totals.total > 0) setDialog({ kind: 'pay' });
  };
  const hold = () => {
    setCartOpen(false);
    void holdCurrentCart();
  };

  // Register hotkeys (SPEC §6.1). Disabled while a dialog is open.
  const handlers = useRef({ pay, hold, setDialog, setQuery, focusSearch });
  handlers.current = { pay, hold, setDialog, setQuery, focusSearch };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (anyModalOpen()) return;
      const h = handlers.current;
      const { selectedId, setQty, lines, remove, moveSelection } = useCart.getState();
      const selected = lines.find((l) => l.id === selectedId);
      const inSearch = e.target === searchRef.current;
      const searchEmpty = !searchRef.current?.value;
      const fkeys: Record<string, () => void> = {
        F2: () => h.focusSearch(),
        F4: () => selected && h.setDialog({ kind: 'qty', lineId: selected.id }),
        F8: () => h.pay(),
        F9: () => h.hold(),
        F10: () => h.setDialog({ kind: 'held' }),
      };
      if (fkeys[e.key]) {
        e.preventDefault();
        if (e.key === 'F2') searchRef.current?.focus();
        else fkeys[e.key]!();
        return;
      }
      if (isTypingTarget(e.target) && !(inSearch && searchEmpty)) return;
      if (e.key === 'Delete' && selected) {
        e.preventDefault();
        remove(selected.id);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        moveSelection(e.key === 'ArrowUp' ? -1 : 1);
      } else if ((e.key === '+' || e.key === '-') && selected) {
        e.preventDefault();
        setQty(selected.id, selected.qty + (e.key === '+' ? 1 : -1));
      } else if (!isTypingTarget(e.target) && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // A scanner (or a key) typed while focus was elsewhere: send it to the search box. It must be
        // on screen before this key arrives in it (phones: the cart may be covering it).
        if (!searchRef.current?.offsetParent) flushSync(() => setCartOpen(false));
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const onSearchKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      onSearchEnter();
    } else if (e.key === 'Escape') {
      setQuery('');
    }
  };

  return (
    <div className="flex h-full flex-col">
      <TopBar>
        <PrinterButton />
        <OfficeButton />
        <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'recent' })}>
          <Icon name="receipt" className="lg:hidden" /> {t('pos.recentSales')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'refund' })}>
          <Icon name="rotate-left" /> {t('refund.open')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={cart.lines.length > 0}
          title={cart.lines.length > 0 ? t('pos.closeNeedsEmptyCart') : undefined}
          onClick={() => goto('close-session')}
        >
          <Icon name="cash-register" className="lg:hidden" /> {t('pos.closeSession')}
        </Button>
        <Button size="sm" variant="ghost" onClick={lock}>
          <Icon name="lock" /> {t('pos.lock')}
        </Button>
      </TopBar>

      <div className="flex min-h-0 flex-1">
        {/* ------------------------------------------------ catalogue */}
        <section className={cx('min-w-0 flex-1 flex-col gap-2 p-2 sm:gap-3 sm:p-3 short:gap-2 short:p-2 split:flex', cartOpen ? 'hidden' : 'flex')}>
          <div className="relative">
            <input
              ref={searchRef}
              data-testid="pos-search"
              className="h-12 w-full rounded-2xl border-2 border-slate-300 bg-white px-4 text-lg outline-none focus:border-brand-500 lg:h-14 lg:text-xl short:h-10"
              enterKeyHint="search"
              placeholder={t('pos.searchPlaceholder')}
              value={query}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKey}
            />
            {notice && (
              <div className="absolute inset-x-0 top-full z-10 mt-1 rounded-xl bg-rose-600 px-4 py-2 font-medium text-white shadow-lg">{notice}</div>
            )}
          </div>

          {catalogue.categories.length > 0 && (
            <div className="flex shrink-0 gap-2 overflow-x-auto pb-1">
              {[{ id: null, name: query ? t('pos.allProducts') : t('pos.quickKeys') }, ...catalogue.categories].map((c) => (
                <button
                  key={c.id ?? 'all'}
                  type="button"
                  onClick={() => setCategoryId(c.id)}
                  className={cx(
                    'shrink-0 rounded-full px-4 py-2 text-sm font-semibold pointer-coarse:min-h-11 short:min-h-9 short:py-1',
                    categoryId === c.id ? 'bg-brand-800 text-white' : 'bg-white text-slate-700 hover:bg-slate-200',
                  )}
                >
                  {c.name}
                </button>
              ))}
            </div>
          )}

          <div className="grid flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(8.25rem,1fr))] gap-2 overflow-y-auto overscroll-contain pb-2 lg:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))]">
            {results.map((p) => {
              const qty = stock.get(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => addProduct(p, parseScan(query).qty)}
                  className="flex min-h-24 min-w-0 flex-col justify-between rounded-2xl border border-slate-200 bg-white p-3 text-left shadow-sm hover:border-brand-400 active:scale-[0.98]"
                >
                  <span className="line-clamp-2 break-words font-semibold leading-snug text-slate-900">{p.name}</span>
                  <span className="mt-2 flex flex-wrap items-baseline justify-between gap-x-1">
                    <span className="font-mono text-lg font-bold text-brand-700">{money(p.salePrice)}</span>
                    {qty !== undefined && (
                      <span className={cx('text-xs', qty <= 0 ? 'font-semibold text-rose-600' : qty <= p.minStock ? 'text-amber-600' : 'text-slate-400')}>
                        {qty <= 0 ? t('pos.outOfStock') : t('pos.stock', { qty })}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="hidden text-center text-xs text-slate-400 lg:block pointer-coarse:hidden short:hidden">{t('pos.shortcuts')}</div>
        </section>

        {/* ------------------------------------------------ cart */}
        <aside
          className={cx(
            'w-full shrink-0 flex-col bg-white split:flex split:w-80 split:border-l split:border-slate-200 lg:split:w-[22rem] xl:split:w-[26rem] short:overflow-y-auto',
            cartOpen ? 'flex' : 'hidden',
          )}
        >
          <div className="flex shrink-0 items-center border-b border-slate-200 split:hidden">
            <Button variant="ghost" className="rounded-none text-brand-700" onClick={() => setCartOpen(false)}>
              <Icon name="arrow-left" /> {t('pos.backToProducts')}
            </Button>
          </div>
          <button
            type="button"
            onClick={() => setDialog({ kind: 'customer' })}
            className="flex shrink-0 items-center gap-2 border-b border-slate-200 px-4 py-3 text-left hover:bg-slate-50 short:py-2"
          >
            <span className="text-sm text-slate-500">{t('pos.customer')}:</span>
            <span className="flex-1 truncate font-semibold">{customer?.name ?? t('pos.walkIn')}</span>
            <span className="text-slate-400">›</span>
          </button>

          <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain short:flex-none short:overflow-visible" data-testid="cart-lines">
            {cart.lines.length === 0 && <li className="p-8 text-center text-slate-400 short:p-4">{t('pos.emptyCart')}</li>}
            {cart.lines.map((line) => {
              const selected = line.id === cart.selectedId;
              const amount = line.unitPrice * line.qty - line.discount;
              return (
                <li key={line.id} ref={selected ? selectedRef : undefined} className={cx('border-b border-slate-100 short:scroll-mb-16', selected && 'bg-brand-50')}>
                  <button type="button" className="flex w-full items-start gap-2 px-4 py-2.5 text-left" onClick={() => cart.select(line.id)}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{line.name}</span>
                      <span className="text-sm text-slate-500">
                        {line.qty} × {money(line.unitPrice)}
                        {line.discount > 0 && <span className="text-emerald-700"> · −{money(line.discount)}</span>}
                      </span>
                    </span>
                    <span className="font-mono font-semibold">{money(amount)}</span>
                  </button>
                  {selected && (
                    <div className="flex flex-wrap items-center gap-1 px-4 pb-3 [&>button]:px-2 xl:gap-2">
                      <Button size="sm" aria-label="-" className="min-w-10 pointer-coarse:min-w-11" onClick={() => cart.setQty(line.id, line.qty - 1)}>
                        −
                      </Button>
                      <button
                        type="button"
                        className="h-9 min-w-12 rounded-lg border border-slate-300 bg-white px-2 font-mono font-semibold pointer-coarse:h-11"
                        onClick={() => setDialog({ kind: 'qty', lineId: line.id })}
                      >
                        {line.qty}
                      </button>
                      <Button size="sm" aria-label="+" className="min-w-10 pointer-coarse:min-w-11" onClick={() => cart.setQty(line.id, line.qty + 1)}>
                        +
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'discount', lineId: line.id })}>
                        % {t('pos.discount')}
                      </Button>
                      <Button size="sm" variant="ghost" className="ml-auto text-rose-700" onClick={() => cart.remove(line.id)}>
                        {t('pos.remove')}
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          <dl className="shrink-0 space-y-1 border-t border-slate-200 px-4 py-3 text-sm short:mt-auto short:space-y-0 short:py-2">
            <div className="flex justify-between">
              <dt>
                {t('pos.subtotal')} · {t('pos.items', { n: itemCount(cart) })}
              </dt>
              <dd className="font-mono">{money(totals.subtotal)}</dd>
            </div>
            {totals.discount > 0 && (
              <div className="flex justify-between text-emerald-700">
                <dt>{t('pos.discount')}</dt>
                <dd className="font-mono">−{money(totals.discount)}</dd>
              </div>
            )}
            <div className="flex justify-between text-slate-500">
              <dt>{settings.pricesIncludeTax ? t('pos.taxIncluded') : t('pos.tax')}</dt>
              <dd className="font-mono">{money(totals.tax)}</dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 pt-1">
              <dt className="text-lg font-bold">{t('pos.total')}</dt>
              <dd className="ml-auto font-mono text-2xl font-bold xl:text-3xl" data-testid="cart-total">
                {htg(totals.total)}
              </dd>
            </div>
            {settings.usdEnabled && totals.total > 0 && (
              <div className="text-right text-xs text-slate-500">≈ {usd(htgToUsd(totals.total, settings.usdRate))}</div>
            )}
          </dl>

          <div className="grid shrink-0 grid-cols-3 gap-2 px-4 pb-2 [&>button]:h-11 [&>button]:px-1 [&>button]:leading-tight max-[22rem]:[&>button]:text-xs">
            <Button size="sm" disabled={cart.lines.length === 0} onClick={() => setDialog({ kind: 'discount', lineId: null })}>
              % {t('pos.cartDiscount')}
            </Button>
            <Button size="sm" disabled={cart.lines.length === 0} onClick={hold}>
              {t('pos.hold')} <kbd className="text-xs opacity-60 max-xl:hidden pointer-coarse:hidden">F9</kbd>
            </Button>
            <Button size="sm" onClick={() => setDialog({ kind: 'held' })}>
              {t('pos.held')} <kbd className="text-xs opacity-60 max-xl:hidden pointer-coarse:hidden">F10</kbd>
            </Button>
          </div>
          <div className="shrink-0 bg-white px-4 pb-4 short:sticky short:bottom-0 short:pb-2">
            <Button variant="pay" size="lg" className="w-full px-2 max-xl:text-lg short:h-12" disabled={cart.lines.length === 0 || totals.total <= 0} onClick={pay}>
              {t('pos.pay')} · {htg(totals.total)} <kbd className="text-sm opacity-70 max-lg:hidden pointer-coarse:hidden">F8</kbd>
            </Button>
          </div>
        </aside>
      </div>

      {/* ------------------------------------------------ phones: what is in the cart, and pay */}
      {!cartOpen && (
        <div className="flex shrink-0 items-center gap-2 border-t border-slate-200 bg-white p-2 short:py-1 split:hidden">
          <button
            type="button"
            className="flex min-h-12 min-w-0 flex-1 items-center gap-4 rounded-xl px-2 text-left hover:bg-slate-100 short:min-h-10"
            onClick={() => setCartOpen(true)}
            data-testid="open-cart"
          >
            <span className="relative text-2xl text-brand-700">
              <Icon name="cart-shopping" />
              {cart.lines.length > 0 && (
                <span className="absolute -right-2.5 -top-2 min-w-5 rounded-full bg-accent-600 px-1 text-center text-xs font-bold leading-5 text-white">{itemCount(cart)}</span>
              )}
            </span>
            <span className="min-w-0">
              <span className="block text-xs text-slate-500">{t('pos.viewCart')}</span>
              <span className="block truncate font-mono text-lg font-bold leading-tight">{htg(totals.total)}</span>
            </span>
          </button>
          <Button variant="pay" className="px-6 text-lg short:h-10" disabled={cart.lines.length === 0 || totals.total <= 0} onClick={pay}>
            {t('pos.pay')}
          </Button>
        </div>
      )}

      {dialog?.kind === 'pay' && (
        <PaymentDialog
          onClose={() => setDialog(null)}
          onCompleted={(sale) => {
            setCartOpen(false);
            setDialog({ kind: 'receipt', sale });
          }}
        />
      )}
      {dialog?.kind === 'receipt' && <ReceiptDialog sale={dialog.sale} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'discount' && <DiscountDialog lineId={dialog.lineId} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'qty' && <QtyDialog lineId={dialog.lineId} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'customer' && <CustomerDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'held' && <HeldDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'recent' && <RecentSalesDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'refund' && <RefundDialog onClose={() => setDialog(null)} />}
    </div>
  );
}
