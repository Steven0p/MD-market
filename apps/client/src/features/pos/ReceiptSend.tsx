import { useState } from 'react';
import type { LocalSale } from '../../db/local.ts';
import { useT } from '../../i18n/index.ts';
import { errorText } from '../../lib/error-text.ts';
import { useApp } from '../../state/app.ts';
import { Button, cx, Field, TextInput } from '../../ui/kit.tsx';
import { canShareText, copyText, openWhatsApp, sendFile, shareText, ticketPdf, ticketText } from '../../ui/receipt-share.ts';
import type { Ticket } from '../../ui/ticket.tsx';
import { Icon } from '../../ui/Icon.tsx';

/**
 * Sends the receipt to the customer (cahier de charge F6): WhatsApp with the customer's number,
 * PDF, the platform's share sheet, or the clipboard. Nothing is stored or logged on the server.
 */
export function ReceiptSend({ sale, ticket }: { sale: LocalSale; ticket: Ticket }) {
  const t = useT();
  const customerPhone = useApp((s) => (sale.customerId ? (s.customers.find((c) => c.id === sale.customerId)?.phone ?? '') : ''));
  const [phone, setPhone] = useState(customerPhone);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const title = `${t('receipt.title')} ${sale.number}`;

  const run = async (action: () => Promise<string | null>) => {
    setBusy(true);
    setMessage(null);
    try {
      const ok = await action();
      if (ok) setMessage({ tone: 'ok', text: ok });
    } catch (err) {
      setMessage({ tone: 'error', text: t('receipt.sendFailed', { error: errorText(err) }) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mb-4 rounded-2xl border border-slate-200 bg-slate-50 p-3" aria-label={t('receipt.send')} data-testid="receipt-send">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-40 flex-1">
          <Field label={t('receipt.phone')}>
            <TextInput inputMode="tel" autoComplete="off" placeholder="3xxx xxxx" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
        </div>
        <Button disabled={busy} onClick={() => void run(async () => (await openWhatsApp(ticketText(ticket), phone), null))}>
          <Icon name="whatsapp" /> WhatsApp
        </Button>
        <Button
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const result = await sendFile(`resi-${sale.number}.pdf`, await ticketPdf(ticket, title), 'application/pdf', title);
              return result === 'saved' ? t('receipt.pdfSaved') : null;
            })
          }
        >
          <Icon name="file-pdf" /> PDF
        </Button>
        {canShareText() && (
          <Button disabled={busy} onClick={() => void run(async () => (await shareText(ticketText(ticket), title), null))}>
            <Icon name="share-nodes" /> {t('receipt.shareText')}
          </Button>
        )}
        <Button
          disabled={busy}
          onClick={() => void run(async () => ((await copyText(ticketText(ticket))) ? t('receipt.copied') : t('receipt.copyFailed')))}
        >
          <Icon name="copy" /> {t('receipt.copy')}
        </Button>
      </div>
      {message && <p className={cx('mt-2 text-sm', message.tone === 'ok' ? 'text-emerald-700' : 'text-rose-700')}>{message.text}</p>}
    </section>
  );
}
