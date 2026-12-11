import type { LocalCategory, LocalProduct } from '../db/local.ts';
import { normalize } from '../lib/format.ts';

/**
 * In-memory catalogue for the register. 10 000 products search in well under
 * 300 ms (SPEC non-functional requirement) because nothing touches IndexedDB per keystroke.
 */
export interface Catalogue {
  products: LocalProduct[];
  categories: LocalCategory[];
  quickKeys: LocalProduct[];
  /** Exact barcode / SKU lookup (scanner). */
  byCode(code: string): LocalProduct | undefined;
  search(query: string, options?: { categoryId?: string | null; limit?: number }): LocalProduct[];
}

/**
 * What was typed or scanned in the search box: "3*7501234567890" sells 3 of that product.
 * Something a product is called ("6x330ml") is never read as a quantity.
 */
export function readQuery(catalogue: Catalogue, input: string): { qty: number; code: string } {
  const text = input.trim();
  const m = text.match(/^(\d{1,5})\s*[*xX]\s*(.+)$/);
  if (!m || Number(m[1]) === 0) return { qty: 1, code: text };
  if (catalogue.byCode(text) || catalogue.search(text, { limit: 1 }).length > 0) return { qty: 1, code: text };
  return { qty: Number(m[1]), code: m[2]!.trim() };
}

export function buildCatalogue(products: LocalProduct[], categories: LocalCategory[]): Catalogue {
  const active = products.filter((p) => p.active).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const codes = new Map<string, LocalProduct>();
  for (const p of active) {
    if (p.barcode) codes.set(p.barcode, p);
    if (p.sku && !codes.has(p.sku)) codes.set(p.sku, p);
  }
  const index = active.map((p) => ({ p, text: normalize(`${p.name} ${p.sku ?? ''} ${p.barcode ?? ''}`), name: normalize(p.name) }));

  return {
    products: active,
    categories: categories.filter((c) => c.active).sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    quickKeys: active.filter((p) => p.quickKey),
    byCode: (code) => codes.get(code.trim()),
    search(query, options = {}) {
      const limit = options.limit ?? 60;
      const tokens = normalize(query).split(/\s+/).filter(Boolean);
      const results: { p: LocalProduct; score: number }[] = [];
      for (const entry of index) {
        if (options.categoryId && entry.p.categoryId !== options.categoryId) continue;
        if (!tokens.every((t) => entry.text.includes(t))) continue;
        const score = tokens.length && entry.name.startsWith(tokens[0]!) ? 0 : 1;
        results.push({ p: entry.p, score });
      }
      results.sort((a, b) => a.score - b.score);
      return results.slice(0, limit).map((r) => r.p);
    },
  };
}
