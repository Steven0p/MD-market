import { formatCents } from '@mdmarket/shared';

/**
 * Report exports (SPEC §7, faz 2): one description of a table, three formats.
 * - CSV: `;` + UTF-8 BOM, what French-locale Excel opens directly.
 * - Excel (.xlsx): real numbers and dates (sums and filters work), header frozen, written here
 *   without a library (a few XML parts in a ZIP "stored" archive).
 * - PDF (A4): jsPDF + autotable, loaded only when someone exports (not in the register bundle).
 * Generated in the browser from the rows already on screen: same labels, same language, same rights.
 */

export type CellKind = 'text' | 'int' | 'money' | 'percent' | 'day';
export type CellValue = string | number | null | undefined;

export interface ExportColumn<T> {
  header: string;
  /** money = integer cents; percent = a number already in % (30.5); day = YYYY-MM-DD. */
  kind?: CellKind;
  value: (row: T) => CellValue;
}

export interface SummaryItem {
  label: string;
  value: CellValue;
  kind?: CellKind;
}

export interface ExportDoc<T> {
  /** File name without extension. */
  filename: string;
  /** Store name, first line of the document. */
  store: string;
  title: string;
  /** Usually the period ("01/12/2026 – 08/12/2026"). */
  subtitle?: string;
  /** "Jenere 08/12/2026 23:10". */
  generated?: string;
  summary?: SummaryItem[];
  columns: ExportColumn<T>[];
  rows: readonly T[];
  /** Optional last row (server totals), aligned with `columns`. */
  totals?: CellValue[];
}

const isNumeric = (kind: CellKind | undefined) => kind === 'int' || kind === 'money' || kind === 'percent';

/** 2026-12-08 → 08/12/2026 (Haitian order). */
export function dayLabel(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : day;
}

/** Text of a cell as people read it (PDF, column widths). */
export function displayCell(value: CellValue, kind: CellKind = 'text'): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') {
    if (kind === 'money') return formatCents(value);
    if (kind === 'percent') return `${value.toLocaleString('fr-FR')} %`;
    if (kind === 'int') return value.toLocaleString('en-US');
    return String(value);
  }
  return kind === 'day' ? dayLabel(value) : value;
}

// ---------------------------------------------------------------- CSV
/** Kept for the older call sites: a CSV column is an export column. */
export type CsvColumn<T> = ExportColumn<T>;

/** Cents as a plain decimal for spreadsheets ("1725.50"). */
export const csvMoney = (cents: number) => (cents / 100).toFixed(2);

const csvCell = (v: CellValue) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const csvValue = (value: CellValue, kind: CellKind = 'text'): CellValue =>
  kind === 'money' && typeof value === 'number' ? csvMoney(value) : value;

/** RFC 4180 CSV with `;` (what French-locale Excel expects) and a BOM so accents survive. */
export function toCsv<T>(columns: ExportColumn<T>[], rows: readonly T[]): string {
  const lines = [columns.map((c) => csvCell(c.header)).join(';')];
  for (const row of rows) lines.push(columns.map((c) => csvCell(csvValue(c.value(row), c.kind))).join(';'));
  return `﻿${lines.join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------- ZIP (stored)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A ZIP archive without compression (method 0): valid for OOXML, tiny code, files stay small. */
export function zipStored(files: { name: string; data: Uint8Array }[], date = new Date()): Uint8Array {
  const enc = new TextEncoder();
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((Math.max(date.getFullYear(), 1980) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = enc.encode(file.name);
    const crc = crc32(file.data);
    const size = file.data.length;

    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, time, true);
    lv.setUint16(12, day, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // made by
    cv.setUint16(6, 20, true); // needed
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, day, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, name.length, true);
    // extra, comment, disk, internal and external attributes: 0
    cv.setUint32(42, offset, true);
    central.set(name, 46);

    locals.push(local, file.data);
    centrals.push(central);
    offset += local.length + size;
  }
  const centralSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + end.length);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

// ---------------------------------------------------------------- Excel
const xml = (s: string) =>
  s
    // Characters XML 1.0 refuses (control codes) would make Excel reject the whole file.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** A1-style column letters: 0 → A, 26 → AA. */
export function columnLetter(index: number): string {
  let s = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Days since 1899-12-30, the Excel date serial of a YYYY-MM-DD. */
export function excelDate(day: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  return (Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - Date.UTC(1899, 11, 30)) / 86_400_000;
}

// Style ids, in the order of <cellXfs> below.
const S = { header: 1, headerRight: 2, money: 3, int: 4, percent: 5, day: 6, title: 7, muted: 8, bold: 9, totalMoney: 10, totalInt: 11, totalPercent: 12 } as const;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="0.0&quot; %&quot;"/><numFmt numFmtId="166" formatCode="dd/mm/yyyy"/></numFmts>
<fonts count="4"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font><font><i/><sz val="10"/><color rgb="FF64748B"/><name val="Calibri"/><family val="2"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top style="thin"><color rgb="FF94A3B8"/></top><bottom style="thin"><color rgb="FF94A3B8"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="13">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>
<xf numFmtId="164" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="3" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="165" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function xlsxCell(ref: string, value: CellValue, kind: CellKind, total: boolean): string {
  if (value === null || value === undefined || value === '') return total ? `<c r="${ref}" s="${S.bold}"/>` : '';
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (kind === 'money') return `<c r="${ref}" s="${total ? S.totalMoney : S.money}"><v>${value / 100}</v></c>`;
    if (kind === 'percent') return `<c r="${ref}" s="${total ? S.totalPercent : S.percent}"><v>${value}</v></c>`;
    return `<c r="${ref}" s="${total ? S.totalInt : S.int}"><v>${value}</v></c>`;
  }
  const text = String(value);
  if (kind === 'day') {
    const serial = excelDate(text);
    if (serial !== null) return `<c r="${ref}" s="${total ? S.bold : S.day}"><v>${serial}</v></c>`;
  }
  return inlineString(ref, text, total ? S.bold : 0);
}

const inlineString = (ref: string, text: string, style: number) =>
  `<c r="${ref}"${style ? ` s="${style}"` : ''} t="inlineStr"><is><t xml:space="preserve">${xml(text)}</t></is></c>`;

/** Excel refuses sheet names over 31 characters or with []:*?/\ . */
export function sheetName(title: string): string {
  return title.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Rapò';
}

export function toXlsx<T>(doc: ExportDoc<T>, now = new Date()): Uint8Array {
  const cols = doc.columns;
  const rows: string[] = [];
  let r = 0;
  const addRow = (cells: string, height?: number) => {
    r++;
    rows.push(`<row r="${r}"${height ? ` ht="${height}" customHeight="1"` : ''}>${cells}</row>`);
  };

  addRow(inlineString(`A1`, doc.store, S.title), 20);
  addRow(inlineString(`A2`, doc.subtitle ? `${doc.title} · ${doc.subtitle}` : doc.title, S.bold));
  if (doc.generated) addRow(inlineString(`A${r + 1}`, doc.generated, S.muted));
  for (const item of doc.summary ?? []) {
    const n = r + 1;
    addRow(inlineString(`A${n}`, item.label, 0) + xlsxCell(`B${n}`, item.value, item.kind ?? 'text', true));
  }
  r++; // blank line before the table
  const headerRow = r + 1;
  addRow(
    cols.map((c, i) => inlineString(`${columnLetter(i)}${headerRow}`, c.header, isNumeric(c.kind) ? S.headerRight : S.header)).join(''),
  );
  for (const row of doc.rows) {
    const n = r + 1;
    addRow(cols.map((c, i) => xlsxCell(`${columnLetter(i)}${n}`, c.value(row), c.kind ?? 'text', false)).join(''));
  }
  const lastDataRow = r;
  if (doc.totals) {
    const n = r + 1;
    addRow(cols.map((c, i) => xlsxCell(`${columnLetter(i)}${n}`, doc.totals![i], c.kind ?? 'text', true)).join(''));
  }

  // Column widths from the longest text people will see (header included), within reason.
  const widths = cols.map((c, i) => {
    let longest = c.header.length;
    for (const row of doc.rows) longest = Math.max(longest, displayCell(c.value(row), c.kind).length);
    if (doc.totals) longest = Math.max(longest, displayCell(doc.totals[i], c.kind).length);
    return Math.min(60, Math.max(9, longest + 2));
  });
  // Column A also holds the summary labels; do not let them stretch the table.
  const lastCol = columnLetter(Math.max(cols.length, 1) - 1);
  const name = sheetName(doc.title);
  const quoted = `'${name.replace(/'/g, "''")}'`;
  const filterRef = `$A$${headerRow}:$${lastCol}$${Math.max(lastDataRow, headerRow)}`;

  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${rows.join('')}</sheetData>
${doc.rows.length ? `<autoFilter ref="${filterRef.replace(/\$/g, '')}"/>` : ''}
<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="${cols.length > 6 ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>
<headerFooter><oddFooter>&amp;L${xml(doc.store)}&amp;R&amp;P / &amp;N</oddFooter></headerFooter>
</worksheet>`;

  const definedNames = [
    doc.rows.length ? `<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">${xml(quoted)}!${filterRef}</definedName>` : '',
    `<definedName name="_xlnm.Print_Titles" localSheetId="0">${xml(quoted)}!$${headerRow}:$${headerRow}</definedName>`,
  ].join('');

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="${xml(name)}" sheetId="1" r:id="rId1"/></sheets>
<definedNames>${definedNames}</definedNames>
</workbook>`;

  const iso = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${xml(doc.title)}</dc:title><dc:creator>${xml(doc.store)}</dc:creator>
<dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified>
</cp:coreProperties>`;

  const enc = new TextEncoder();
  const part = (name: string, text: string) => ({ name, data: enc.encode(text) });
  return zipStored(
    [
      part(
        '[Content_Types].xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`,
      ),
      part(
        '_rels/.rels',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`,
      ),
      part('docProps/core.xml', core),
      part('xl/workbook.xml', workbook),
      part(
        'xl/_rels/workbook.xml.rels',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
      ),
      part('xl/styles.xml', STYLES),
      part('xl/worksheets/sheet1.xml', sheet),
    ],
    now,
  );
}

// ---------------------------------------------------------------- PDF
/**
 * The 14 standard PDF fonts only know Windows-1252: accents (è, ò, é) are fine, arrows are not.
 * Replace what they cannot draw rather than print garbage.
 */
export function pdfText(s: string): string {
  return s
    .replace(/[→⇒]/g, '-')
    .replace(/[   ]/g, ' ')
    .replace(/[^\u0000-ÿ–—‘’“”•…€]/g, '?');
}

export async function toPdf<T>(doc: ExportDoc<T>, labels: { page: string; total: string }): Promise<Uint8Array> {
  const [{ jsPDF }, { autoTable }, { default: logo }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    import('../assets/brand/logo-pdf.png?inline'),
  ]);
  const landscape = doc.columns.length > 6;
  const pdf = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 14;
  pdf.setProperties({ title: pdfText(doc.title), creator: pdfText(doc.store) });

  // Header: store logo, then the store name, the report title and its period.
  const logoMm = 20;
  pdf.addImage(logo, 'PNG', margin, 9, logoMm, logoMm);
  const textX = margin + logoMm + 4;
  pdf.setTextColor(59, 15, 143); // brand purple
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(15);
  pdf.text(pdfText(doc.store), textX, 16);
  pdf.setTextColor(15, 23, 42);
  pdf.setFontSize(12);
  pdf.text(pdfText(doc.title), textX, 23);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(100, 116, 139);
  const meta = [doc.subtitle, doc.generated].filter(Boolean).join('   ·   ');
  if (meta) pdf.text(pdfText(meta), textX, 28.5);
  // Brand line under the header: orange, purple, green as on the store sign.
  const lineY = 32;
  const third = (pageWidth - 2 * margin) / 3;
  ([[238, 138, 16], [59, 15, 143], [34, 164, 71]] as const).forEach(([r, g, b], i) => {
    pdf.setFillColor(r, g, b);
    pdf.rect(margin + i * third, lineY, third, 0.8, 'F');
  });
  let y = 37;

  // Key figures: label/value pairs, four per line.
  const summary = doc.summary ?? [];
  if (summary.length) {
    const perLine = landscape ? 4 : 3;
    const body: string[][] = [];
    for (let i = 0; i < summary.length; i += perLine) {
      body.push(summary.slice(i, i + perLine).flatMap((s) => [pdfText(s.label), pdfText(displayCell(s.value, s.kind))]));
    }
    autoTable(pdf, {
      startY: y,
      body,
      theme: 'plain',
      margin: { left: margin, right: margin },
      styles: { fontSize: 9, cellPadding: { top: 0.8, bottom: 0.8, left: 0, right: 4 }, textColor: [15, 23, 42] },
      didParseCell: (data) => {
        if (data.column.index % 2 === 1) data.cell.styles.fontStyle = 'bold';
        else data.cell.styles.textColor = [100, 116, 139];
      },
    });
    y = (pdf as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4;
  }

  const numeric = doc.columns.map((c) => isNumeric(c.kind));
  const totalPages = '{total_pages}';
  autoTable(pdf, {
    startY: y,
    head: [doc.columns.map((c) => pdfText(c.header))],
    body: doc.rows.map((row) => doc.columns.map((c) => pdfText(displayCell(c.value(row), c.kind)))),
    foot: doc.totals ? [doc.columns.map((c, i) => pdfText(i === 0 && !doc.totals![0] ? labels.total : displayCell(doc.totals![i], c.kind)))] : undefined,
    showFoot: 'lastPage',
    showHead: 'everyPage',
    theme: 'striped',
    margin: { left: margin, right: margin, bottom: 18 },
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 1.6, overflow: 'linebreak', textColor: [15, 23, 42] },
    headStyles: { fillColor: [59, 15, 143], textColor: 255, fontStyle: 'bold' },
    footStyles: { fillColor: [226, 232, 240], textColor: [15, 23, 42], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [247, 244, 252] },
    didParseCell: (data) => {
      if (numeric[data.column.index]) data.cell.styles.halign = 'right';
    },
    didDrawPage: () => {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(100, 116, 139);
      pdf.text(pdfText(`${doc.store} · ${doc.title}`), margin, pageHeight - 8);
      const page = `${labels.page} ${pdf.getNumberOfPages()} / ${totalPages}`;
      pdf.text(pdfText(page), pageWidth - margin, pageHeight - 8, { align: 'right' });
    },
  });
  pdf.putTotalPages(totalPages);
  return new Uint8Array(pdf.output('arraybuffer'));
}

// ---------------------------------------------------------------- one entry point
export type ExportFormat = 'csv' | 'xlsx' | 'pdf';

export const EXPORT_TYPES: Record<ExportFormat, string> = {
  csv: 'text/csv;charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

export async function buildExport<T>(
  format: ExportFormat,
  doc: ExportDoc<T>,
  labels: { page: string; total: string },
): Promise<{ filename: string; blob: Blob }> {
  const filename = `${doc.filename}.${format}`;
  if (format === 'csv') return { filename, blob: new Blob([toCsv(doc.columns, doc.rows)], { type: EXPORT_TYPES.csv }) };
  const bytes = format === 'xlsx' ? toXlsx(doc) : await toPdf(doc, labels);
  return { filename, blob: new Blob([bytes as BlobPart], { type: EXPORT_TYPES[format] }) };
}
