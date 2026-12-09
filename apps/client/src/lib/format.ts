import { formatCents } from '@mdmarket/shared';

export const money = (cents: number): string => formatCents(cents);
export const htg = (cents: number): string => `${formatCents(cents)} HTG`;
export const usd = (cents: number): string => `${formatCents(cents)} USD`;

/** Parses "1725", "1 725,50" or "1,725.50" into cents. Returns null when invalid. */
export function parseMoney(input: string): number | null {
  const raw = input.trim().replace(/\s/g, '');
  if (!raw) return null;
  // Accept both "1,725.50" and "1725,50": the last separator followed by 1-2 digits is the decimal one.
  const m = raw.match(/^(\d{1,3}(?:[.,]\d{3})*|\d+)(?:[.,](\d{1,2}))?$/);
  if (!m) return null;
  const units = Number(m[1]!.replace(/[.,]/g, ''));
  const decimals = m[2] ? Number(m[2].padEnd(2, '0')) : 0;
  const cents = units * 100 + decimals;
  return Number.isSafeInteger(cents) ? cents : null;
}

/** Haitian style: 08/12/2026 14:35, in the store's time zone. */
export function formatDateTime(iso: string | Date, timeZone?: string): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return new Intl.DateTimeFormat('fr-HT', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone,
  }).format(d);
}

export function formatTime(iso: string | Date, timeZone?: string): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return new Intl.DateTimeFormat('fr-HT', { timeStyle: 'short', timeZone }).format(d);
}

/** Lower-case, accent-free text for search (“Kafé” matches “kafe”). */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}
