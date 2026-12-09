import { afterEach, describe, expect, it } from 'vitest';
import { setFileSaver } from '../src/lib/files.ts';
import { type NativeBridge, resetNativeBridge } from '../src/lib/native.ts';
import { sendFile, ticketPdf, ticketText, whatsappNumber, whatsappUrl } from '../src/ui/receipt-share.ts';
import { TicketBuilder } from '../src/ui/ticket.tsx';

const g = globalThis as { mdmarketNative?: NativeBridge };

const ticket = new TicketBuilder()
  .center('MD Market', { bold: true, size: 2 })
  .center('Delmas 33')
  .banner('ANILE')
  .rule()
  .row('Nimewo', 'K1-20261209-0001')
  .rule()
  .text('Dlo Culligan 500 ml')
  .row('  2 × 50.00', '100.00')
  .row('  Rabè', '-10.00')
  .rule()
  .row('Total', '90.00 HTG', { bold: true, size: 2 })
  .rule()
  .center('Mèsi! Tounen ankò.')
  .feed(3)
  .build(true);

afterEach(() => {
  delete g.mdmarketNative;
  resetNativeBridge();
  setFileSaver(null);
});

describe('receipt as a message', () => {
  it('puts one fact per line, details under their item, no trailing blank lines', () => {
    expect(ticketText(ticket)).toBe(
      [
        'MD Market',
        'Delmas 33',
        '',
        '*** ANILE ***',
        '',
        'Nimewo: K1-20261209-0001',
        '',
        'Dlo Culligan 500 ml',
        '   2 × 50.00 = 100.00',
        '   Rabè = -10.00',
        '',
        'Total: 90.00 HTG',
        '',
        'Mèsi! Tounen ankò.',
      ].join('\n'),
    );
  });

  it('opens WhatsApp on the customer number (Haitian numbers get 509)', () => {
    expect(whatsappNumber('3712-3456')).toBe('50937123456');
    expect(whatsappNumber('+509 3712 3456')).toBe('50937123456');
    expect(whatsappNumber('+1 (305) 555-0100')).toBe('13055550100');
    expect(whatsappNumber('')).toBe('');
    expect(whatsappNumber(null)).toBe('');
    expect(whatsappUrl('Total: 90 HTG\nMèsi!', '3712 3456')).toBe('https://wa.me/50937123456?text=Total%3A%2090%20HTG%0AM%C3%A8si!');
    expect(whatsappUrl('x')).toBe('https://wa.me/?text=x');
  });
});

describe('receipt as a PDF', () => {
  it('is one page 80 mm wide, long enough for the ticket, with the printed lines', async () => {
    const bytes = await ticketPdf(ticket, 'Resi K1-20261209-0001');
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text.startsWith('%PDF-')).toBe(true);
    const box = text.match(/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
    expect(Number(box![1])).toBeCloseTo((80 / 25.4) * 72, 0);
    expect(Number(box![2])).toBeGreaterThanOrEqual(Number(box![1]));
    expect(text.match(/\/Type \/Page\b/g)).toHaveLength(1);
    for (const s of ['K1-20261209-0001', 'Dlo Culligan 500 ml', '90.00 HTG', 'Resi K1-20261209-0001', '/Courier-Bold']) {
      expect(text).toContain(s);
    }
    // The accented footer survives (WinAnsi: è = 0xE8).
    expect(text).toContain('Mèsi! Tounen ankò.');
  });

  it('puts the store logo, as an image, above the text when the ticket has one', async () => {
    const plain = new TextDecoder('latin1').decode(await ticketPdf(ticket, 'Resi'));
    const branded = new TicketBuilder().logo();
    branded.blocks.push(...ticket.blocks);
    const withLogo = new TextDecoder('latin1').decode(await ticketPdf(branded.build(), 'Resi'));
    expect(plain).not.toContain('/Subtype /Image');
    expect(withLogo).toContain('/Subtype /Image');
    const height = (t: string) => Number(t.match(/MediaBox \[0 0 [\d.]+ ([\d.]+)\]/)![1]);
    expect(height(withLogo)).toBeGreaterThan(height(plain) + 80); // about 32 mm more
    expect(ticketText(branded.build())).toBe(ticketText(ticket));
  });

  it('a long receipt makes a longer page, never a second one', async () => {
    const long = new TicketBuilder();
    for (let i = 0; i < 120; i++) long.row(`Atik ${i}`, '10.00');
    const text = new TextDecoder('latin1').decode(await ticketPdf(long.build(), 'Resi'));
    expect(text.match(/\/Type \/Page\b/g)).toHaveLength(1);
    expect(Number(text.match(/MediaBox \[0 0 [\d.]+ ([\d.]+)\]/)![1])).toBeGreaterThan(800);
  });
});

describe('where the file goes', () => {
  it('Android app: the native share sheet', async () => {
    const shared: unknown[] = [];
    g.mdmarketNative = {
      platform: 'android',
      printRaw: async () => {},
      saveFile: async (name, data, mime) => {
        shared.push([name, data.length, mime]);
      },
    };
    resetNativeBridge();
    expect(await sendFile('resi-K1.pdf', Uint8Array.from([1, 2, 3]), 'application/pdf', 'Resi')).toBe('shared');
    expect(shared).toEqual([['resi-K1.pdf', 3, 'application/pdf']]);
  });

  it('no share sheet (Electron, desktop browsers): saved like an export', async () => {
    const saved: [string, string, number][] = [];
    setFileSaver(async (name, blob) => {
      saved.push([name, blob.type, blob.size]);
    });
    expect(await sendFile('resi-K1.pdf', Uint8Array.from([1, 2, 3]), 'application/pdf', 'Resi')).toBe('saved');
    expect(saved).toEqual([['resi-K1.pdf', 'application/pdf', 3]]);
  });
});
