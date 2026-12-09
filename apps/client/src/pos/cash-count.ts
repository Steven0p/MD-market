/** Bills and coins in circulation, in cents (closing count, SPEC §6.6). */
export const HTG_DENOMINATIONS = [100_000, 50_000, 25_000, 10_000, 5_000, 2_500, 2_000, 1_000, 500, 100];
export const USD_DENOMINATIONS = [10_000, 5_000, 2_000, 1_000, 500, 100];

/** Total of a drawer count: bills × count, plus loose coins entered as an amount. */
export const countTotal = (denominations: readonly number[], counts: Readonly<Record<number, number>>, loose = 0) =>
  denominations.reduce((a, d) => a + d * (counts[d] ?? 0), 0) + loose;
