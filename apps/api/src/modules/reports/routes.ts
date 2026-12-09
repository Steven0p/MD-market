import { dateRangeSchema } from '@mdmarket/shared';
import { z } from 'zod';
import { type App, userAuth, zod } from '../../lib/http.ts';
import { cashSessionsReport, expiring, lowStock, profit, salesByCashier, salesByProduct, salesDaily } from './service.ts';

export async function reportRoutes(app: App) {
  const r = zod(app);
  const db = app.deps.db;
  const tags = ['reports'];
  const sales = userAuth('report.sales');

  r.get('/reports/sales-daily', { schema: { tags, querystring: dateRangeSchema }, preHandler: sales }, async (req) =>
    salesDaily(db, req.query),
  );
  r.get('/reports/sales-by-cashier', { schema: { tags, querystring: dateRangeSchema }, preHandler: sales }, async (req) =>
    salesByCashier(db, req.query),
  );
  r.get(
    '/reports/sales-by-product',
    {
      schema: {
        tags,
        querystring: dateRangeSchema.and(
          z.object({
            limit: z.coerce.number().int().min(1).max(1000).default(50),
            order: z.enum(['asc', 'desc']).default('desc'),
          }),
        ),
      },
      preHandler: sales,
    },
    async (req) => salesByProduct(db, req.query, req.query.limit, req.query.order),
  );
  r.get('/reports/low-stock', { schema: { tags }, preHandler: sales }, async () => lowStock(db));
  r.get(
    '/reports/expiring',
    { schema: { tags, querystring: z.object({ days: z.coerce.number().int().min(0).max(365).optional() }) }, preHandler: sales },
    async (req) => expiring(db, req.query.days),
  );
  r.get(
    '/reports/profit',
    { schema: { tags, querystring: dateRangeSchema }, preHandler: userAuth('report.profit') },
    async (req) => profit(db, req.query),
  );
  r.get('/reports/cash-sessions', { schema: { tags, querystring: dateRangeSchema }, preHandler: sales }, async (req) =>
    cashSessionsReport(db, req.query),
  );
}
