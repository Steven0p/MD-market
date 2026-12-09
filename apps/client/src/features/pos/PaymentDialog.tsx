import type { Currency, PaymentMethod } from '@mdmarket/shared';
import { useEffect, useState } from 'react';
import type { LocalSale } from '../../db/local.ts';
import { type MessageKey, useT } from '../../i18n/index.ts';
import { htg, money, usd } from '../../lib/format.ts';
import { cartTotals, discountNeedsApproval, getCartSnapshot, useCart } from '../../pos/cart.ts';
import { CheckoutError, completeSale, customerBalance } from '../../pos/operations.ts';
import {
  htgToUsd,
  makePayment,
  type PaymentEntry,
  quickCashAmounts,
  summarizePayments,
  usdQuickAmounts,
} from '../../pos/payment.ts';
import { useApp } from '../../state/app.ts';
import { Alert, Button, cx, Modal, MoneyInput, TextInput } from '../../ui/kit.tsx';
import { autoPrintTicket } from '../../ui/printing.ts';
import { ApprovalDialog } from './ApprovalDialog.tsx';
import { buildSaleTicket, paymentLabelKey, useTicketContext } from './Receipt.tsx';
import { Icon } from '../../ui/Icon.tsx';

type Tender = 'cash' | 'cashUsd' | 'card' | 'mobile' | 'credit';
const TENDERS: Record<Tender, { method: PaymentMethod; currency: Currency; label: MessageKey }> = {
  cash: { method: 'cash', currency: 'HTG', label: 'pay.method.cash' },
  cashUsd: { method: 'cash', currency: 'USD', label: 'pay.method.cashUsd' },
  card: { method: 'card', currency: 'HTG', label: 'pay.method.card' },
  mobile: { method: 'mobile', currency: 'HTG', label: 'pay.method.mobile' },
  credit: { method: 'credit', currency: 'HTG', label: 'pay.method.credit' },
};

export function PaymentDialog({ onClose, onCompleted }: { onClose: () => void; onCompleted: (sale: LocalSale) => void }) {
  const t = useT();
  const ticketCtx = useTicketContext();
  const db = useApp((s) => s.db);
  const user = useApp((s) => s.user)!;
  const settings = useApp((s) => s.settings);
  const session = useApp((s) => s.session)!;
  const device = useApp((s) => s.device)!;
  const customers = useApp((s) => s.customers);
  const engine = useApp((s) => s.engine);
  const refreshStock = useApp((s) => s.refreshStock);
  const cart = useCart();
  const setApproval = useCart((s) => s.setApproval);

  const totals = cartTotals(cart, settings.pricesIncludeTax);
  const customer = cart.customerId ? customers.find((c) => c.id === cart.customerId) : undefined;
  const [payments, setPayments] = useState<PaymentEntry[]>([]);
  const [tender, setTender] = useState<Tender>('cash');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);

  const summary = summarizePayments(totals.total, payments, Boolean(customer));
  const isUsd = TENDERS[tender].currency === 'USD';
  const remainingIn = isUsd ? htgToUsd(summary.remaining, settings.usdRate) : summary.remaining;
  const [amount, setAmount] = useState<number | null>(remainingIn);
  useEffect(() => setAmount(remainingIn), [tender, remainingIn]);

  useEffect(() => {
    if (customer) void customerBalance(db, customer).then(setBalance);
  }, [db, customer]);

  const needsApproval =
    !cart.discountApprovedBy && discountNeedsApproval(totals, user.role, settings.cashierMaxDiscountPct);
  if (needsApproval) {
    return (
      <ApprovalDialog
        permission="sale.discount.unlimited"
        reason={t('discount.needsApproval', { pct: settings.cashierMaxDiscountPct })}
        onCancel={onClose}
        onApproved={(approver) => setApproval(approver.id)}
      />
    );
  }

  const finish = async (list: PaymentEntry[]) => {
    setBusy(true);
    setError(null);
    try {
      const sale = await completeSale(db, {
        cart: getCartSnapshot(),
        payments: list,
        settings,
        session,
        actor: user,
        device,
        customerName: customer?.name ?? null,
      });
      useCart.getState().clear();
      void refreshStock();
      void engine?.syncNow();
      // Thermal printer: receipt (and drawer kick for cash) right away; otherwise the cashier clicks Print.
      void autoPrintTicket(buildSaleTicket(sale, ticketCtx));
      onCompleted(sale);
    } catch (err) {
      setError(err instanceof CheckoutError ? err.message : `${t('common.error')}: ${(err as Error).message}`);
      setBusy(false);
    }
  };

  const add = (value = amount) => {
    if (busy || value === null || value <= 0) return;
    const def = TENDERS[tender];
    const next = [...payments, makePayment(def.method, def.currency, value, settings.usdRate, reference.trim())];
    setPayments(next);
    setReference('');
    // Exact or over-paid in cash: finish right away (one Enter for the usual sale).
    if (summarizePayments(totals.total, next, Boolean(customer)).canComplete) void finish(next);
  };

  const creditTotal =
    payments.filter((p) => p.method === 'credit').reduce((a, p) => a + p.amountBase, 0) + (tender === 'credit' ? (amount ?? 0) : 0);
  const overLimit = customer && balance !== null && creditTotal > 0 && balance + creditTotal > customer.creditLimit;
  const quick = tender === 'cash' ? quickCashAmounts(summary.remaining) : tender === 'cashUsd' ? usdQuickAmounts(remainingIn) : [];
  const tenders = (Object.keys(TENDERS) as Tender[]).filter((k) => k !== 'cashUsd' || settings.usdEnabled);

  return (
    <Modal
      wide
      title={t('pay.title')}
      onClose={busy ? undefined : onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="pay" size="lg" disabled={busy || !summary.canComplete} onClick={() => void finish(payments)}>
            {t('pay.confirm')}
          </Button>
        </>
      }
    >
      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-4">
          <div className="rounded-2xl bg-slate-900 p-4 text-white">
            <div className="text-sm uppercase tracking-wide text-slate-400">{t('pay.due')}</div>
            <div className="font-mono text-4xl font-bold">{htg(totals.total)}</div>
            {settings.usdEnabled && (
              <div className="mt-1 text-sm text-slate-300">
                ≈ {usd(htgToUsd(totals.total, settings.usdRate))} · {t('pay.rate', { rate: settings.usdRate })}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            {tenders.map((k) => (
              <Button
                key={k}
                variant={tender === k ? 'primary' : 'secondary'}
                disabled={k === 'credit' && !customer}
                title={k === 'credit' && !customer ? t('pay.creditNeedsCustomer') : undefined}
                onClick={() => setTender(k)}
              >
                {t(TENDERS[k].label)}
              </Button>
            ))}
          </div>

          <div>
            <div className="mb-1 text-sm font-medium text-slate-700">
              {t('pay.amount')} · {t(TENDERS[tender].label)}
            </div>
            <MoneyInput key={tender} value={amount} onChange={setAmount} autoFocus suffix={TENDERS[tender].currency} onEnter={() => add()} />
            {isUsd && amount !== null && (
              <div className="mt-1 text-right text-sm text-slate-500">{t('pay.equivalent', { amount: money(Math.round(amount * settings.usdRate)) })}</div>
            )}
          </div>

          {quick.length > 0 && (
            <div className="grid grid-cols-4 gap-2">
              {quick.map((q, i) => (
                <Button key={q} variant={i === 0 ? 'pay' : 'secondary'} disabled={busy} onClick={() => add(q)}>
                  {i === 0 ? t('pay.exact') : money(q).replace(/\.00$/, '')}
                </Button>
              ))}
            </div>
          )}

          {(tender === 'card' || tender === 'mobile') && (
            <TextInput placeholder={t('pay.reference')} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} />
          )}

          <Button className="w-full" disabled={busy || amount === null || amount <= 0} onClick={() => add()}>
            {t('pay.add')}
          </Button>
        </div>

        <div className="flex flex-col gap-4">
          <div>
            <div className="mb-2 text-sm font-medium text-slate-700">{t('pay.payments')}</div>
            {payments.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-400">—</div>
            ) : (
              <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {payments.map((p) => (
                  <li key={p.id} className="flex items-center gap-2 px-3 py-2">
                    <span className="flex-1">
                      {t(paymentLabelKey(p.method, p.currency))}
                      {p.reference && <span className="text-xs text-slate-500"> #{p.reference}</span>}
                    </span>
                    <span className="font-mono">
                      {money(p.amount)} {p.currency}
                    </span>
                    <button
                      type="button"
                      aria-label={t('pos.remove')}
                      className="rounded p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      onClick={() => setPayments(payments.filter((x) => x.id !== p.id))}
                    >
                      <Icon name="xmark" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <dl className="space-y-1 text-lg">
            <div className="flex justify-between">
              <dt>{t('pay.paid')}</dt>
              <dd className="font-mono">{htg(summary.paidBase)}</dd>
            </div>
            <div className={cx('flex justify-between', summary.remaining > 0 && 'font-semibold text-rose-700')}>
              <dt>{t('pay.remaining')}</dt>
              <dd className="font-mono">{htg(summary.remaining)}</dd>
            </div>
            <div className="flex justify-between rounded-xl bg-emerald-50 px-3 py-2 text-2xl font-bold text-emerald-800">
              <dt>{t('pay.change')}</dt>
              <dd className="font-mono">{htg(summary.change)}</dd>
            </div>
          </dl>

          {summary.problem && <Alert>{t(`pay.${summary.problem}`)}</Alert>}
          {overLimit && <Alert tone="warn">{t('pay.creditLimit', { limit: money(customer?.creditLimit ?? 0) })}</Alert>}
          {error && <Alert>{error}</Alert>}
        </div>
      </div>
    </Modal>
  );
}
