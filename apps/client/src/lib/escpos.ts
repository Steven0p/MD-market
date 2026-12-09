import type { Ticket, TicketBlock } from '../ui/ticket.tsx';
import { RECEIPT_LOGO } from './receipt-logo.ts';

/**
 * ESC/POS for thermal receipt printers (Epson TM and the many compatible 58/80 mm printers):
 * the Ticket model (ui/ticket.tsx) is laid out as fixed-width lines, then encoded to bytes.
 * Only the most common commands are used, so cheap printers understand them too:
 *   ESC @ init · ESC t code page · ESC E bold · GS ! size · ESC d feed · GS V cut · ESC p drawer.
 */

export type CodePage = 'cp850' | 'cp858' | 'wpc1252' | 'ascii';

/** Epson numbers for ESC t n (PC850 = 2 is the one almost every printer has). */
export const CODE_PAGE_NUMBERS: Record<Exclude<CodePage, 'ascii'>, number> = { cp850: 2, cp858: 19, wpc1252: 16 };

// Characters of bytes 0x80–0xFF, generated with Python's codecs (U+FFFD = no character).
const HIGH: Record<Exclude<CodePage, 'ascii'>, string> = {
  cp850: "\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00f8\u00a3\u00d8\u00d7\u0192\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u00ae\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb\u2591\u2592\u2593\u2502\u2524\u00c1\u00c2\u00c0\u00a9\u2563\u2551\u2557\u255d\u00a2\u00a5\u2510\u2514\u2534\u252c\u251c\u2500\u253c\u00e3\u00c3\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u00a4\u00f0\u00d0\u00ca\u00cb\u00c8\u0131\u00cd\u00ce\u00cf\u2518\u250c\u2588\u2584\u00a6\u00cc\u2580\u00d3\u00df\u00d4\u00d2\u00f5\u00d5\u00b5\u00fe\u00de\u00da\u00db\u00d9\u00fd\u00dd\u00af\u00b4\u00ad\u00b1\u2017\u00be\u00b6\u00a7\u00f7\u00b8\u00b0\u00a8\u00b7\u00b9\u00b3\u00b2\u25a0\u00a0",
  cp858: "\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00f8\u00a3\u00d8\u00d7\u0192\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u00ae\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb\u2591\u2592\u2593\u2502\u2524\u00c1\u00c2\u00c0\u00a9\u2563\u2551\u2557\u255d\u00a2\u00a5\u2510\u2514\u2534\u252c\u251c\u2500\u253c\u00e3\u00c3\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u00a4\u00f0\u00d0\u00ca\u00cb\u00c8\u20ac\u00cd\u00ce\u00cf\u2518\u250c\u2588\u2584\u00a6\u00cc\u2580\u00d3\u00df\u00d4\u00d2\u00f5\u00d5\u00b5\u00fe\u00de\u00da\u00db\u00d9\u00fd\u00dd\u00af\u00b4\u00ad\u00b1\u2017\u00be\u00b6\u00a7\u00f7\u00b8\u00b0\u00a8\u00b7\u00b9\u00b3\u00b2\u25a0\u00a0",
  wpc1252: "\u20ac\ufffd\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\ufffd\u017d\ufffd\ufffd\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\ufffd\u017e\u0178\u00a0\u00a1\u00a2\u00a3\u00a4\u00a5\u00a6\u00a7\u00a8\u00a9\u00aa\u00ab\u00ac\u00ad\u00ae\u00af\u00b0\u00b1\u00b2\u00b3\u00b4\u00b5\u00b6\u00b7\u00b8\u00b9\u00ba\u00bb\u00bc\u00bd\u00be\u00bf\u00c0\u00c1\u00c2\u00c3\u00c4\u00c5\u00c6\u00c7\u00c8\u00c9\u00ca\u00cb\u00cc\u00cd\u00ce\u00cf\u00d0\u00d1\u00d2\u00d3\u00d4\u00d5\u00d6\u00d7\u00d8\u00d9\u00da\u00db\u00dc\u00dd\u00de\u00df\u00e0\u00e1\u00e2\u00e3\u00e4\u00e5\u00e6\u00e7\u00e8\u00e9\u00ea\u00eb\u00ec\u00ed\u00ee\u00ef\u00f0\u00f1\u00f2\u00f3\u00f4\u00f5\u00f6\u00f7\u00f8\u00f9\u00fa\u00fb\u00fc\u00fd\u00fe\u00ff",
};

const REVERSE: Partial<Record<CodePage, Map<string, number>>> = {};
function reverse(cp: Exclude<CodePage, 'ascii'>): Map<string, number> {
  let map = REVERSE[cp];
  if (!map) {
    map = new Map();
    [...HIGH[cp]].forEach((ch, i) => {
      if (ch !== '�') map!.set(ch, 0x80 + i);
    });
    REVERSE[cp] = map;
  }
  return map;
}

/** What the printer cannot draw, written with what it can. */
const FALLBACK: Record<string, string> = {
  '‘': "'", '’': "'", '“': '"', '”': '"', '«': '"', '»': '"',
  '–': '-', '—': '-', '−': '-', '…': '...', '•': '*', '·': '.',
  '×': 'x', '✗': 'x', '✓': 'v', '€': 'EUR', '→': '->',
  ' ': ' ', ' ': ' ', ' ': ' ',
};

/** One character → bytes in the code page (accents kept when the page has them). */
function encodeChar(ch: string, cp: CodePage): number[] {
  const code = ch.codePointAt(0)!;
  if (code >= 0x20 && code < 0x7f) return [code];
  if (cp !== 'ascii') {
    const b = reverse(cp).get(ch);
    if (b !== undefined) return [b];
  }
  const fallback = FALLBACK[ch];
  if (fallback !== undefined) return [...fallback].flatMap((c) => encodeChar(c, cp));
  // Letters with an accent the page lacks (or ascii): keep the base letter.
  const base = ch.normalize('NFD').replace(/\p{Diacritic}/gu, '');
  if (base && base !== ch && [...base].every((c) => c.codePointAt(0)! < 0x7f)) return [...base].map((c) => c.codePointAt(0)!);
  return [0x3f]; // ?
}

/** Same characters as the printer will print, one per column (for layout and tests). */
export function printable(text: string, cp: CodePage): string {
  return [...text.normalize('NFC')]
    .map((ch) => {
      const code = ch.codePointAt(0)!;
      if (code >= 0x20 && code < 0x7f) return ch;
      if (cp !== 'ascii' && reverse(cp).has(ch)) return ch;
      const bytes = encodeChar(ch, cp);
      return bytes.map((b) => (b < 0x80 ? String.fromCharCode(b) : HIGH[cp as Exclude<CodePage, 'ascii'>][b - 0x80])).join('');
    })
    .join('')
    .replace(/[\t\r\n]+/g, ' ');
}

// ---------------------------------------------------------------- layout
export interface PrintLine {
  text: string;
  bold?: boolean;
  /** 2 = double width and height: the line holds half as many characters. */
  size?: 1 | 2;
  /** The store logo goes here (an image, not text: `text` is empty). */
  logo?: true;
}

/** Breaks `text` into lines of at most `width` characters, on spaces when possible. */
export function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/ +/)) {
      let w = word;
      while (w.length > width) {
        if (line) {
          out.push(line);
          line = '';
        }
        out.push(w.slice(0, width));
        w = w.slice(width);
      }
      if (!line) line = w;
      else if (line.length + 1 + w.length <= width) line += ` ${w}`;
      else {
        out.push(line);
        line = w;
      }
    }
    out.push(line);
  }
  return out;
}

const pad = (text: string, width: number, align: 'left' | 'center' | 'right' = 'left') => {
  const space = Math.max(0, width - text.length);
  if (align === 'right') return ' '.repeat(space) + text;
  if (align === 'center') return ' '.repeat(Math.floor(space / 2)) + text;
  return text;
};

function layoutBlock(block: TicketBlock, columns: number, cp: CodePage): PrintLine[] {
  switch (block.kind) {
    case 'text': {
      const size = block.size ?? 1;
      const width = Math.floor(columns / size);
      return wrap(printable(block.text, cp), width).map((l) => ({ text: pad(l, width, block.align), bold: block.bold, size }));
    }
    case 'row': {
      const size = block.size ?? 1;
      const width = Math.floor(columns / size);
      const left = printable(block.left, cp);
      const right = printable(block.right, cp).slice(0, width);
      const style = { bold: block.bold, size };
      if (left.length + 1 + right.length <= width) {
        return [{ text: left + ' '.repeat(width - left.length - right.length) + right, ...style }];
      }
      // Too long for one line: the label wraps, the amount goes right-aligned on the last line (or its own).
      const lines = wrap(left, width);
      const last = lines[lines.length - 1]!;
      const out = lines.slice(0, -1).map((text) => ({ text, ...style }));
      if (last.length + 1 + right.length <= width) out.push({ text: last + ' '.repeat(width - last.length - right.length) + right, ...style });
      else out.push({ text: last, ...style }, { text: pad(right, width, 'right'), ...style });
      return out;
    }
    case 'rule':
      return [{ text: '-'.repeat(columns) }];
    case 'banner': {
      const width = Math.floor(columns / 2);
      return [
        { text: '='.repeat(columns) },
        ...wrap(printable(block.text, cp), width).map((l) => ({ text: pad(l, width, 'center'), bold: true, size: 2 as const })),
        { text: '='.repeat(columns) },
      ];
    }
    case 'feed':
      return Array.from({ length: block.lines }, () => ({ text: '' }));
    case 'logo':
      return [{ text: '', logo: true }];
  }
}

/** The ticket as the printer will print it, line by line. */
export function layoutTicket(ticket: Ticket, columns: number, cp: CodePage = 'cp850'): PrintLine[] {
  return ticket.blocks.flatMap((b) => layoutBlock(b, columns, cp));
}

// ---------------------------------------------------------------- bytes
export interface EscPosOptions {
  /** Characters per line in font A: 48 on 80 mm paper, 32 on 58 mm. */
  columns: number;
  codePage: CodePage;
  /** Partial cut at the end (printers without a cutter ignore it). */
  cut: boolean;
  /** Kick the drawer when the ticket asks for it (cash). */
  drawer: boolean;
  /** Print the store logo (raster image) where the ticket has one; off for printers without GS v 0. */
  logo?: boolean;
}

export const ESC = 0x1b;
export const GS = 0x1d;
export const LF = 0x0a;

/** Drawer kick on pin 2: 50 ms pulse (ESC p 0 25 250). */
export const DRAWER_KICK = [ESC, 0x70, 0x00, 0x19, 0xfa];

/** GS v 0: the store logo as a raster image, centered (ESC a 1), then left alignment back (ESC a 0). */
export function logoBytes(logo: { width: number; height: number; data: string } = RECEIPT_LOGO): number[] {
  const bytesPerRow = logo.width / 8;
  const bits = atob(logo.data);
  const out = [ESC, 0x61, 1, GS, 0x76, 0x30, 0, bytesPerRow & 0xff, bytesPerRow >> 8, logo.height & 0xff, logo.height >> 8];
  for (let i = 0; i < bits.length; i++) out.push(bits.charCodeAt(i));
  out.push(ESC, 0x61, 0);
  return out;
}

export function columnsFor(paper: 58 | 80): number {
  return paper === 58 ? 32 : 48;
}

export function encodeTicket(ticket: Ticket, opts: EscPosOptions): Uint8Array {
  const out: number[] = [ESC, 0x40]; // init
  if (opts.codePage !== 'ascii') out.push(ESC, 0x74, CODE_PAGE_NUMBERS[opts.codePage]);
  let bold = false;
  let size: 1 | 2 = 1;
  for (const line of layoutTicket(ticket, opts.columns, opts.codePage)) {
    if (line.logo) {
      if (opts.logo) out.push(...logoBytes());
      continue;
    }
    const wantBold = !!line.bold;
    const wantSize = line.size ?? 1;
    if (wantBold !== bold) {
      out.push(ESC, 0x45, wantBold ? 1 : 0);
      bold = wantBold;
    }
    if (wantSize !== size) {
      out.push(GS, 0x21, wantSize === 2 ? 0x11 : 0x00);
      size = wantSize;
    }
    for (const ch of line.text.trimEnd()) out.push(...encodeChar(ch, opts.codePage));
    out.push(LF);
  }
  if (bold) out.push(ESC, 0x45, 0);
  if (size !== 1) out.push(GS, 0x21, 0);
  if (opts.cut) out.push(ESC, 0x64, 3, GS, 0x56, 0x42, 0x00); // feed 3 lines, then partial cut
  else out.push(ESC, 0x64, 5); // past the tear bar
  if (opts.drawer && ticket.openDrawer) out.push(...DRAWER_KICK);
  return Uint8Array.from(out);
}

/** Only the drawer kick (the "open drawer" button, with a manager's approval). */
export function drawerKickBytes(): Uint8Array {
  return Uint8Array.from([ESC, 0x40, ...DRAWER_KICK]);
}
