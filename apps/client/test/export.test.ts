import { crc32 as nodeCrc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  columnLetter,
  crc32,
  displayCell,
  type ExportDoc,
  excelDate,
  pdfText,
  sheetName,
  toCsv,
  toPdf,
  toXlsx,
  zipStored,
} from '../src/office/export.ts';

/** Reads a stored (method 0) ZIP back: name → text. Enough to inspect what toXlsx wrote. */
function unzipStored(zip: Uint8Array): Map<string, string> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const dec = new TextDecoder();
  const out = new Map<string, string>();
  // End of central directory: last 22 bytes (no comment).
  const end = zip.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 24, true);
    const nameLen = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = dec.decode(zip.subarray(at + 46, at + 46 + nameLen));
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = zip.subarray(start, start + size);
    expect(nodeCrc32(data)).toBe(crc);
    out.set(name, dec.decode(data));
    at += 46 + nameLen;
  }
  return out;
}

interface Row {
  day: string;
  name: string;
  count: number;
  total: number;
  margin: number;
}

const doc: ExportDoc<Row> = {
  filename: 'test',
  store: 'MD Market',
  title: 'Vant pa jou',
  subtitle: '01/12/2026 – 08/12/2026',
  generated: 'Jenere 08/12/2026 23:10',
  summary: [{ label: 'Total vant', kind: 'money', value: 172550 }],
  columns: [
    { header: 'Jou', kind: 'day', value: (r) => r.day },
    { header: 'Pwodwi', value: (r) => r.name },
    { header: 'Kantite', kind: 'int', value: (r) => r.count },
    { header: 'Total', kind: 'money', value: (r) => r.total },
    { header: 'Maj', kind: 'percent', value: (r) => r.margin },
  ],
  rows: [
    { day: '2026-12-07', name: 'Kafé "Rebo" <8 oz> & sik', count: 1200, total: 172550, margin: 30.5 },
    { day: '2026-12-08', name: 'Sèl', count: 3, total: -1050, margin: 0 },
  ],
  totals: [null, null, 1203, 171500, 30.2],
};

describe('export helpers', () => {
  it('computes the standard CRC-32 and letters for columns', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect([0, 25, 26, 27, 701, 702].map(columnLetter)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
  });

  it('turns days into Excel serials and display text', () => {
    expect(excelDate('2024-01-01')).toBe(45292);
    expect(excelDate('1900-03-01')).toBe(61);
    expect(excelDate('8 desanm')).toBeNull();
    expect(displayCell(172550, 'money')).toBe('1,725.50');
    expect(displayCell(1200, 'int')).toBe('1,200');
    expect(displayCell(30.5, 'percent')).toBe('30,5 %');
    expect(displayCell('2026-12-08', 'day')).toBe('08/12/2026');
    expect(displayCell(null, 'money')).toBe('');
  });

  it('keeps sheet names and PDF text within what the formats accept', () => {
    expect(sheetName('Vant pa pwodwi · Sa ki vann plis [desanm]')).toHaveLength(31);
    expect(sheetName('a/b:c')).toBe('a b c');
    expect(pdfText('01/12 → 08/12 · Kès è ò — 5 €')).toBe('01/12 - 08/12 · Kès è ò — 5 €');
    expect(pdfText('漢')).toBe('?');
  });

  it('writes money as decimals in CSV', () => {
    expect(toCsv(doc.columns, doc.rows)).toBe(
      '﻿Jou;Pwodwi;Kantite;Total;Maj\r\n2026-12-07;"Kafé ""Rebo"" <8 oz> & sik";1200;1725.50;30.5\r\n2026-12-08;Sèl;3;-10.50;0\r\n',
    );
  });
});

describe('zip and xlsx', () => {
  it('reads back what zipStored wrote', () => {
    const files = unzipStored(
      zipStored([
        { name: 'a.txt', data: new TextEncoder().encode('bonjou') },
        { name: 'dosye/è.xml', data: new TextEncoder().encode('<x/>') },
      ]),
    );
    expect([...files.entries()]).toEqual([
      ['a.txt', 'bonjou'],
      ['dosye/è.xml', '<x/>'],
    ]);
  });

  it('builds a workbook with typed cells, a frozen header and totals', () => {
    const files = unzipStored(toXlsx(doc, new Date('2026-12-08T23:10:00Z')));
    expect([...files.keys()].sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'docProps/core.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    const sheet = files.get('xl/worksheets/sheet1.xml')!;
    // Rows: 1 store, 2 title, 3 generated, 4 summary, 5 blank, 6 header, 7–8 data, 9 totals.
    expect(sheet).toContain('<c r="A1" s="7" t="inlineStr"><is><t xml:space="preserve">MD Market</t></is></c>');
    expect(sheet).toContain('Vant pa jou · 01/12/2026 – 08/12/2026');
    expect(sheet).toContain('<c r="B4" s="10"><v>1725.5</v></c>');
    expect(sheet).toContain('<pane ySplit="6" topLeftCell="A7" activePane="bottomLeft" state="frozen"/>');
    expect(sheet).toContain('<c r="C6" s="2" t="inlineStr">'); // numeric header aligned right
    expect(sheet).toContain(`<c r="A7" s="6"><v>${excelDate('2026-12-07')}</v></c>`);
    expect(sheet).toContain('Kafé &quot;Rebo&quot; &lt;8 oz&gt; &amp; sik');
    expect(sheet).toContain('<c r="C7" s="4"><v>1200</v></c>');
    expect(sheet).toContain('<c r="D7" s="3"><v>1725.5</v></c>');
    expect(sheet).toContain('<c r="E7" s="5"><v>30.5</v></c>');
    expect(sheet).toContain('<c r="D8" s="3"><v>-10.5</v></c>');
    expect(sheet).toContain('<c r="D9" s="10"><v>1715</v></c>');
    expect(sheet).toContain('<autoFilter ref="A6:E8"/>');
    expect(sheet).not.toContain('<row r="5"');
    const workbook = files.get('xl/workbook.xml')!;
    expect(workbook).toContain('<sheet name="Vant pa jou" sheetId="1" r:id="rId1"/>');
    expect(workbook).toContain("'Vant pa jou'!$6:$6");
  });
});

describe('pdf', () => {
  it('draws the title, the rows and the totals on A4', async () => {
    const bytes = await toPdf(doc, { page: 'Paj', total: 'Total' });
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text.startsWith('%PDF-')).toBe(true);
    expect(text).toMatch(/MediaBox \[0 0 595\.2\d* 841\.8\d*\]/); // A4 portrait
    // jsPDF does not compress by default: the drawn strings are readable in the file.
    for (const s of ['MD Market', 'Vant pa jou', 'Total vant', '1,725.50', '08/12/2026', '1,715.00', 'Paj 1 / 1']) {
      expect(text).toContain(s);
    }
  });

  it('turns wide tables to landscape', async () => {
    const wide: ExportDoc<Row> = { ...doc, summary: undefined, totals: undefined, columns: [...doc.columns, ...doc.columns.slice(0, 2)] };
    const text = new TextDecoder('latin1').decode(await toPdf(wide, { page: 'Paj', total: 'Total' }));
    expect(text).toMatch(/MediaBox \[0 0 841\.8\d* 595\.2\d*\]/);
  });
});
