import { inArray, sql } from 'drizzle-orm';
import type { DB } from '../../db/client.ts';
import { stockMoves } from '../../db/schema.ts';

/** Current stock = Σ stock_moves.qty (SPEC §6.7). Missing products have 0. */
export async function getStockLevels(db: DB, productIds: readonly string[]): Promise<Map<string, number>> {
  const levels = new Map<string, number>(productIds.map((id) => [id, 0]));
  if (productIds.length === 0) return levels;
  const rows = await db
    .select({ productId: stockMoves.productId, qty: sql<number>`coalesce(sum(${stockMoves.qty}), 0)::int` })
    .from(stockMoves)
    .where(inArray(stockMoves.productId, [...productIds]))
    .groupBy(stockMoves.productId);
  for (const r of rows) levels.set(r.productId, Number(r.qty));
  return levels;
}
