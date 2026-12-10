import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { codedMessage, FRENCH_ERROR_CODES } from '../src/i18n/errors.ts';
import { fr } from '../src/i18n/fr.ts';
import { ht, type MessageKey } from '../src/i18n/ht.ts';
import { translate, useLang } from '../src/i18n/index.ts';
import { ApiError, NetworkError } from '../src/lib/api.ts';
import { errorText } from '../src/lib/error-text.ts';
import { describeAudit, describeEntry } from '../src/office/audit-text.ts';

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
const sources = (dir: string) => files(join(import.meta.dirname, dir)).map((f) => readFileSync(f, 'utf8'));

describe('error messages', () => {
  afterEach(() => useLang.setState({ lang: 'ht' }));

  it('every error code a person can meet has a French message', () => {
    const codes = new Set<string>();
    // The code is the first argument in capitals of the call that raises the error.
    const raise = /\b(?:AppError|CheckoutError|badRequest|unauthorized|forbidden|notFound|conflict)\(\s*(?:[^;]*?)'([A-Z][A-Z_]{3,})'/g;
    for (const text of [...sources('../../api/src'), ...sources('../src')]) for (const m of text.matchAll(raise)) codes.add(m[1]!);
    expect(codes.size).toBeGreaterThan(50);
    expect([...codes].filter((c) => !FRENCH_ERROR_CODES.has(c)).sort()).toEqual([]);
  });

  it('follows the language of the screen, with the values of the error', () => {
    const locked = new ApiError(401, 'ACCOUNT_LOCKED', 'Kont lan bloke. Eseye ankò nan 12 minit.', { minutes: 12 });
    expect(errorText(locked)).toBe('Kont lan bloke. Eseye ankò nan 12 minit.');
    useLang.setState({ lang: 'fr' });
    expect(errorText(locked)).toContain('dans 12 min');
    expect(errorText(new NetworkError('x'))).toBe(fr['common.offlineAction']);
    // A code without a French message keeps the one of the server.
    expect(codedMessage('fr', { code: 'SOMETHING_NEW', message: 'Yon lòt erè' })).toBe('Yon lòt erè');
  });

  it('a register that was turned off is not told "no permission"', () => {
    expect(errorText(new ApiError(403, 'DEVICE_DISABLED', 'Aparèy la pa aktif'))).toBe('Aparèy la pa aktif');
    expect(errorText(new ApiError(403, 'FORBIDDEN', 'x'))).toBe(ht['office.forbidden']);
  });
});

describe('translations', () => {
  it('say the same things in both languages, with the same blanks', () => {
    expect(Object.keys(fr).sort()).toEqual(Object.keys(ht).sort());
    const blanks = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort();
    for (const key of Object.keys(ht) as MessageKey[]) expect(blanks(fr[key]), key).toEqual(blanks(ht[key]));
  });
});

describe('journal', () => {
  const t = (key: MessageKey) => translate('ht', key);

  it('reads in words: amounts in gourdes, from → to, no ids', () => {
    const text = describeAudit({ name: 'Diri', salePrice: { from: 10_000, to: 12_500 }, costPrice: { from: 5, to: 5 }, productId: 'abc', restock: false }, t);
    expect(text).toContain('Diri');
    expect(text).toMatch(/100\.00 → 125\.00/);
    expect(text).not.toMatch(/abc|productId|salePrice|costPrice|restock|false/);
  });

  it('says which settings or fields changed, and whether something was switched off', () => {
    expect(describeAudit({ changes: { usdRate: 135, usdEnabled: false, defaultTaxRate: 1000, address: '' } }, t)).toBe(
      'To dola a (HTG pou 1 USD): 135 · Aksepte dola ameriken: non · TCA pa defo (%): 10 · Adrès: —',
    );
    expect(describeAudit({ changed: ['name', 'role', 'minStock'], role: { from: 'cashier', to: 'manager' } }, t)).toBe(
      'chanje: non, Stock minimòm · wòl: Kesye → Manadjè',
    );
    expect(describeAudit({ active: false }, t)).toBe('aktif: non');
  });

  it('starts with what the entry is about, once', () => {
    const entry = { entityName: 'Diri 1 mamit', userName: 'Jean', detail: { salePrice: { from: 10_000, to: 12_500 } } };
    expect(describeEntry(entry, t)).toBe('Diri 1 mamit · pri vant: 100.00 → 125.00');
    expect(describeEntry({ ...entry, detail: { name: 'Diri 1 mamit' } }, t)).toBe('non: Diri 1 mamit');
    expect(describeEntry({ entityName: 'Jean', userName: 'Jean', detail: null }, t)).toBe('');
  });

  it('is empty when there is nothing to say', () => {
    expect(describeAudit(null, t)).toBe('');
    expect(describeAudit({ saleId: 'x' }, t)).toBe('');
  });
});
