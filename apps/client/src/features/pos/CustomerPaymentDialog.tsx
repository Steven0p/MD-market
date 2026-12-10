import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import type { LocalCustomer, LocalCustomerPayment } from '../../db/local.ts';
import { useT } from '../../i18n/index.ts';
import { errorText } from '../../lib/error-text.ts';
import { formatDateTime, htg } from '../../lib/format.ts';
import { customerPaymentsOf, recordCustomerPayment } from '../../pos/operations.ts';
import { customerPaymentTicket, paymentLabelKey } from '../../pos/tickets.ts';
import { useApp } from '../../state/app.ts';
import { Alert, Button, Field, Modal, MoneyInput, TextInput } from '../../ui/kit.tsx';
import { autoPrintTicket, printTicket } from '../../ui/printing.ts';
import { TicketPreview } from '../../ui/ticket.tsx';
import { useTicketContext } from './Receipt.tsx';
import { Icon } from '../../ui/Icon.tsx';

const METHODS: LocalCustomerPayment['method'][] = ['cash', 'card', 'mobile'];

/** A customer pays back credit at the register (SPEC §6.9). Works offline. */
export function CustomerPaymentDialog({ customer, onClose }: { customer: LocalCustomer; onClose: () => void }) {
  const t = useT();
  const db = useApp((s) => s.db);
  const user = useApp((s) => s.user)!;
  const session = useApp((s) => s.session);
  const engine = useApp((s) => s.engine);
  const refreshStock = useApp((s) => s.refreshStock);
  const owes = useApp((s) => s.balances.get(customer.id) ?? customer.balance);
  const ticketCtx = useTicketContext();
  const history = useLiveQuery(() => customerPaymentsOf(db, customer.id), [db, customer.id]);

  const [amount, setAmount] = useState<number | null>(owes > 0 ? owes : null);
  const [method, setMethod] = useState<LocalCustomerPayment['method']>('cash');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ payment: LocalCustomerPayment; balance: number } | null>(null);

  const valid = amount !== null && amount > 0;

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const payment = await recordCustomerPayment(db, { customer, amount, method, note, actor: user, session });
      const balance = owes - amount;
      setDone({ payment, balance });
      await refreshStock();
      void engine?.syncNow();
      void autoPrintTicket(customerPaymentTicket(payment, balance, ticketCtx));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    const ticket = customerPaymentTicket(done.payment, done.balance, ticketCtx);
    return (
      <Modal
        title={t('custpay.done')}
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
        <TicketPreview ticket={ticket} />
      </Modal>
    );
  }

  return (
    <Modal
      title={`${t('custpay.title')} · ${customer.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="pay" disabled={!valid || busy} onClick={() => void submit()}>
            {t('custpay.confirm')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between rounded-2xl bg-amber-50 px-4 py-3 text-amber-900">
          <span className="text-sm uppercase tracking-wide">{t('custpay.owes')}</span>
          <span className="font-mono text-2xl font-bold">{htg(owes)}</span>
        </div>
        <Field label={t('custpay.amount')}>
          <MoneyInput autoFocus value={amount} onChange={setAmount} onEnter={() => void submit()} />
        </Field>
        {valid && amount > owes && <Alert tone="info">{t('custpay.overpay')}</Alert>}
        <Field label={t('custpay.method')}>
          <div className="flex flex-wrap gap-2">
            {METHODS.map((m) => (
              <Button key={m} size="sm" variant={m === method ? 'primary' : 'secondary'} onClick={() => setMethod(m)}>
                {t(paymentLabelKey(m))}
              </Button>
            ))}
          </div>
        </Field>
        <Field label={t('office.note')}>
          <TextInput value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {error && <Alert>{error}</Alert>}
        {history && history.length > 0 && (
          <div>
            <div className="mb-1 text-xs font-semibold uppercase text-slate-500">{t('custpay.history')}</div>
            <ul className="divide-y divide-slate-100 text-sm">
              {history.slice(0, 5).map((p) => (
                <li key={p.id} className="flex justify-between py-1.5">
                  <span>
                    {formatDateTime(p.createdAt, ticketCtx.settings.timezone)} · {t(paymentLabelKey(p.method))}
                  </span>
                  <span className="font-mono">{htg(p.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}
