import { inventoryCreateSchema, paginationSchema, stockMoveCreateSchema, uuidSchema } from '@mdmarket/shared';
import { z } from 'zod';
import { type App, created, ctx, deviceHeader, userAuth, zod } from '../../lib/http.ts';
import { boolQuery } from '../catalog/routes.ts';
import { createInventory, createMove, getInventory, listInventories, listMoves, listStock } from './service.ts';

export async function stockRoutes(app: App) {
  const r = zod(app);
  const db = app.deps.db;
  const tags = ['stock'];
  const manager = [userAuth('stock.manage'), deviceHeader(false)];

  r.get(
    '/stock',
    {
      schema: {
        tags,
        querystring: paginationSchema.extend({
          q: z.string().trim().max(100).optional(),
          categoryId: uuidSchema.optional(),
          belowMin: boolQuery,
        }),
      },
      preHandler: manager,
    },
    async (req) => listStock(db, req.query),
  );

  r.get(
    '/stock/:productId/moves',
    { schema: { tags, params: z.object({ productId: uuidSchema }), querystring: paginationSchema }, preHandler: manager },
    async (req) => listMoves(db, req.params.productId, req.query.page, req.query.pageSize),
  );

  r.post('/stock/moves', { schema: { tags, body: stockMoveCreateSchema }, preHandler: manager }, async (req, reply) =>
    created(reply, await createMove(db, req.body, ctx(req))),
  );

  r.get('/stock/inventories', { schema: { tags, querystring: paginationSchema }, preHandler: manager }, async (req) =>
    listInventories(db, req.query.page, req.query.pageSize),
  );

  r.get(
    '/stock/inventories/:id',
    { schema: { tags, params: z.object({ id: uuidSchema }) }, preHandler: manager },
    async (req) => getInventory(db, req.params.id),
  );

  r.post('/stock/inventory', { schema: { tags, body: inventoryCreateSchema }, preHandler: manager }, async (req, reply) =>
    created(reply, await createInventory(db, req.body, ctx(req))),
  );
}
