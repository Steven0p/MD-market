/** SPEC §4.1: `<device prefix>-<YYYYMMDD>-<4+ digit sequence>`, e.g. `K1-20261208-0042`. */
export const SALE_NUMBER_RE = /^[A-Z0-9]{1,6}-\d{8}-\d{4,6}$/;
export const DEVICE_PREFIX_RE = /^[A-Z0-9]{1,6}$/;

export function localDateKey(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}${get('month')}${get('day')}`;
}

export function formatSaleNumber(prefix: string, date: Date, sequence: number, timeZone: string): string {
  return `${prefix}-${localDateKey(date, timeZone)}-${String(sequence).padStart(4, '0')}`;
}
