import type { Settings } from '@mdmarket/shared';
import type { LocalCustomerPayment, LocalRefund, LocalSale, LocalSession } from '../db/local.ts';
import type { MessageKey, Vars } from '../i18n/index.ts';
import { formatDateTime, money } from '../lib/format.ts';
import { type Ticket, TicketBuilder } from '../ui/ticket.tsx';
import type { SessionSummary } from './operations.ts';

/** What every ticket needs to know besides its own data. */
export interface TicketContext {
  t: (key: MessageKey, vars?: Vars) => string;
  settings: Settings;
  deviceName: string | null;
}

export function paymentLabelKey(method: string, currency = 'HTG'): MessageKey {
  if (method === 'cash') return currency === 'USD' ? 'pay.method.cashUsd' : 'pay.method.cash';
  if (method === 'card') return 'pay.method.card';
  if (method === 'mobile') return 'pay.method.mobile';
  return 'pay.method.credit';
}

export function ticketHeader(b: TicketBuilder, { settings, deviceName }: TicketContext): TicketBuilder {
  return b
    .logo()
    .center(settings.storeName, { bold: true, size: 2 })
    .when(settings.address, (x) => x.center(settings.address))
    .when(settings.phone, (x) => x.center(settings.phone))
    .when(deviceName, (x) => x.center(deviceName!));
}

/** Slip for a refund (SPEC §6.5): what was taken back and what the customer gets. */
export function refundTicket(refund: LocalRefund, ctx: TicketContext): Ticket {
  const { t, settings } = ctx;
  const b = ticketHeader(new TicketBuilder(), ctx)
    .banner(t('refund.slip'))
    .row(t('refund.sale'), refund.saleNumber)
    .row(t('receipt.date'), formatDateTime(refund.createdAt, settings.timezone))
    .row(t('refund.approvedBy'), refund.userName)
    .when(refund.customerName, (x) => x.row(t('receipt.customer'), refund.customerName!))
    .rule();
  for (const line of refund.lines) b.text(line.name).row(`  ${line.qty} ×`, money(line.amount));
  return b
    .rule()
    .row(t('refund.giveBack'), `${money(refund.amount)} HTG`, { bold: true, size: 2 })
    .row(t('refund.method'), t(paymentLabelKey(refund.method)))
    .when(refund.method === 'credit', (x) => x.text(t('refund.creditHint')))
    .text(`${t('refund.reason')}: ${refund.reason}`)
    .when(!refund.restock, (x) => x.text(t('refund.notRestocked')))
    .rule()
    .feed(2)
    .text(t('session.signature'))
    .build(refund.method === 'cash');
}

/** Receipt for a customer paying back credit (SPEC §6.9). */
export function customerPaymentTicket(payment: LocalCustomerPayment, balanceAfter: number, ctx: TicketContext): Ticket {
  const { t, settings } = ctx;
  return ticketHeader(new TicketBuilder(), ctx)
    .rule()
    .center(t('custpay.slip'), { bold: true })
    .row(t('receipt.date'), formatDateTime(payment.createdAt, settings.timezone))
    .row(t('receipt.customer'), payment.customerName)
    .row(t('custpay.receivedBy'), payment.userName)
    .rule()
    .row(t('custpay.amount'), `${money(payment.amount)} HTG`, { bold: true, size: 2 })
    .row(t('custpay.method'), t(paymentLabelKey(payment.method)))
    .row(t('custpay.newBalance'), `${money(balanceAfter)} HTG`, { bold: true })
    .when(payment.note, (x) => x.text(payment.note!))
    .rule()
    .when(settings.receiptFooter, (x) => x.center(settings.receiptFooter))
    .build(payment.method === 'cash');
}

/**
 * Sale receipt (SPEC §6.4). Opens the drawer when cash was taken; a reprint passes
 * `{ ...ticket, openDrawer: false }`.
 */
export function saleTicket(sale: LocalSale, ctx: TicketContext, approverName?: string | null): Ticket {
  const { t, settings } = ctx;
  const { body } = sale;
  const b = ticketHeader(new TicketBuilder(), ctx)
    .when(sale.status === 'voided', (x) => x.banner(t('receipt.voided')))
    .rule()
    .row(t('receipt.number'), sale.number)
    .row(t('receipt.date'), formatDateTime(sale.createdAt, settings.timezone))
    .row(t('receipt.cashier'), sale.userName)
    .when(sale.customerName, (x) => x.row(t('receipt.customer'), sale.customerName!))
    .rule();
  sale.lines.forEach((line, i) => {
    b.text(line.name).row(`  ${line.qty} × ${money(line.unitPrice)}`, money(line.unitPrice * line.qty));
    // Line discounts only: the cart discount is shown once, in the totals.
    const discount = body.items[i]?.discount ?? 0;
    if (discount > 0) b.row(`  ${t('pos.discount')}`, `-${money(discount)}`);
  });
  b.rule()
    .row(t('pos.subtotal'), money(body.totals.subtotal))
    .when(body.totals.discount > 0, (x) => x.row(t('pos.discount'), `-${money(body.totals.discount)}`))
    .row(body.pricesIncludeTax ? t('receipt.taxIncluded') : t('pos.tax'), money(body.totals.tax))
    .row(t('pos.total'), `${money(body.totals.total)} HTG`, { bold: true, size: 2 })
    .rule();
  for (const p of body.payments) {
    b.row(t(paymentLabelKey(p.method, p.currency)), `${money(p.amount)} ${p.currency}`);
    if (p.currency !== 'HTG') b.row(`  1 ${p.currency} = ${p.rate}`, `${money(p.amountBase)} HTG`);
    if (p.reference) b.text(`  #${p.reference}`);
  }
  return b
    .when(body.changeDue > 0, (x) => x.row(t('pay.change'), `${money(body.changeDue)} HTG`, { bold: true, size: 2 }))
    .when(approverName, (x) => x.text(`${t('receipt.approvedBy')}: ${approverName}`))
    .rule()
    .when(settings.receiptFooter, (x) => x.center(settings.receiptFooter))
    .build(sale.status === 'completed' && body.payments.some((p) => p.method === 'cash'));
}

export interface ClosingInput {
  session: LocalSession;
  summary: SessionSummary;
  countedHtg: number;
  countedUsd: number;
  closedAt: string | null;
  closedBy: string | null;
}

const signed = (cents: number) => `${cents > 0 ? '+' : ''}${money(cents)}`;

/** Closing report of a cash session (SPEC §6.6): expected, counted and difference, then a signature line. */
export function closingTicket({ session, summary, countedHtg, countedUsd, closedAt, closedBy }: ClosingInput, ctx: TicketContext): Ticket {
  const { t, settings } = ctx;
  return new TicketBuilder()
    .center(settings.storeName, { bold: true, size: 2 })
    .center(t('session.closedReport'))
    .rule()
    .row(t('session.register'), ctx.deviceName ?? '')
    .row(t('session.openedBy'), session.userName)
    .row(t('session.openedAt'), formatDateTime(session.openedAt, settings.timezone))
    .when(closedAt, (x) => x.row(t('session.closedAt'), formatDateTime(closedAt!, settings.timezone)))
    .when(closedBy, (x) => x.row(t('session.closedBy'), closedBy!))
    .rule()
    .row(t('session.salesCount'), String(summary.salesCount))
    .row(t('session.voidedCount'), String(summary.voidedCount))
    .row(t('session.salesTotal'), `${money(summary.salesTotal)} HTG`, { bold: true })
    .when(summary.refundsTotal > 0, (x) => x.row(t('session.refunds'), `-${money(summary.refundsTotal)}`))
    .text(t('session.byMethod'))
    .row(`  ${t('session.cashAll')}`, money(summary.byMethod.cash))
    .row(`  ${t('pay.method.card')}`, money(summary.byMethod.card))
    .row(`  ${t('pay.method.mobile')}`, money(summary.byMethod.mobile))
    .row(`  ${t('pay.method.credit')}`, money(summary.byMethod.credit))
    .rule()
    .row(`${t('session.opening')} HTG`, money(session.openingHtg))
    .row(t('pay.method.cash'), money(summary.cashHtg))
    .row(t('session.change'), summary.changeDue > 0 ? `-${money(summary.changeDue)}` : money(0))
    .when(summary.refundsCash > 0, (x) => x.row(t('session.refundsCash'), `-${money(summary.refundsCash)}`))
    .when(summary.customerPaymentsCash > 0, (x) => x.row(t('session.customerPayments'), `+${money(summary.customerPaymentsCash)}`))
    .row(`${t('session.expected')} HTG`, money(summary.expectedHtg), { bold: true })
    .row(`${t('session.counted')} HTG`, money(countedHtg), { bold: true })
    .row(`${t('session.difference')} HTG`, signed(countedHtg - summary.expectedHtg), { bold: true })
    .when(settings.usdEnabled, (x) =>
      x
        .rule()
        .row(`${t('session.opening')} USD`, money(session.openingUsd))
        .row(`${t('session.expected')} USD`, money(summary.expectedUsd), { bold: true })
        .row(`${t('session.counted')} USD`, money(countedUsd), { bold: true })
        .row(`${t('session.difference')} USD`, signed(countedUsd - summary.expectedUsd), { bold: true }),
    )
    .feed(3)
    .rule()
    .center(t('session.signature'))
    .build();
}
