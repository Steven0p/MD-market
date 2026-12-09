import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { zipStored } from '../src/office/export.ts';
import type { ImportResult } from '../src/office/api.ts';
import {
  IMPORT_MAX_ROWS,
  ImportError,
  importChunks,
  importTemplate,
  mergeResults,
  normalizeHeader,
  parseCsv,
  readSheet,
  sheetToImport,
} from '../src/office/import.ts';

/** Reading a product list from Excel or CSV (SPEC §6.11). */

const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, 'fixtures', name)));
const csv = (text: string) => new TextEncoder().encode(text);
const parse = async (data: Uint8Array) => sheetToImport(await readSheet(data));

const EXPECTED = [
  {
    row: 2,
    name: 'Diri Bon Gou 5 liv',
    barcode: '7460000000011',
    category: 'Grenn',
    salePrice: 125_000,
    costPrice: 98_000,
    taxRate: 1000,
    minStock: 10,
    quickKey: true,
    stock: 40,
  },
  { row: 3, name: 'Kafe "Rebo" 8 oz', barcode: '7460000000097', category: 'Bwason', salePrice: 30_000, costPrice: 22_000, taxRate: 1000, minStock: 5, stock: 12 },
];

describe('product import: reading files', () => {
  it('recognises headers in Kreyòl, French or English', () => {
    expect(normalizeHeader('Pri vant (HTG)')).toBe('privant');
    expect(normalizeHeader('TCA %')).toBe('tca');
    expect(normalizeHeader('Code-barres')).toBe('codebarres');
    expect(normalizeHeader('Catégorie')).toBe('categorie');
  });

  it('reads a CSV saved by Excel in French (Windows-1252, ";", "1 250,00", "10 %")', async () => {
    const result = await parse(fixture('products-excel-fr.csv'));
    expect(result.headerRow).toBe(1);
    expect(result.columns.map((c) => c.field)).toEqual(['name', 'barcode', 'category', 'salePrice', 'costPrice', 'taxRate', 'minStock', 'quickKey', 'stock']);
    expect(result.issues).toEqual([]);
    expect(result.rows).toMatchObject(EXPECTED);
    expect(result.rows[1]!.quickKey).toBeUndefined(); // empty: keep what the product has
  });

  it('reads an .xlsx made by LibreOffice (deflated, shared strings, a percentage cell, numeric barcodes)', async () => {
    const result = await parse(fixture('products-libreoffice.xlsx'));
    expect(result.issues).toEqual([]);
    expect(result.rows).toMatchObject(EXPECTED);
  });

  it('reads its own template back, title lines above the headers included', async () => {
    const result = await parse(importTemplate('MD Market', 'Modèl enpòtasyon pwodwi', 'Ranplase egzanp yo'));
    expect(result.headerRow).toBeGreaterThan(1);
    expect(result.ignored).toEqual([]);
    expect(result.rows).toMatchObject([
      { name: 'Diri Bon Gou 5 liv', barcode: '7460000000011', sku: 'DIRI-5', salePrice: 125_000, costPrice: 98_000, taxRate: 1000, quickKey: true, stock: 40 },
      { name: 'Kafe Rebo 8 oz', barcode: null, sku: null, salePrice: 30_000, taxRate: 1000, stock: 12 },
    ]);
  });

  it('flags rows it cannot read and skips blank lines', async () => {
    const result = await parse(
      csv(
        [
          'Product,Price,Cost,Tax,Barcode,Qty,Notes',
          'Sugar,"1,250.50",900,0,,3,sweet',
          ',100,,,,,',
          'No price,,,,,,',
          'Bad tax,100,,abc,,,',
          'Excel barcode,100,,,"7,46E+12",,',
          'Half,100,,,,2.5,',
          '"Line',
          'break",100,,,,,',
          ',,,,,,',
        ].join('\r\n'),
      ),
    );
    expect(result.ignored).toEqual(['Notes']);
    expect(result.rows).toMatchObject([
      { row: 2, name: 'Sugar', salePrice: 125_050, costPrice: 90_000, taxRate: 0, stock: 3 },
      { row: 8, name: 'Line break', salePrice: 10_000 }, // spreadsheet row, as Excel numbers it
    ]);
    expect(result.issues.map((i) => [i.row, i.issue])).toEqual([
      [3, 'name'],
      [4, 'salePrice'],
      [5, 'taxRate'],
      [6, 'barcode'],
      [7, 'stock'],
    ]);
  });

  it('refuses files it cannot use', async () => {
    const fail = (data: Uint8Array) => parse(data).then(() => null, (e: ImportError) => e.code);
    expect(await fail(csv('a;b;c\n1;2;3\n'))).toBe('NO_HEADER');
    expect(await fail(csv('Non;Pri\n\n;;\n'))).toBe('EMPTY');
    expect(await fail(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1]))).toBe('OLD_EXCEL');
    expect(await fail(zipStored([{ name: 'hello.txt', data: csv('hi') }]))).toBe('BAD_FILE');
  });

  it('parses quoted CSV fields and picks the separator', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
    ]);
    expect(parseCsv('a\tb\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });
  it('sets aside a second row with the same barcode, SKU or (without codes) name, across the whole file', async () => {
    const result = await parse(
      csv(
        [
          'Non;Pri vant;Kòd ba;SKU',
          'Sik;100;111;',
          'Sèl;50;;SL',
          'Bannann;25;;',
          'Sik ankò;100;111;', // same barcode as row 2
          'Sèl fen;50;222;SL', // same SKU as row 3
          'BANNANN;25;;', // same name as row 4, neither has a code
          'Bannann;25;333;', // a code: matched by its code, not its name
        ].join('\n'),
      ),
    );
    expect(result.rows.map((r) => r.row)).toEqual([2, 3, 4, 8]);
    expect(result.issues).toEqual([
      { row: 5, name: 'Sik ankò', issue: 'duplicate', first: 2 },
      { row: 6, name: 'Sèl fen', issue: 'duplicate', first: 3 },
      { row: 7, name: 'BANNANN', issue: 'duplicate', first: 4 },
    ]);
  });

  it('refuses a file with more rows than the limit', async () => {
    const lines = ['Non;Pri vant', ...Array.from({ length: IMPORT_MAX_ROWS + 1 }, (_, i) => `P${i};10`)];
    await expect(parse(csv(lines.join('\n')))).rejects.toMatchObject({ code: 'TOO_MANY' });
  });
});

describe('product import: requests', () => {
  it('splits the rows into requests the server accepts and merges the answers', () => {
    const rows = Array.from({ length: 2500 }, (_, i) => ({ row: i + 2, name: `P${i}`, salePrice: 100 }));
    expect(importChunks(rows).map((c) => c.length)).toEqual([1000, 1000, 500]);

    const answer = (r: Partial<ImportResult>): ImportResult => ({ dryRun: true, created: 0, updated: 0, unchanged: 0, failed: 0, newCategories: [], rows: [], ...r });
    const merged = mergeResults([
      answer({ created: 2, newCategories: ['Grenn'], rows: [{ row: 2, name: 'a', action: 'create' }] }),
      answer({ updated: 1, failed: 1, newCategories: ['grenn', 'Bwason'], rows: [{ row: 1002, name: 'b', action: 'update' }] }),
    ]);
    expect(merged).toMatchObject({ dryRun: true, created: 2, updated: 1, failed: 1, newCategories: ['Grenn', 'Bwason'] });
    expect(merged.rows.map((r) => r.row)).toEqual([2, 1002]);
  });
});
