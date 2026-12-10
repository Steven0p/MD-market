import { useState } from 'react';
import type { LocalSale } from '../../db/local.ts';
import { useT } from '../../i18n/index.ts';
import { money } from '../../lib/format.ts';
import { paymentLabelKey, saleTicket, type TicketContext } from '../../pos/tickets.ts';
import { useApp } from '../../state/app.ts';
import { Alert, Button, Modal } from '../../ui/kit.tsx';
import { printTicket } from '../../ui/printing.ts';
import { type Ticket, TicketPreview, TicketView } from '../../ui/ticket.tsx';
import { ReceiptSend } from './ReceiptSend.tsx';
import { Icon } from '../../ui/Icon.tsx';

export { paymentLabelKey };

/** Store, device and language needed to build any ticket (pos/tickets.ts). */
export function useTicketContext(): TicketContext {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const deviceName = useApp((s) => s.device?.name ?? null);
  return { t, settings, deviceName };
}

/** The approver of a discount above the cashier's limit, printed on the receipt. */
function approverName(sale: LocalSale, users: readonly { id: string; name: string }[]): string | null {
  const id = sale.body.discountApprovedBy;
  return id ? (users.find((u) => u.id === id)?.name ?? null) : null;
}

/** Receipt of a sale as a ticket (screen preview, browser print, thermal printer). */
export function useSaleTicket(sale: LocalSale): Ticket {
  const ctx = useTicketContext();
  const users = useApp((s) => s.users);
  return saleTicket(sale, ctx, approverName(sale, users));
}

/** Builds the receipt outside React (right after payment, for the automatic print). */
export function buildSaleTicket(sale: LocalSale, ctx: TicketContext): Ticket {
  return saleTicket(sale, ctx, approverName(sale, useApp.getState().users));
}

/** The ticket itself: identical on screen and on the printer. */
export function ReceiptView({ sale }: { sale: LocalSale }) {
  return <TicketView ticket={useSaleTicket(sale)} />;
}

/** Shown right after a sale: change due, receipt preview, print. Enter starts the next sale. */
export function ReceiptDialog({ sale, onClose }: { sale: LocalSale; onClose: () => void }) {
  const t = useT();
  const online = useApp((s) => s.sync.online);
  const ticket = useSaleTicket(sale);
  const [sending, setSending] = useState(false);
  return (
    <Modal
      title={t('receipt.saved')}
      onClose={onClose}
      onEnter={onClose}
      footer={
        <>
          <Button onClick={() => void printTicket(ticket)}><Icon name="print" /> {t('receipt.print')}</Button>
          <Button variant={sending ? 'primary' : 'secondary'} onClick={() => setSending((v) => !v)} aria-expanded={sending}>
            <Icon name="paper-plane" /> {t('receipt.send')}
          </Button>
          <Button variant="pay" autoFocus onClick={onClose}>
            {t('receipt.newSale')}
          </Button>
        </>
      }
    >
      {sale.body.changeDue > 0 && (
        <div className="mb-4 rounded-2xl bg-emerald-50 p-4 text-center text-emerald-800">
          <div className="text-sm uppercase tracking-wide">{t('pay.change')}</div>
          <div className="break-words font-mono text-3xl font-bold sm:text-4xl">{money(sale.body.changeDue)} HTG</div>
        </div>
      )}
      {!online && (
        <div className="mb-4">
          <Alert tone="info">{t('receipt.pendingSync')}</Alert>
        </div>
      )}
      {sending && <ReceiptSend sale={sale} ticket={ticket} />}
      <TicketPreview ticket={ticket} />
    </Modal>
  );
}
