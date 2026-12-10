import { can, type PaymentMethod } from '@mdmarket/shared';
import { useEffect, useRef, useState } from 'react';
import type { LocalRefund } from '../../db/local.ts';
import { useT } from '../../i18n/index.ts';
import { errorText } from '../../lib/error-text.ts';
import { formatDateTime, htg, money } from '../../lib/format.ts';
import {
  type Actor,
  createRefund,
  findSaleForRefund,
  planRefund,
  type RefundableSale,
} from '../../pos/operations.ts';
import { paymentLabelKey, refundTicket } from '../../pos/tickets.ts';
import { useApp } from '../../state/app.ts';
import { Alert, Button, cx, Field, Modal, TextInput } from '../../ui/kit.tsx';
import { autoPrintTicket, printTicket } from '../../ui/printing.ts';
import { TicketPreview } from '../../ui/ticket.tsx';
import { ApprovalDialog } from './ApprovalDialog.tsx';
import { useTicketContext } from './Receipt.tsx';
import { Icon } from '../../ui/Icon.tsx';

const METHODS: PaymentMethod[] = ['cash', 'card', 'mobile', 'credit'];

/**
 * Refund at the register (SPEC §6.5): find the sale by its receipt number (or start from one),
 * choose quantities, a manager approves, a slip prints. Works offline for this register's sales.
 */
export function RefundDialog({ initialNumber, onClose }: { initialNumber?: string; onClose: () => void }) {
  const t = useT();
  const { db, api, session, engine, refreshStock } = useApp.getState();
  const online = useApp((s) => s.sync.online);
  const user = useApp((s) => s.user)!;
  const ticketCtx = useTicketContext();

  const [number, setNumber] = useState(initialNumber ?? '');
  const [sale, setSale] = useState<RefundableSale | null>(null);
  const [searching, setSearching] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [restock, setRestock] = useState(true);
  const [reason, setReason] = useState('');
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<LocalRefund | null>(null);

  const find = async (value = number) => {
    setError(null);
    setNotFound(false);
    setSearching(true);
    try {
      const found = await findSaleForRefund(db, api, value, online);
      setSale(found);
      setNotFound(!found);
      setQty({});
      setMethod('cash');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSearching(false);
    }
  };

  // Started from "recent sales": look it up straight away.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once, on open
  useEffect(() => {
    if (initialNumber) void find(initialNumber);
  }, []);

  const plan = sale ? planRefund(sale, qty) : null;
  const leftToRefund = sale ? sale.items.some((i) => i.qty > i.refundedQty) : false;
  const canSubmit =
    !!sale && sale.status === 'completed' && !!plan && plan.lines.length > 0 && plan.exceeded.length === 0 && reason.trim().length >= 3;

  // A second click before the first one is done would hand the money back twice.
  const running = useRef(false);
  const run = async (approver: Actor) => {
    if (!sale || running.current) return;
    running.current = true;
    setApproving(false);
    setError(null);
    try {
      const refund = await createRefund(db, { sale, quantities: qty, method, restock, reason, approver, session });
      setDone(refund);
      void refreshStock();
      void engine?.syncNow();
      void autoPrintTicket(refundTicket(refund, ticketCtx));
    } catch (err) {
      setError(errorText(err));
    } finally {
      running.current = false;
    }
  };

  const submit = () => {
    if (!canSubmit) return;
    if (can(user.role, 'sale.refund')) void run(user);
    else setApproving(true);
  };

  if (done) {
    const ticket = refundTicket(done, ticketCtx);
    return (
      <Modal
        title={t('refund.done')}
        onClose={onClose}
        onEnter={onClose}
        footer={
          <>
            <Button onClick={() => void printTicket(ticket)}><Icon name="print" /> {t('receipt.print')}</Button>
            <Button variant="primary" autoFocus onClick={onClose}>
              {t('common.close')}
            </Button>
          </>
        }
      >
        <div className="mb-4 rounded-2xl bg-amber-50 p-4 text-center text-amber-900">
          <div className="text-sm uppercase tracking-wide">
            {t('refund.giveBack')} · {t(paymentLabelKey(done.method))}
          </div>
          <div className="break-words font-mono text-3xl font-bold sm:text-4xl">{htg(done.amount)}</div>
        </div>
        <TicketPreview ticket={ticket} />
      </Modal>
    );
  }

  return (
    <>
      <Modal
        wide
        title={t('refund.title')}
        onClose={onClose}
        footer={
          sale && (
            <>
              <span className="mr-auto text-lg">
                {t('refund.amount')}: <strong className="font-mono">{htg(plan?.amount ?? 0)}</strong>
              </span>
              <Button onClick={onClose}>{t('common.cancel')}</Button>
              <Button variant="danger" disabled={!canSubmit} onClick={submit}>
                {t('refund.confirm')}
              </Button>
            </>
          )
        }
      >
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void find();
          }}
        >
          <div className="flex-1">
            <Field label={t('refund.lookup')} hint={online ? t('refund.lookupHint') : t('refund.offline')}>
              <TextInput
                autoFocus={!initialNumber}
                className="font-mono uppercase"
                value={number}
                maxLength={40}
                onChange={(e) => setNumber(e.target.value)}
                aria-label={t('refund.lookup')}
              />
            </Field>
          </div>
          <Button type="submit" variant="primary" className="mb-5 h-12" disabled={searching || number.trim().length < 3}>
            {t('refund.find')}
          </Button>
        </form>

        {notFound && <Alert tone="warn">{t('refund.notFound')}</Alert>}

        {sale && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm">
              <span className="font-mono font-semibold">{sale.number}</span>
              <span>{formatDateTime(sale.createdAt, ticketCtx.settings.timezone)}</span>
              {sale.customerName && <span><Icon name="user" /> {sale.customerName}</span>}
              <span className="ml-auto font-mono">{htg(sale.total)}</span>
            </div>
            {sale.source === 'local' && online && <Alert tone="info">{t('refund.localSource')}</Alert>}
            {sale.status !== 'completed' && <Alert>{t('refund.voided')}</Alert>}
            {sale.status === 'completed' && !leftToRefund && <Alert tone="warn">{t('refund.noneLeft')}</Alert>}

            {sale.status === 'completed' && leftToRefund && (
              <>
                <div className="card-table -mx-4 sm:mx-0"><table className="w-full text-left">
                  <thead className="text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2">{t('office.product.name')}</th>
                      <th className="py-2 text-right">{t('refund.sold')}</th>
                      <th className="py-2 text-right">{t('refund.already')}</th>
                      <th className="py-2 text-center">{t('refund.qty')}</th>
                      <th className="py-2 text-right">{t('refund.amount')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sale.items.map((item) => {
                      const left = item.qty - item.refundedQty;
                      const value = qty[item.saleItemId] ?? 0;
                      const line = plan?.lines.find((l) => l.saleItemId === item.saleItemId);
                      const set = (n: number) => setQty({ ...qty, [item.saleItemId]: Math.max(0, Math.min(left, n)) });
                      return (
                        <tr key={item.saleItemId} className={cx(left === 0 && 'opacity-40')}>
                          <td className="py-2 pr-2">
                            <div className="font-medium">{item.name}</div>
                            <div className="font-mono text-xs text-slate-500">{money(item.unitPrice)}</div>
                          </td>
                          <td data-label={t('refund.sold')} className="py-2 text-right font-mono">{item.qty}</td>
                          <td data-label={t('refund.already')} className="py-2 text-right font-mono">{item.refundedQty || '—'}</td>
                          <td data-label={t('refund.qty')} className="py-2">
                            <div className="flex items-center justify-center gap-1">
                              <Button size="sm" aria-label="-" disabled={value === 0} onClick={() => set(value - 1)}>
                                −
                              </Button>
                              <span className="w-10 text-center font-mono text-lg" aria-label={`${t('refund.qty')} ${item.name}`}>
                                {value}
                              </span>
                              <Button size="sm" aria-label="+" disabled={value >= left} onClick={() => set(value + 1)}>
                                +
                              </Button>
                              <Button size="sm" variant="ghost" disabled={left === 0} onClick={() => set(left)}>
                                {t('refund.all')}
                              </Button>
                            </div>
                          </td>
                          <td data-label={t('refund.amount')} className="py-2 text-right font-mono">{line ? money(line.amount) : ''}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table></div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <Field label={t('refund.method')} hint={method === 'credit' ? t('refund.creditHint') : undefined}>
                    <div className="flex flex-wrap gap-2">
                      {METHODS.filter((m) => m !== 'credit' || sale.customerId).map((m) => (
                        <Button key={m} size="sm" variant={m === method ? 'primary' : 'secondary'} onClick={() => setMethod(m)}>
                          {t(paymentLabelKey(m))}
                        </Button>
                      ))}
                    </div>
                  </Field>
                  <Field label={t('refund.reason')}>
                    <TextInput value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} aria-label={t('refund.reason')} />
                  </Field>
                </div>
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input type="checkbox" className="h-5 w-5" checked={restock} onChange={(e) => setRestock(e.target.checked)} />
                  {t('refund.restock')}
                </label>
              </>
            )}
          </div>
        )}
        {error && (
          <div className="mt-3">
            <Alert>{error}</Alert>
          </div>
        )}
      </Modal>
      {approving && sale && (
        <ApprovalDialog
          permission="sale.refund"
          reason={`${t('refund.title')} · ${sale.number} · ${htg(plan?.amount ?? 0)}`}
          onCancel={() => setApproving(false)}
          onApproved={(approver) => void run(approver)}
        />
      )}
    </>
  );
}
