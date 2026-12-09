import type { ReactNode } from 'react';
import receiptLogo from '../assets/brand/logo-receipt.svg';
import { cx } from './kit.tsx';

/**
 * A printed ticket as plain blocks of text. The same model renders on screen (TicketView),
 * through the browser print dialog, and as ESC/POS bytes for thermal printers (lib/escpos.ts).
 */
export type TicketBlock =
  | { kind: 'text'; text: string; align?: 'left' | 'center' | 'right'; bold?: boolean; size?: 1 | 2 }
  | { kind: 'row'; left: string; right: string; bold?: boolean; size?: 1 | 2 }
  | { kind: 'rule' }
  /** Boxed warning such as "ANILE". */
  | { kind: 'banner'; text: string }
  | { kind: 'feed'; lines: number }
  /** Store logo at the top (thermal printers: optional, see PrinterConfig.logo). */
  | { kind: 'logo' };

export interface Ticket {
  blocks: TicketBlock[];
  /** Kick the cash drawer when this ticket is printed (cash sale, cash refund…). */
  openDrawer?: boolean;
}

export class TicketBuilder {
  readonly blocks: TicketBlock[] = [];

  text(text: string, opts: { align?: 'left' | 'center' | 'right'; bold?: boolean; size?: 1 | 2 } = {}): this {
    this.blocks.push({ kind: 'text', text, ...opts });
    return this;
  }

  center(text: string, opts: { bold?: boolean; size?: 1 | 2 } = {}): this {
    return this.text(text, { ...opts, align: 'center' });
  }

  row(left: string, right: string, opts: { bold?: boolean; size?: 1 | 2 } = {}): this {
    this.blocks.push({ kind: 'row', left, right, ...opts });
    return this;
  }

  rule(): this {
    this.blocks.push({ kind: 'rule' });
    return this;
  }

  banner(text: string): this {
    this.blocks.push({ kind: 'banner', text });
    return this;
  }

  logo(): this {
    this.blocks.push({ kind: 'logo' });
    return this;
  }

  feed(lines = 1): this {
    this.blocks.push({ kind: 'feed', lines });
    return this;
  }

  /** Adds blocks only when `cond` holds, keeping builder chains readable. */
  when(cond: unknown, add: (b: this) => void): this {
    if (cond) add(this);
    return this;
  }

  build(openDrawer = false): Ticket {
    return { blocks: [...this.blocks], openDrawer };
  }
}

function Block({ block }: { block: TicketBlock }): ReactNode {
  switch (block.kind) {
    case 'text':
      return (
        <div
          className={cx(
            'whitespace-pre-wrap break-words',
            block.align === 'center' && 'text-center',
            block.align === 'right' && 'text-right',
            block.bold && 'font-bold',
            block.size === 2 && 'text-[1.3em]',
          )}
        >
          {block.text}
        </div>
      );
    case 'row':
      return (
        <div className={cx('flex justify-between gap-2', block.bold && 'font-bold', block.size === 2 && 'text-[1.25em]')}>
          <span className="whitespace-pre-wrap break-words">{block.left}</span>
          <span className="whitespace-nowrap">{block.right}</span>
        </div>
      );
    case 'rule':
      return <div className="my-1.5 border-t border-dashed border-current opacity-60" />;
    case 'banner':
      return <div className="my-1 border-2 border-black text-center text-[1.4em] font-bold">{block.text}</div>;
    case 'feed':
      return <div style={{ height: `${block.lines * 1.4}em` }} />;
    case 'logo':
      return <img src={receiptLogo} alt="" className="mx-auto mb-1 block w-[32mm] max-w-[60%]" />;
  }
}

/** The ticket as it prints: monospace, black on white, 80 mm wide when printed. */
export function TicketView({ ticket }: { ticket: Ticket }) {
  return (
    <div className="font-mono text-[12px] leading-snug text-black">
      {ticket.blocks.map((b, i) => (
        <Block key={i} block={b} />
      ))}
    </div>
  );
}

/** Screen preview of a ticket; printing goes through printTicket (ui/printing.ts). */
export function TicketPreview({ ticket, className }: { ticket: Ticket; className?: string }) {
  return (
    <div className={cx('mx-auto max-w-xs rounded-lg border border-slate-200 bg-white p-3 shadow-inner', className)}>
      <TicketView ticket={ticket} />
    </div>
  );
}
