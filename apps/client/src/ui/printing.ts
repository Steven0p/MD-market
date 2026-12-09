import { create } from 'zustand';
import receiptLogo from '../assets/brand/logo-receipt.svg';
import { isThermal, type PrinterConfig, PrinterError, printOnThermal } from '../lib/printers.ts';
import type { Ticket, TicketBlock } from './ticket.tsx';

/**
 * Single entry point for printing a ticket: the thermal printer of this register (ESC/POS,
 * lib/printers.ts) when one is set up, otherwise the browser print dialog (80 mm page).
 */
export type TicketPrinter = (ticket: Ticket) => Promise<void>;

let thermal: TicketPrinter | null = null;

/** Last thermal printing failure, shown in the top bar until a print succeeds. */
export const usePrinterStatus = create<{ error: string | null }>(() => ({ error: null }));

// Electron wraps errors from the main process: keep only the cause ("connect ECONNREFUSED 192.168.1.50:9100").
const describe = (err: unknown) =>
  err instanceof PrinterError
    ? err.code
    : (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '');

/** Installs (or removes, with null) the thermal printer used by printTicket. */
export function setThermalPrinter(printer: TicketPrinter | null): void {
  thermal = printer;
  usePrinterStatus.setState({ error: null });
}

export function applyPrinter(cfg: PrinterConfig): void {
  setThermalPrinter(isThermal(cfg) ? (ticket) => printOnThermal(cfg, ticket) : null);
}

async function tryThermal(ticket: Ticket): Promise<boolean> {
  if (!thermal) return false;
  try {
    await thermal(ticket);
    usePrinterStatus.setState({ error: null });
    return true;
  } catch (err) {
    usePrinterStatus.setState({ error: describe(err) });
    return false;
  }
}

/** The Print button: thermal printer, or the browser dialog (also when the thermal printer fails). */
export async function printTicket(ticket: Ticket): Promise<void> {
  if (await tryThermal(ticket)) return;
  await browserPrint(ticket);
}

/**
 * Right after a sale, refund or payment: prints by itself only on a thermal printer.
 * The browser print dialog would stand in the cashier's way, so there the cashier clicks Print.
 */
export async function autoPrintTicket(ticket: Ticket): Promise<void> {
  await tryThermal(ticket);
}

// ---------------------------------------------------------------- browser print
/**
 * Plain DOM with inline styles: printing must not depend on which utility classes the
 * stylesheet happens to contain.
 */
function renderBlock(block: TicketBlock): HTMLElement {
  const el = document.createElement('div');
  switch (block.kind) {
    case 'text':
      el.textContent = block.text;
      el.style.whiteSpace = 'pre-wrap';
      el.style.overflowWrap = 'anywhere';
      el.style.textAlign = block.align ?? 'left';
      if (block.bold) el.style.fontWeight = '700';
      if (block.size === 2) el.style.fontSize = '1.3em';
      break;
    case 'row': {
      el.style.display = 'flex';
      el.style.justifyContent = 'space-between';
      el.style.gap = '6px';
      if (block.bold) el.style.fontWeight = '700';
      if (block.size === 2) el.style.fontSize = '1.25em';
      const left = document.createElement('span');
      left.textContent = block.left;
      left.style.whiteSpace = 'pre-wrap';
      const right = document.createElement('span');
      right.textContent = block.right;
      right.style.whiteSpace = 'nowrap';
      el.append(left, right);
      break;
    }
    case 'rule':
      el.style.borderTop = '1px dashed #000';
      el.style.margin = '4px 0';
      break;
    case 'banner':
      el.textContent = block.text;
      el.style.border = '2px solid #000';
      el.style.textAlign = 'center';
      el.style.fontWeight = '700';
      el.style.fontSize = '1.4em';
      el.style.margin = '4px 0';
      break;
    case 'feed':
      el.style.height = `${block.lines * 1.4}em`;
      break;
    case 'logo': {
      const img = document.createElement('img');
      img.src = receiptLogo;
      img.alt = '';
      img.style.display = 'block';
      img.style.width = '32mm';
      img.style.maxWidth = '60%';
      img.style.margin = '0 auto 4px';
      el.append(img);
      break;
    }
  }
  return el;
}

export function renderTicketDom(ticket: Ticket): HTMLElement {
  const root = document.createElement('div');
  root.style.fontFamily = 'ui-monospace, "DejaVu Sans Mono", Menlo, Consolas, monospace';
  root.style.color = '#000';
  for (const block of ticket.blocks) root.append(renderBlock(block));
  return root;
}

async function browserPrint(ticket: Ticket): Promise<void> {
  let host = document.getElementById('print-ticket');
  if (!host) {
    host = document.createElement('div');
    host.id = 'print-ticket';
    document.body.append(host);
  }
  host.replaceChildren(renderTicketDom(ticket));
  // The logo must be loaded, or the print dialog shows the ticket without it.
  await Promise.all([...host.querySelectorAll('img')].map((img) => img.decode().catch(() => undefined)));
  document.body.classList.add('printing-ticket');
  const cleanup = () => {
    document.body.classList.remove('printing-ticket');
    host.replaceChildren();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  requestAnimationFrame(() => window.print());
}
