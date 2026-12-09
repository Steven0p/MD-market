import { PRODUCT_IMPORT_MAX_ROWS, type ProductImportRow, productImportRowSchema } from '@mdmarket/shared';
import { parseMoney } from '../lib/format.ts';
import type { ImportResult } from './api.ts';
import { type ExportColumn, toXlsx } from './export.ts';

/**
 * Reads a product list from Excel (.xlsx) or CSV for the import (SPEC §6.11): no library, the
 * browser inflates the .xlsx (DecompressionStream) and the sheet XML is read with patterns. Headers
 * are recognised in Kreyòl, French or English; each row becomes a ProductImportRow or an issue.
 */

export type Cell = string | number;
export type ImportField = 'name' | 'barcode' | 'sku' | 'category' | 'salePrice' | 'costPrice' | 'taxRate' | 'minStock' | 'quickKey' | 'stock';

/** Accepted headers, normalised (lower case, no accents, letters and digits only, no "(…)"). */
const HEADERS: Record<ImportField, string[]> = {
  name: ['non', 'nom', 'name', 'pwodwi', 'produit', 'product', 'nonpwodwi', 'nomduproduit', 'designation', 'description', 'deskripsyon', 'libelle', 'article', 'atik'],
  barcode: ['kodba', 'kodbar', 'codebarre', 'codebarres', 'codeabarres', 'barcode', 'ean', 'ean13', 'upc', 'gtin'],
  sku: ['sku', 'referans', 'reference', 'ref', 'kod', 'code', 'kodenten', 'codeinterne'],
  category: ['kategori', 'categorie', 'category', 'famille', 'fanmi', 'rayon', 'gwoup', 'groupe'],
  salePrice: ['privant', 'pri', 'prix', 'prixvente', 'prixdevente', 'prixttc', 'pv', 'price', 'saleprice', 'sellingprice'],
  costPrice: ['priachte', 'prixachat', 'prixdachat', 'prixderevient', 'prirevyen', 'cout', 'cost', 'costprice', 'pa'],
  taxRate: ['tca', 'tva', 'taks', 'taxe', 'tax', 'taxrate'],
  minStock: ['stockminimom', 'stockminimum', 'stockmin', 'minstock', 'minimom', 'minimum', 'seuil', 'alerte'],
  quickKey: ['boutonrapid', 'boutonrapide', 'quickkey', 'rapid', 'rapide', 'favori'],
  stock: ['stock', 'stockinisyal', 'stockinitial', 'kantite', 'quantite', 'qte', 'qty', 'quantity'],
};

export function normalizeHeader(text: string): string {
  return text
    .replace(/\([^)]*\)/g, '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const FIELD_OF = new Map<string, ImportField>(
  (Object.entries(HEADERS) as [ImportField, string[]][]).flatMap(([field, names]) => names.map((n) => [n, field] as const)),
);

// ---------------------------------------------------------------- CSV

/** Excel in French saves CSV in Windows-1252 with ";": both are handled. */
export function decodeText(data: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    text = new TextDecoder('windows-1252').decode(data);
  }
  return text.replace(/^\uFEFF/, '');
}

export function parseCsv(text: string): string[][] {
  const firstLine = text.split(/\r?\n/).find((l) => l.trim()) ?? '';
  const count = (sep: string) => firstLine.split('"').filter((_, i) => i % 2 === 0).join('').split(sep).length - 1;
  const sep = [';', ',', '\t'].reduce((best, s) => (count(s) > count(best) ? s : best), ';');

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------- XLSX

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The files of a ZIP archive (stored or deflated), read from its central directory. */
export async function unzip(data: Uint8Array): Promise<Map<string, Uint8Array>> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let end = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ImportError('BAD_FILE');
  const entries = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files = new Map<string, Uint8Array>();
  for (let n = 0; n < entries; n++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new ImportError('BAD_FILE');
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const skip = nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(data.subarray(at + 46, at + 46 + nameLength));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = data.subarray(start, start + size);
    if (method === 0) files.set(name, raw);
    else if (method === 8) files.set(name, await inflateRaw(raw));
    at += 46 + skip;
  }
  return files;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const xmlText = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e.toLowerCase()]!,
  );
/** All <t> texts of a rich-text block, phonetic guides left out. */
const texts = (xml: string) =>
  xmlText([...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));
const attr = (attrs: string, name: string) => attrs.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];

export function columnIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/)?.[0] ?? 'A';
  return [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
}

/** The first sheet as rows of cells: numbers for numeric cells, text otherwise. */
export async function readXlsx(data: Uint8Array): Promise<Cell[][]> {
  const files = await unzip(data);
  const read = (path: string) => {
    const f = files.get(path);
    return f ? new TextDecoder().decode(f) : undefined;
  };
  const workbook = read('xl/workbook.xml');
  if (!workbook) throw new ImportError('BAD_FILE');
  const rid = attr(workbook.match(/<sheet\b([^>]*)\/?>/)?.[1] ?? '', 'r:id');
  const rels = read('xl/_rels/workbook.xml.rels') ?? '';
  const target = [...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => m[1]!).find((a) => attr(a, 'Id') === rid);
  const href = target ? attr(target, 'Target')! : 'worksheets/sheet1.xml';
  const sheet = read(href.startsWith('/') ? href.slice(1) : `xl/${href}`);
  if (!sheet) throw new ImportError('BAD_FILE');
  const shared = [...(read('xl/sharedStrings.xml') ?? '').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]!));

  const rows: Cell[][] = [];
  let next = 0;
  for (const m of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(m[1]!, 'r') ?? next + 1) - 1;
    next = r + 1;
    const cells: Cell[] = [];
    let col = 0;
    for (const c of (m[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(c[1]!, 'r');
      col = ref ? columnIndex(ref) : col;
      const type = attr(c[1]!, 't');
      const body = c[2] ?? '';
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let value: Cell = '';
      if (type === 's') value = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') value = texts(body.match(/<is>([\s\S]*?)<\/is>/)?.[1] ?? '');
      else if (type === 'str') value = xmlText(v ?? '');
      else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
      else if (type !== 'e' && v !== undefined && v !== '') value = Number(v);
      cells[col] = value;
      col++;
    }
    rows[r] = Array.from(cells, (x) => x ?? '');
  }
  return Array.from(rows, (x) => x ?? []);
}

// ---------------------------------------------------------------- rows

/** Limits of one file: above them the file is refused before anything is sent. */
export const IMPORT_MAX_BYTES = 10 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 5000;

export class ImportError extends Error {
  constructor(readonly code: 'BAD_FILE' | 'OLD_EXCEL' | 'NO_HEADER' | 'EMPTY' | 'TOO_MANY' | 'TOO_BIG') {
    super(code);
  }
}

export interface RowIssue {
  row: number;
  name: string;
  /** i18n key under office.import.issue.* */
  issue: 'name' | 'salePrice' | 'costPrice' | 'taxRate' | 'minStock' | 'stock' | 'barcode' | 'invalid' | 'duplicate';
  /** For a duplicate: the row that has the same code (or name) first. */
  first?: number;
}

export interface ParsedImport {
  /** 1-based line of the header row. */
  headerRow: number;
  columns: { field: ImportField; header: string }[];
  ignored: string[];
  rows: ProductImportRow[];
  issues: RowIssue[];
}

/** Reads the file (by content: "PK" is an .xlsx, anything else CSV). */
export async function readSheet(data: Uint8Array): Promise<Cell[][]> {
  if (data.length > IMPORT_MAX_BYTES) throw new ImportError('TOO_BIG');
  if (data[0] === 0x50 && data[1] === 0x4b) return readXlsx(data);
  if (data[0] === 0xd0 && data[1] === 0xcf) throw new ImportError('OLD_EXCEL'); // .xls (BIFF), not supported
  return parseCsv(decodeText(data));
}

/** Empty or spaces only (typed as a guard so the callers' other branch has a Cell). */
const isBlank = (c: Cell | undefined): c is undefined => c === undefined || String(c).trim() === '';
const text = (c: Cell | undefined) => (c === undefined ? '' : typeof c === 'number' ? String(c) : c.trim());
/** Names and categories: line breaks and repeated spaces become one space. */
const oneLine = (c: Cell | undefined) => text(c).replace(/\s+/g, ' ');

/** Barcodes typed as numbers in Excel: 7.46E+12 → "7460000000011" when the digits are all there. */
function codeText(c: Cell | undefined): string | null | 'BAD' {
  if (isBlank(c)) return null;
  if (typeof c === 'number') return Number.isSafeInteger(c) ? String(c) : 'BAD';
  const s = c.trim();
  return /^\d+(?:[.,]\d+)?e\+?\d+$/i.test(s) ? 'BAD' : s;
}

function money(c: Cell | undefined): number | null | undefined {
  if (isBlank(c)) return undefined;
  if (typeof c === 'number') return c >= 0 && Number.isFinite(c) ? Math.round(c * 100) : null;
  return parseMoney(c.replace(/\b(htg|gdes?|gourdes?)\b|[$\u00a0\s]/gi, ''));
}

/** "10", "10 %", "10,5" or an Excel percentage cell (0.1) → basis points. */
function taxRate(c: Cell | undefined): number | null | undefined {
  if (isBlank(c)) return undefined;
  let pct: number;
  if (typeof c === 'number') pct = c > 0 && c <= 1 ? c * 100 : c;
  else {
    const s = c.replace(/[%\s]/g, '').replace(',', '.');
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    pct = Number(s);
  }
  const bp = Math.round(pct * 100);
  return bp >= 0 && bp <= 10_000 ? bp : null;
}

function int(c: Cell | undefined): number | null | undefined {
  if (isBlank(c)) return undefined;
  const n = typeof c === 'number' ? c : Number(c.replace(/\s/g, '').replace(',', '.'));
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function yes(c: Cell | undefined): boolean | undefined {
  if (isBlank(c)) return undefined;
  return ['wi', 'oui', 'yes', 'y', 'o', 'x', '1', 'true', 'vrai'].includes(text(c).toLowerCase());
}

/** Finds the header row (the first with a name and a sale price column) and turns the rows below into import rows. */
export function sheetToImport(sheet: Cell[][]): ParsedImport {
  let headerIndex = -1;
  let map = new Map<number, ImportField>();
  for (let r = 0; r < Math.min(sheet.length, 30); r++) {
    const fields = new Map<number, ImportField>();
    (sheet[r] ?? []).forEach((c, i) => {
      const field = FIELD_OF.get(normalizeHeader(text(c)));
      if (field && ![...fields.values()].includes(field)) fields.set(i, field);
    });
    const found = new Set(fields.values());
    if (found.has('name') && found.has('salePrice')) {
      headerIndex = r;
      map = fields;
      break;
    }
  }
  if (headerIndex < 0) throw new ImportError('NO_HEADER');
  const header = sheet[headerIndex]!;
  const columns = [...map].map(([i, field]) => ({ field, header: text(header[i]) }));
  const ignored = header.map((c, i) => (map.has(i) || isBlank(c) ? '' : text(c))).filter(Boolean);
  const col = (row: Cell[], field: ImportField) => {
    const i = [...map].find(([, f]) => f === field)?.[0];
    return i === undefined ? undefined : row[i];
  };

  const rows: ProductImportRow[] = [];
  const issues: RowIssue[] = [];
  for (let r = headerIndex + 1; r < sheet.length; r++) {
    const cells = sheet[r] ?? [];
    if (cells.every(isBlank)) continue;
    const line = r + 1;
    const name = oneLine(col(cells, 'name'));
    const flag = (issue: RowIssue['issue']) => issues.push({ row: line, name, issue });
    if (!name) {
      flag('name');
      continue;
    }
    const salePrice = money(col(cells, 'salePrice'));
    if (salePrice == null) {
      flag('salePrice');
      continue;
    }
    const costPrice = money(col(cells, 'costPrice'));
    const tax = taxRate(col(cells, 'taxRate'));
    const minStock = int(col(cells, 'minStock'));
    const stock = int(col(cells, 'stock'));
    const barcode = codeText(col(cells, 'barcode'));
    const sku = codeText(col(cells, 'sku'));
    if (costPrice === null) flag('costPrice');
    else if (tax === null) flag('taxRate');
    else if (minStock === null) flag('minStock');
    else if (stock === null) flag('stock');
    else if (barcode === 'BAD' || sku === 'BAD') flag('barcode');
    else {
      const candidate = {
        row: line,
        name,
        barcode,
        sku,
        category: oneLine(col(cells, 'category')) || null,
        salePrice,
        costPrice,
        taxRate: tax,
        minStock,
        quickKey: yes(col(cells, 'quickKey')),
        stock,
      };
      const parsed = productImportRowSchema.safeParse(candidate);
      if (parsed.success) rows.push(parsed.data);
      else flag('invalid');
    }
  }
  if (rows.length === 0 && issues.length === 0) throw new ImportError('EMPTY');
  if (rows.length > IMPORT_MAX_ROWS) throw new ImportError('TOO_MANY');
  const unique = withoutDuplicates(rows, issues);
  issues.sort((a, b) => a.row - b.row);
  return { headerRow: headerIndex + 1, columns, ignored, rows: unique, issues };
}

/**
 * A second row with the same barcode, SKU or (for rows with neither) name is set aside, for the
 * whole file: the server checks this too, but only inside one request of PRODUCT_IMPORT_MAX_ROWS.
 */
function withoutDuplicates(rows: ProductImportRow[], issues: RowIssue[]): ProductImportRow[] {
  const seen = new Map<string, number>();
  return rows.filter((r) => {
    const codes = [r.barcode ? `b:${r.barcode}` : '', r.sku ? `s:${r.sku}` : ''].filter(Boolean);
    const keys = codes.length ? codes : [`n:${r.name.toLowerCase()}`];
    const first = keys.map((k) => seen.get(k)).find((n) => n !== undefined);
    if (first !== undefined) {
      issues.push({ row: r.row, name: r.name, issue: 'duplicate', first });
      return false;
    }
    for (const k of keys) seen.set(k, r.row);
    return true;
  });
}

/** The rows in requests the server accepts. */
export function importChunks(rows: ProductImportRow[], size = PRODUCT_IMPORT_MAX_ROWS): ProductImportRow[][] {
  return Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size));
}

/** One result for a file sent in several requests (new categories counted once). */
export function mergeResults(results: ImportResult[]): ImportResult {
  const categories = new Map<string, string>();
  for (const r of results) for (const c of r.newCategories) if (!categories.has(c.toLowerCase())) categories.set(c.toLowerCase(), c);
  return {
    dryRun: results.every((r) => r.dryRun),
    created: results.reduce((n, r) => n + r.created, 0),
    updated: results.reduce((n, r) => n + r.updated, 0),
    unchanged: results.reduce((n, r) => n + r.unchanged, 0),
    failed: results.reduce((n, r) => n + r.failed, 0),
    newCategories: [...categories.values()],
    rows: results.flatMap((r) => r.rows),
  };
}

// ---------------------------------------------------------------- template

interface TemplateRow {
  name: string;
  barcode: string;
  sku: string;
  category: string;
  salePrice: number;
  costPrice: number;
  taxRate: number;
  minStock: number;
  quickKey: string;
  stock: number;
}

/** The headers the template uses (any of HEADERS is accepted when reading). */
const TEMPLATE_COLUMNS: ExportColumn<TemplateRow>[] = [
  { header: 'Non', value: (r) => r.name },
  { header: 'Kòd ba', value: (r) => r.barcode },
  { header: 'SKU', value: (r) => r.sku },
  { header: 'Kategori', value: (r) => r.category },
  { header: 'Pri vant (HTG)', kind: 'money', value: (r) => r.salePrice },
  { header: 'Pri achte (HTG)', kind: 'money', value: (r) => r.costPrice },
  { header: 'TCA %', kind: 'percent', value: (r) => r.taxRate },
  { header: 'Stock minimòm', kind: 'int', value: (r) => r.minStock },
  { header: 'Bouton rapid', value: (r) => r.quickKey },
  { header: 'Stock inisyal', kind: 'int', value: (r) => r.stock },
];

const TEMPLATE_EXAMPLES: TemplateRow[] = [
  { name: 'Diri Bon Gou 5 liv', barcode: '7460000000011', sku: 'DIRI-5', category: 'Grenn', salePrice: 125_000, costPrice: 98_000, taxRate: 10, minStock: 10, quickKey: 'wi', stock: 40 },
  { name: 'Kafe Rebo 8 oz', barcode: '', sku: '', category: 'Bwason', salePrice: 30_000, costPrice: 22_000, taxRate: 10, minStock: 5, quickKey: '', stock: 12 },
];

/** An .xlsx with the expected columns and two example rows to replace. */
export function importTemplate(store: string, title: string, note: string): Uint8Array {
  return toXlsx({
    filename: 'modèl-pwodwi',
    store,
    title,
    generated: note,
    columns: TEMPLATE_COLUMNS,
    rows: TEMPLATE_EXAMPLES,
  });
}

