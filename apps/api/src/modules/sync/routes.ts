import { syncPullQuerySchema, syncPushSchema } from '@mdmarket/shared';
import { z } from 'zod';
import { type App, deviceAuth, zod } from '../../lib/http.ts';
import { lookupSaleForRefund, pull, push } from './service.ts';

export async function syncRoutes(app: App) {
  const r = zod(app);
  const tags = ['sync'];

  r.post('/sync/push', { schema: { tags, body: syncPushSchema }, preHandler: deviceAuth() }, async (req) =>
    push(app.deps.db, req.device!, req.body, req.ip, req.log),
  );

  r.get('/sync/pull', { schema: { tags, querystring: syncPullQuerySchema }, preHandler: deviceAuth() }, async (req) =>
    pull(app.deps.db, req.device!, req.query.since, req.query.limit),
  );

  r.get(
    '/sync/sales/lookup',
    { schema: { tags, querystring: z.object({ number: z.string().trim().min(3).max(40) }) }, preHandler: deviceAuth() },
    async (req) => lookupSaleForRefund(app.deps.db, req.query.number),
  );
}
