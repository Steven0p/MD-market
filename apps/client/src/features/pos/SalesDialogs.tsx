import { can } from '@mdmarket/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import type { LocalSale } from '../../db/local.ts';
import { useT } from '../../i18n/index.ts';
import { errorText } from '../../lib/error-text.ts';
import { formatTime, htg } from '../../lib/format.ts';
import { cartTotals, getCartSnapshot, itemCount, useCart } from '../../pos/cart.ts';
import { type Actor, holdCart, listHeld, refundsOf, takeHeld, voidSale } from '../../pos/operations.ts';
import { paymentLabelKey } from '../../pos/tickets.ts';
import { dropMissingCustomer, useApp } from '../../state/app.ts';
import { Alert, Button, cx, Field, Modal, TextInput } from '../../ui/kit.tsx';
import { printTicket } from '../../ui/printing.ts';
import { ApprovalDialog } from './ApprovalDialog.tsx';
import { buildSaleTicket, ReceiptView, useTicketContext } from './Receipt.tsx';
import { ReceiptSend } from './ReceiptSend.tsx';
import { RefundDialog } from './RefundDialog.tsx';
import { Icon } from '../../ui/Icon.tsx';

/** Puts the current cart aside (F9). Returns false when there is nothing to hold. */
export async function holdCurrentCart(): Promise<boolean> {
  const { db, user, customers } = useApp.getState();
  const cart = getCartSnapshot();
  if (!user || cart.lines.length === 0) return false;
  const customer = customers.find((c) => c.id === cart.customerId);
  const label = customer?.name ?? cart.lines[0]!.name;
  await holdCart(db, cart, user, label);
  useCart.getState().clear();
  return true;
}

/** F10: carts put aside on this register, oldest first. */
export function HeldDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const db = useApp((s) => s.db);
  const settings = useApp((s) => s.settings);
  const held = useLiveQuery(() => listHeld(db), [db]);

  const resume = async (id: string) => {
    await holdCurrentCart();
    const entry = await takeHeld(db, id);
    if (entry) useCart.getState().load(entry.cart);
    dropMissingCustomer();
    onClose();
  };

  return (
    <Modal title={t('held.title')} onClose={onClose}>
      {held?.length === 0 && <p className="py-6 text-center text-slate-400">{t('held.empty')}</p>}
      <ul className="divide-y divide-slate-100">
        {held?.map((h) => (
          <li key={h.id} className="flex items-center gap-3 py-3">
            <div className="flex-1">
              <div className="font-semibold">{h.label}</div>
              <div className="text-sm text-slate-500">
                {formatTime(h.createdAt, settings.timezone)} · {t('pos.items', { n: itemCount(h.cart) })} ·{' '}
                {htg(cartTotals(h.cart, settings.pricesIncludeTax).total)}
              </div>
            </div>
            <Button size="sm" variant="ghost" onClick={() => void db.held.delete(h.id)}>
              {t('held.delete')}
            </Button>
            <Button size="sm" variant="primary" onClick={() => void resume(h.id)}>
              {t('held.resume')}
            </Button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

/** Sales of the open session: reprint, void with a manager (SPEC §6.4). */
export function RecentSalesDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const ticketCtx = useTicketContext();
  const db = useApp((s) => s.db);
  const session = useApp((s) => s.session);
  const user = useApp((s) => s.user)!;
  const settings = useApp((s) => s.settings);
  const engine = useApp((s) => s.engine);
  const refreshStock = useApp((s) => s.refreshStock);
  const sales = useLiveQuery(
    async (): Promise<LocalSale[]> => (session ? db.sales.where('sessionId').equals(session.id).reverse().sortBy('createdAt') : []),
    [db, session],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const selected: LocalSale | undefined = sales?.find((s) => s.id === selectedId) ?? sales?.[0];
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refunding, setRefunding] = useState(false);
  const refunds = useLiveQuery(() => (selected ? refundsOf(db, selected.id) : []), [db, selected?.id]);
  const hasRefunds = (refunds?.length ?? 0) > 0;

  const doVoid = async (approver: Actor) => {
    if (!selected) return;
    setApproving(false);
    try {
      await voidSale(db, selected, approver, reason.trim());
      setVoiding(false);
      setReason('');
      void refreshStock();
      void engine?.syncNow();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const startVoid = () => {
    if (reason.trim().length < 3) return;
    if (can(user.role, 'sale.void')) void doVoid(user);
    else setApproving(true);
  };

  const syncTone = { pending: 'bg-slate-100 text-slate-600', done: 'bg-emerald-100 text-emerald-800', conflict: 'bg-amber-100 text-amber-900' };

  return (
    <>
      <Modal wide title={t('recent.title')} onClose={onClose}>
        {sales?.length === 0 ? (
          <p className="py-6 text-center text-slate-400">{t('recent.empty')}</p>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_300px]">
            <ul className="max-h-[34vh] divide-y max-md:rounded-xl max-md:border max-md:border-slate-200 md:max-h-[65vh] divide-slate-100 overflow-y-auto">
              {sales?.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(s.id);
                      setVoiding(false);
                      setError(null);
                    }}
                    className={cx('flex w-full flex-wrap items-center gap-x-3 px-2 py-2.5 text-left hover:bg-slate-50', s.id === selected?.id && 'bg-brand-50')}
                  >
                    <span className="min-w-32 flex-1">
                      <span className={cx('block font-mono font-semibold', s.status === 'voided' && 'line-through opacity-60')}>{s.number}</span>
                      <span className="text-sm text-slate-500">
                        {formatTime(s.createdAt, settings.timezone)} · {s.userName}
                        {s.customerName && ` · ${s.customerName}`}
                      </span>
                    </span>
                    {s.status === 'voided' && <span className="rounded-full bg-rose-100 px-2 text-xs font-medium text-rose-800">{t('recent.voided')}</span>}
                    <span className={cx('rounded-full px-2 text-xs font-medium', syncTone[s.syncStatus])}>{t(`sync.status.${s.syncStatus}`)}</span>
                    <span className="ml-auto min-w-28 whitespace-nowrap text-right font-mono">{htg(s.body.totals.total)}</span>
                  </button>
                </li>
              ))}
            </ul>

            {selected && (
              <div className="space-y-3">
                <div className="overflow-y-auto rounded-lg md:max-h-[45vh] border border-slate-200 p-3">
                  <ReceiptView sale={selected} />
                </div>
                <div className="flex gap-2">
                  <Button className="flex-1" onClick={() => void printTicket({ ...buildSaleTicket(selected, ticketCtx), openDrawer: false })}>
                    <Icon name="print" /> {t('recent.reprint')}
                  </Button>
                  <Button className="flex-1" variant={sending ? 'primary' : 'secondary'} aria-expanded={sending} onClick={() => setSending((v) => !v)}>
                    <Icon name="paper-plane" /> {t('receipt.send')}
                  </Button>
                </div>
                {sending && <ReceiptSend key={selected.id} sale={selected} ticket={buildSaleTicket(selected, ticketCtx)} />}
                {selected.status === 'completed' && !voiding && (
                  <Button className="w-full" onClick={() => setRefunding(true)}>
                    <Icon name="rotate-left" /> {t('refund.open')}
                  </Button>
                )}
                {hasRefunds && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">
                    <div className="mb-1 font-semibold">{t('refund.list')}</div>
                    {refunds!.map((r) => (
                      <div key={r.id} className="flex justify-between gap-2">
                        <span>
                          {formatTime(r.createdAt, settings.timezone)} · {t(paymentLabelKey(r.method))}
                        </span>
                        <span className="font-mono">-{htg(r.amount)}</span>
                      </div>
                    ))}
                  </div>
                )}
                {selected.status === 'completed' && !voiding && !hasRefunds && (
                  <Button variant="danger" className="w-full" onClick={() => setVoiding(true)}>
                    {t('recent.void')}
                  </Button>
                )}
                {voiding && (
                  <form
                    className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      startVoid();
                    }}
                  >
                    <Field label={t('recent.voidReason')}>
                      <TextInput autoFocus value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
                    </Field>
                    <div className="flex gap-2">
                      <Button className="flex-1" onClick={() => setVoiding(false)}>
                        {t('common.cancel')}
                      </Button>
                      <Button type="submit" variant="danger" className="flex-1" disabled={reason.trim().length < 3}>
                        {t('common.confirm')}
                      </Button>
                    </div>
                  </form>
                )}
                {error && <Alert>{error}</Alert>}
              </div>
            )}
          </div>
        )}
      </Modal>
      {refunding && selected && <RefundDialog initialNumber={selected.number} onClose={() => setRefunding(false)} />}
      {approving && selected && (
        <ApprovalDialog
          permission="sale.void"
          reason={`${t('recent.void')} · ${selected.number}`}
          onCancel={() => setApproving(false)}
          onApproved={(approver) => void doVoid(approver)}
        />
      )}
    </>
  );
}
