import { describe, expect, it } from 'vitest';
import { DRAWER_KICK, encodeTicket, layoutTicket, logoBytes, printable, wrap } from '../src/lib/escpos.ts';
import { RECEIPT_LOGO } from '../src/lib/receipt-logo.ts';
import { TicketBuilder } from '../src/ui/ticket.tsx';

/** Reads back the commands encodeTicket writes: lines of text with their style, and the extras. */
function decode(bytes: Uint8Array, high: string) {
  const lines: { text: string; bold: boolean; size: number }[] = [];
  const extras: string[] = [];
  let bold = false;
  let size = 1;
  let text = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    if (b === 0x1b) {
      const cmd = bytes[++i]!;
      if (cmd === 0x40) extras.push('init');
      else if (cmd === 0x74) extras.push(`codepage:${bytes[++i]}`);
      else if (cmd === 0x45) bold = bytes[++i] === 1;
      else if (cmd === 0x64) extras.push(`feed:${bytes[++i]}`);
      else if (cmd === 0x70) {
        extras.push(`drawer:${bytes[i + 1]},${bytes[i + 2]},${bytes[i + 3]}`);
        i += 3;
      } else throw new Error(`unknown ESC ${cmd}`);
    } else if (b === 0x1d) {
      const cmd = bytes[++i]!;
      if (cmd === 0x21) size = bytes[++i] === 0x11 ? 2 : 1;
      else if (cmd === 0x56) {
        extras.push(`cut:${bytes[i + 1]}`);
        i += 2;
      } else throw new Error(`unknown GS ${cmd}`);
    } else if (b === 0x0a) {
      lines.push({ text, bold, size });
      text = '';
    } else text += b < 0x80 ? String.fromCharCode(b) : high[b - 0x80];
  }
  return { lines, extras };
}

const CP850_HIGH = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ';

const ticket = new TicketBuilder()
  .center('MD Market', { bold: true, size: 2 })
  .center('Ri Kapwa 12, Pòtoprens')
  .rule()
  .row('Resi', 'K1-20261208-0042')
  .text('Diri blan Tchako 5 liv, sak vèt ak wouj (pwomosyon)')
  .row('  2 × 1,725.00', '3,450.00')
  .row('Total', '3,450.00 HTG', { bold: true, size: 2 })
  .banner('ANILE')
  .feed(1)
  .build(true);

describe('layout', () => {
  it('wraps on spaces and cuts words longer than a line', () => {
    expect(wrap('Diri blan Tchako 5 liv', 10)).toEqual(['Diri blan', 'Tchako 5', 'liv']);
    expect(wrap('ABCDEFGHIJKL', 5)).toEqual(['ABCDE', 'FGHIJ', 'KL']);
    expect(wrap('', 5)).toEqual(['']);
  });

  it('keeps accents the code page has and replaces what it lacks', () => {
    expect(printable('Kès · 30,5 % – “ok” → 5 €', 'cp850')).toBe('Kès · 30,5 % - "ok" -> 5 EUR');
    expect(printable('5 €', 'cp858')).toBe('5 €');
    expect(printable('Pòtoprens ŝ 漢', 'ascii')).toBe('Potoprens s ?');
  });

  it('lays out a 48-column receipt with rows aligned right and double-size lines at half width', () => {
    const lines = layoutTicket(ticket, 48);
    expect(lines.map((l) => l.text)).toEqual([
      '       MD Market',
      '             Ri Kapwa 12, Pòtoprens',
      '-'.repeat(48),
      `Resi${' '.repeat(28)}K1-20261208-0042`,
      'Diri blan Tchako 5 liv, sak vèt ak wouj',
      '(pwomosyon)',
      `  2 × 1,725.00${' '.repeat(26)}3,450.00`,
      `Total${' '.repeat(7)}3,450.00 HTG`,
      '='.repeat(48),
      '         ANILE',
      '='.repeat(48),
      '',
    ]);
    for (const l of lines) expect(l.text.length).toBeLessThanOrEqual(48 / (l.size ?? 1));
  });

  it('moves the amount under a label that fills the line on 58 mm paper', () => {
    const narrow = new TicketBuilder().row('Lajan kach an dola ameriken (USD)', '1,000.00 USD').build();
    expect(layoutTicket(narrow, 32).map((l) => l.text)).toEqual(['Lajan kach an dola ameriken', '(USD)               1,000.00 USD']);
  });
});

describe('bytes', () => {
  it('initialises, selects PC850, styles lines, cuts and kicks the drawer for cash', () => {
    const { lines, extras } = decode(encodeTicket(ticket, { columns: 48, codePage: 'cp850', cut: true, drawer: true }), CP850_HIGH);
    expect(extras).toEqual(['init', 'codepage:2', 'feed:3', 'cut:66', 'drawer:0,25,250']);
    expect(lines[0]).toEqual({ text: '       MD Market', bold: true, size: 2 });
    expect(lines[1]).toEqual({ text: '             Ri Kapwa 12, Pòtoprens', bold: false, size: 1 });
    expect(lines.find((l) => l.text.startsWith('Total'))).toMatchObject({ bold: true, size: 2 });
    expect(lines.at(-1)).toEqual({ text: '', bold: false, size: 1 });
  });

  it('encodes è and ò as PC850 bytes', () => {
    const bytes = encodeTicket(new TicketBuilder().text('vèt òf').build(), { columns: 32, codePage: 'cp850', cut: false, drawer: true });
    const body = [...bytes.slice(5, 11)];
    expect(body).toEqual([0x76, 0x8a, 0x74, 0x20, 0x95, 0x66]);
  });

  it('never kicks the drawer when the ticket or the setting says no', () => {
    const has = (b: Uint8Array) => Buffer.from(b).includes(Buffer.from(DRAWER_KICK));
    const cash = new TicketBuilder().text('x').build(true);
    const card = new TicketBuilder().text('x').build(false);
    expect(has(encodeTicket(cash, { columns: 32, codePage: 'ascii', cut: false, drawer: true }))).toBe(true);
    expect(has(encodeTicket(card, { columns: 32, codePage: 'ascii', cut: false, drawer: true }))).toBe(false);
    expect(has(encodeTicket(cash, { columns: 32, codePage: 'ascii', cut: false, drawer: false }))).toBe(false);
  });
});

describe('store logo', () => {
  const withLogo = new TicketBuilder().logo().center('MD Market', { bold: true }).build();
  const opts = { columns: 48, codePage: 'ascii' as const, cut: false, drawer: false };

  it('is a 1-bit bitmap whose size matches its data', () => {
    expect(RECEIPT_LOGO.width % 8).toBe(0);
    expect(RECEIPT_LOGO.width).toBeLessThanOrEqual(384); // fits 58 mm paper (384 dots)
    expect(atob(RECEIPT_LOGO.data).length).toBe((RECEIPT_LOGO.width / 8) * RECEIPT_LOGO.height);
  });

  it('prints as a centered GS v 0 raster image before the first line', () => {
    const bytes = [...encodeTicket(withLogo, { ...opts, logo: true })];
    const image = logoBytes();
    const at = bytes.indexOf(0x1d);
    expect(bytes.slice(at - 3, at)).toEqual([0x1b, 0x61, 1]); // ESC a 1: center
    const w = RECEIPT_LOGO.width / 8;
    const h = RECEIPT_LOGO.height;
    expect(bytes.slice(at, at + 8)).toEqual([0x1d, 0x76, 0x30, 0, w & 0xff, w >> 8, h & 0xff, h >> 8]);
    expect(bytes.slice(at - 3, at - 3 + image.length)).toEqual(image);
    expect(bytes.slice(at - 3 + image.length - 3, at - 3 + image.length)).toEqual([0x1b, 0x61, 0]); // back to left
    // Text comes right after the image, with no blank line in between.
    expect(String.fromCharCode(...bytes.slice(at - 3 + image.length).filter((b) => b >= 0x20 && b < 0x80))).toContain('MD Market');
  });

  it('is left out, without a blank line, when the printer setting turns it off', () => {
    const off = encodeTicket(withLogo, { ...opts, logo: false });
    expect(off).toEqual(encodeTicket(new TicketBuilder().center('MD Market', { bold: true }).build(), opts));
    expect([...off]).not.toContain(0x76);
  });

  it('takes no text line in the layout', () => {
    const lines = layoutTicket(withLogo, 48);
    expect(lines[0]).toEqual({ text: '', logo: true });
    expect(lines[1]!.text.trim()).toBe('MD Market');
  });
});
