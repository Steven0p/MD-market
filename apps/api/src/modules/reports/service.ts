import { sql, type SQL } from 'drizzle-orm';
import type { DB } from '../../db/client.ts';
import { getSettings } from '../settings/service.ts';
import { listStock } from '../stock/service.ts';

export interface DateRange {
  from: string;
  to: string;
}

async function query<T>(db: DB, q: SQL): Promise<T[]> {
  const res = (await db.execute(q)) as unknown as { rows: T[] };
  return res.rows;
}

const num = (v: unknown) => Number(v ?? 0);

/** [from 00:00, to+1 00:00) in the store's time zone, as timestamptz bounds. */
async function bounds(db: DB, range: DateRange) {
  const { timezone } = await getSettings(db);
  return {
    tz: timezone,
    start: sql`((${range.from}::date)::timestamp at time zone ${timezone})`,
    end: sql`(((${range.to}::date) + 1)::timestamp at time zone ${timezone})`,
  };
}

export async function salesDaily(db: DB, range: DateRange) {
  const { tz, start, end } = await bounds(db, range);
  const [salesRows, refundRows] = await Promise.all([
    query<{ day: string; sales_count: number; total: string; discount: string; tax: string }>(
      db,
      sql`select to_char((s.created_at at time zone ${tz})::date, 'YYYY-MM-DD') as day,
                 count(*)::int as sales_count, sum(s.total)::bigint as total,
                 sum(s.discount)::bigint as discount, sum(s.tax)::bigint as tax
          from sales s
          where s.status = 'completed' and s.created_at >= ${start} and s.created_at < ${end}
          group by 1 order by 1`,
    ),
    query<{ day: string; refunds: string }>(
      db,
      sql`select to_char((r.created_at at time zone ${tz})::date, 'YYYY-MM-DD') as day, sum(r.amount)::bigint as refunds
          from refunds r where r.created_at >= ${start} and r.created_at < ${end}
          group by 1`,
    ),
  ]);
  const days = new Map<string, { day: string; salesCount: number; total: number; discount: number; tax: number; refunds: number }>();
  for (const r of salesRows) {
    days.set(r.day, { day: r.day, salesCount: num(r.sales_count), total: num(r.total), discount: num(r.discount), tax: num(r.tax), refunds: 0 });
  }
  for (const r of refundRows) {
    const d = days.get(r.day) ?? { day: r.day, salesCount: 0, total: 0, discount: 0, tax: 0, refunds: 0 };
    d.refunds = num(r.refunds);
    days.set(r.day, d);
  }
  const rows = [...days.values()]
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((d) => ({ ...d, averageTicket: d.salesCount ? Math.round(d.total / d.salesCount) : 0, net: d.total - d.refunds }));
  const totals = rows.reduce(
    (acc, d) => ({
      salesCount: acc.salesCount + d.salesCount,
      total: acc.total + d.total,
      discount: acc.discount + d.discount,
      tax: acc.tax + d.tax,
      refunds: acc.refunds + d.refunds,
      net: acc.net + d.net,
    }),
    { salesCount: 0, total: 0, discount: 0, tax: 0, refunds: 0, net: 0 },
  );
  return {
    range,
    rows,
    totals: { ...totals, averageTicket: totals.salesCount ? Math.round(totals.total / totals.salesCount) : 0 },
  };
}

export async function salesByCashier(db: DB, range: DateRange) {
  const { start, end } = await bounds(db, range);
  const rows = await query<Record<string, unknown>>(
    db,
    sql`select u.id as user_id, u.name,
               count(*) filter (where s.status = 'completed')::int as sales_count,
               coalesce(sum(s.total) filter (where s.status = 'completed'), 0)::bigint as total,
               coalesce(sum(s.discount) filter (where s.status = 'completed'), 0)::bigint as discount,
               count(*) filter (where s.status = 'voided')::int as voided_count
        from sales s join users u on u.id = s.user_id
        where s.created_at >= ${start} and s.created_at < ${end}
        group by u.id, u.name order by total desc`,
  );
  return {
    range,
    rows: rows.map((r) => {
      const salesCount = num(r.sales_count);
      const total = num(r.total);
      return {
        userId: r.user_id as string,
        name: r.name as string,
        salesCount,
        total,
        discount: num(r.discount),
        voidedCount: num(r.voided_count),
        averageTicket: salesCount ? Math.round(total / salesCount) : 0,
      };
    }),
  };
}

const refundAgg = sql`select ri.sale_item_id, sum(ri.qty) as qty, sum(ri.amount) as amount, sum(ri.tax) as tax,
                             sum(case when r.restock then ri.qty else 0 end) as restocked
                      from refund_items ri join refunds r on r.id = ri.refund_id
                      group by ri.sale_item_id`;

export async function salesByProduct(db: DB, range: DateRange, limit: number, order: 'asc' | 'desc') {
  const { start, end } = await bounds(db, range);
  const direction = order === 'asc' ? sql`asc` : sql`desc`;
  const rows = await query<Record<string, unknown>>(
    db,
    sql`with ri as (${refundAgg})
        select si.product_id, max(si.name) as name,
               sum(si.qty)::int as qty,
               coalesce(sum(ri.qty), 0)::int as refunded_qty,
               sum(si.total)::bigint as revenue,
               coalesce(sum(ri.amount), 0)::bigint as refunded_amount,
               sum(si.unit_cost * si.qty)::bigint as cost
        from sale_items si
        join sales s on s.id = si.sale_id
        left join ri on ri.sale_item_id = si.id
        where s.status = 'completed' and s.created_at >= ${start} and s.created_at < ${end}
        group by si.product_id
        order by (sum(si.qty) - coalesce(sum(ri.qty), 0)) ${direction}, max(si.name) asc
        limit ${limit}`,
  );
  return {
    range,
    rows: rows.map((r) => ({
      productId: r.product_id as string,
      name: r.name as string,
      qty: num(r.qty),
      refundedQty: num(r.refunded_qty),
      netQty: num(r.qty) - num(r.refunded_qty),
      revenue: num(r.revenue),
      refundedAmount: num(r.refunded_amount),
      netRevenue: num(r.revenue) - num(r.refunded_amount),
      cost: num(r.cost),
    })),
  };
}

/** Owner only. Revenue excludes tax; restocked refunds give their cost back. */
export async function profit(db: DB, range: DateRange) {
  const { tz, start, end } = await bounds(db, range);
  const rows = await query<Record<string, unknown>>(
    db,
    sql`with ri as (${refundAgg})
        select to_char((s.created_at at time zone ${tz})::date, 'YYYY-MM-DD') as day,
               sum(si.total - si.tax)::bigint as revenue,
               coalesce(sum(ri.amount - ri.tax), 0)::bigint as refunded,
               sum(si.unit_cost * (si.qty - coalesce(ri.restocked, 0)))::bigint as cost
        from sale_items si
        join sales s on s.id = si.sale_id
        left join ri on ri.sale_item_id = si.id
        where s.status = 'completed' and s.created_at >= ${start} and s.created_at < ${end}
        group by 1 order by 1`,
  );
  const days = rows.map((r) => {
    const netRevenue = num(r.revenue) - num(r.refunded);
    const cost = num(r.cost);
    const grossProfit = netRevenue - cost;
    return {
      day: r.day as string,
      netRevenue,
      cost,
      profit: grossProfit,
      marginPct: netRevenue ? Math.round((grossProfit * 10_000) / netRevenue) / 100 : 0,
    };
  });
  const netRevenue = days.reduce((a, d) => a + d.netRevenue, 0);
  const cost = days.reduce((a, d) => a + d.cost, 0);
  return {
    range,
    rows: days,
    totals: {
      netRevenue,
      cost,
      profit: netRevenue - cost,
      marginPct: netRevenue ? Math.round(((netRevenue - cost) * 10_000) / netRevenue) / 100 : 0,
    },
  };
}

export async function lowStock(db: DB) {
  const page = await listStock(db, { belowMin: true, page: 1, pageSize: 500 });
  return { rows: page.items, total: page.total };
}

/**
 * Expiry alert (cahier de charge F10). Stock is a sum of moves, not lots, so what is left of each
 * received purchase line is an estimate: goods are assumed to leave in the order they came in (FIFO),
 * so the current stock belongs to the most recent receptions. A lot shows up when part of it is still
 * in stock and it expires within `days` days (store calendar), or has already expired.
 */
export async function expiring(db: DB, days?: number) {
  const settings = await getSettings(db);
  const tz = settings.timezone;
  const horizon = days ?? settings.expiryAlertDays;
  const rows = await query<Record<string, unknown>>(
    db,
    sql`with st as (
          select product_id, sum(qty)::int as stock from stock_moves group by product_id
        ), lots as (
          select pi.id, pi.product_id, pi.expiry_date, pi.unit_cost, p.id as purchase_id, p.received_at,
                 s.name as supplier_name, coalesce(pi.received_qty, pi.qty) as lot_qty,
                 sum(coalesce(pi.received_qty, pi.qty)) over (
                   partition by pi.product_id order by p.received_at desc, pi.id desc
                   rows between unbounded preceding and current row
                 ) as newer_and_this
          from purchase_items pi
          join purchases p on p.id = pi.purchase_id
          left join suppliers s on s.id = p.supplier_id
          where p.status = 'received' and coalesce(pi.received_qty, pi.qty) > 0
        )
        select l.id, l.product_id, pr.name, pr.barcode, pr.sku, to_char(l.expiry_date, 'YYYY-MM-DD') as expiry_date,
               (l.expiry_date - (now() at time zone ${tz})::date)::int as days_left,
               l.lot_qty::int as lot_qty,
               least(l.lot_qty, st.stock - (l.newer_and_this - l.lot_qty))::int as remaining,
               st.stock, l.unit_cost, l.supplier_name, l.received_at, l.purchase_id
        from lots l
        join st on st.product_id = l.product_id
        join products pr on pr.id = l.product_id
        where pr.active and l.expiry_date is not null
          and st.stock - (l.newer_and_this - l.lot_qty) > 0
          and l.expiry_date <= (now() at time zone ${tz})::date + ${horizon}::int
        order by l.expiry_date, pr.name`,
  );
  const mapped = rows.map((r) => {
    const remaining = num(r.remaining);
    const unitCost = num(r.unit_cost);
    return {
      purchaseItemId: r.id as string,
      purchaseId: r.purchase_id as string,
      productId: r.product_id as string,
      name: r.name as string,
      barcode: (r.barcode as string | null) ?? null,
      sku: (r.sku as string | null) ?? null,
      expiryDate: r.expiry_date as string,
      daysLeft: num(r.days_left),
      lotQty: num(r.lot_qty),
      remaining,
      stock: num(r.stock),
      unitCost,
      value: remaining * unitCost,
      supplierName: (r.supplier_name as string | null) ?? null,
      receivedAt: r.received_at,
    };
  });
  return {
    days: horizon,
    rows: mapped,
    totals: {
      lots: mapped.length,
      products: new Set(mapped.map((r) => r.productId)).size,
      expired: mapped.filter((r) => r.daysLeft < 0).length,
      remaining: mapped.reduce((a, r) => a + r.remaining, 0),
      value: mapped.reduce((a, r) => a + r.value, 0),
    },
  };
}

export async function cashSessionsReport(db: DB, range: DateRange) {
  const { start, end } = await bounds(db, range);
  const rows = await query<Record<string, unknown>>(
    db,
    sql`select cs.id, u.name as user_name, d.name as device_name, cs.opened_at, cs.closed_at,
               cs.opening_htg, cs.expected_htg, cs.counted_htg, cs.diff_htg,
               cs.opening_usd, cs.expected_usd, cs.counted_usd, cs.diff_usd
        from cash_sessions cs
        join users u on u.id = cs.user_id
        join devices d on d.id = cs.device_id
        where cs.closed_at is not null and cs.closed_at >= ${start} and cs.closed_at < ${end}
        order by cs.closed_at`,
  );
  const mapped = rows.map((r) => ({
    sessionId: r.id as string,
    userName: r.user_name as string,
    deviceName: r.device_name as string,
    openedAt: r.opened_at,
    closedAt: r.closed_at,
    openingHtg: num(r.opening_htg),
    expectedHtg: num(r.expected_htg),
    countedHtg: num(r.counted_htg),
    diffHtg: num(r.diff_htg),
    openingUsd: num(r.opening_usd),
    expectedUsd: num(r.expected_usd),
    countedUsd: num(r.counted_usd),
    diffUsd: num(r.diff_usd),
  }));
  return {
    range,
    rows: mapped,
    totals: {
      sessions: mapped.length,
      diffHtg: mapped.reduce((a, r) => a + r.diffHtg, 0),
      diffUsd: mapped.reduce((a, r) => a + r.diffUsd, 0),
      withDifference: mapped.filter((r) => r.diffHtg !== 0 || r.diffUsd !== 0).length,
    },
  };
}
