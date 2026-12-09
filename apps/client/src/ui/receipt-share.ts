/**
 * Sending a receipt to the customer (cahier de charge F6: "voye resi pa PDF oswa mesaj").
 * The same Ticket as on paper becomes a small PDF (80 mm wide) or a plain-text message.
 *
 *   PDF      Android app: "Share" sheet · browser with Web Share (files): OS share · otherwise a download
 *            (Electron: "Save as").
 *   WhatsApp wa.me link, with the customer's number when known (Haitian 8-digit numbers get 509).
 *   Share    text through the Android "Share" sheet or Web Share, when the platform has one.
 *   Copy     clipboard, to paste anywhere.
 */
import { layoutTicket } from '../lib/escpos.ts';
import { saveFile } from '../lib/files.ts';
import { nativeBridge } from '../lib/native.ts';
import { pdfText } from '../office/export.ts';
import type { Ticket } from './ticket.tsx';

/** Characters per line in the PDF: as readable as the paper ticket on a phone screen. */
export const PDF_COLUMNS = 42;
const PDF_WIDTH_MM = 80;
const PDF_MARGIN_MM = 4;
/** Logo width (and height: the image is square) at the top of the PDF receipt. */
const PDF_LOGO_MM = 30;

/** The receipt as a message: one fact per line, no column alignment (messages use proportional fonts). */
export function ticketText(ticket: Ticket): string {
  const out: string[] = [];
  const blank = () => {
    if (out.length > 0 && out[out.length - 1] !== '') out.push('');
  };
  for (const b of ticket.blocks) {
    switch (b.kind) {
      case 'text':
        out.push(b.text.trim());
        break;
      case 'row':
        // An indented row details the line above it ("2 × 50.00 = 100.00").
        out.push(/^\s/.test(b.left) ? `   ${b.left.trim()} = ${b.right}` : `${b.left}: ${b.right}`);
        break;
      case 'rule':
        blank();
        break;
      case 'banner':
        blank();
        out.push(`*** ${b.text} ***`);
        blank();
        break;
      case 'feed':
      case 'logo':
        break;
    }
  }
  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}

/** The receipt as a PDF page 80 mm wide, as long as the ticket, in a monospace font like the printer. */
export async function ticketPdf(ticket: Ticket, title: string): Promise<Uint8Array> {
  const hasLogo = ticket.blocks.some((b) => b.kind === 'logo');
  const [{ jsPDF }, logo] = await Promise.all([
    import('jspdf'),
    hasLogo ? import('../assets/brand/logo-pdf.png?inline').then((m) => m.default) : null,
  ]);
  const lines = layoutTicket(ticket, PDF_COLUMNS, 'wpc1252');
  const charMm = (PDF_WIDTH_MM - 2 * PDF_MARGIN_MM) / PDF_COLUMNS;
  const fontMm = charMm / 0.6; // Courier advances 0.6 em per character
  const lineMm = (size: number) => fontMm * size * 1.25;
  const logoMm = PDF_LOGO_MM + 2;
  const height = 2 * PDF_MARGIN_MM + lines.reduce((h, l) => h + (l.logo ? (logo ? logoMm : 0) : lineMm(l.size ?? 1)), 0);
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [PDF_WIDTH_MM, Math.max(height, PDF_WIDTH_MM)] });
  pdf.setProperties({ title, creator: 'MD Market POS' });
  let y = PDF_MARGIN_MM;
  for (const line of lines) {
    if (line.logo) {
      if (logo) {
        pdf.addImage(logo, 'PNG', (PDF_WIDTH_MM - PDF_LOGO_MM) / 2, y, PDF_LOGO_MM, PDF_LOGO_MM);
        y += logoMm;
      }
      continue;
    }
    const size = line.size ?? 1;
    pdf.setFont('courier', line.bold ? 'bold' : 'normal');
    pdf.setFontSize((fontMm * size * 72) / 25.4);
    y += lineMm(size);
    pdf.text(pdfText(line.text), PDF_MARGIN_MM, y - fontMm * size * 0.3);
  }
  return new Uint8Array(pdf.output('arraybuffer'));
}

export type SendResult = 'shared' | 'saved' | 'cancelled';

const isAbort = (err: unknown) => err instanceof Error && err.name === 'AbortError';

type ShareNavigator = Navigator & { canShare?: (data: ShareData) => boolean; share?: (data: ShareData) => Promise<void> };

/** Hands a file to the customer: share sheet where there is one, otherwise saves it. */
export async function sendFile(filename: string, data: Uint8Array, mime: string, title: string): Promise<SendResult> {
  const native = nativeBridge();
  if (native?.saveFile) {
    await native.saveFile(filename, data, mime);
    return 'shared';
  }
  const nav = navigator as ShareNavigator;
  const file = new File([data as BlobPart], filename, { type: mime });
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title });
      return 'shared';
    } catch (err) {
      if (isAbort(err)) return 'cancelled';
      // Some systems refuse files they could list: fall back to saving it.
    }
  }
  await saveFile(filename, new Blob([data as BlobPart], { type: mime }));
  return 'saved';
}

/** True when the platform has a share sheet for text (Android app, browsers with Web Share). */
export function canShareText(): boolean {
  return !!nativeBridge()?.shareText || typeof (navigator as ShareNavigator).share === 'function';
}

export async function shareText(text: string, title: string): Promise<SendResult> {
  const native = nativeBridge();
  if (native?.shareText) {
    await native.shareText(text, title);
    return 'shared';
  }
  try {
    await (navigator as ShareNavigator).share!({ text, title });
    return 'shared';
  } catch (err) {
    if (isAbort(err)) return 'cancelled';
    throw err;
  }
}

/** Digits for wa.me: a Haitian 8-digit number gets the 509 country code; empty lets WhatsApp ask. */
export function whatsappNumber(phone: string | null | undefined): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length === 8 ? `509${digits}` : digits;
}

export function whatsappUrl(text: string, phone?: string | null): string {
  return `https://wa.me/${whatsappNumber(phone)}?text=${encodeURIComponent(text)}`;
}

/** Opens WhatsApp (app or WhatsApp Web) on a message ready to send. */
export async function openWhatsApp(text: string, phone?: string | null): Promise<void> {
  const url = whatsappUrl(text, phone);
  const native = nativeBridge();
  if (native?.openUrl) return native.openUrl(url);
  // Electron sends https links to the system browser (apps/desktop/src/main.js).
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // No clipboard permission (Electron denies permissions, old WebViews): the legacy way.
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}
