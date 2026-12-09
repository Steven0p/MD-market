import { dateSchema, paginationSchema, saleCreateSchema, saleRefundSchema, saleVoidSchema, uuidSchema } from '@mdmarket/shared';
import { z } from 'zod';
import { type App, ctx, deviceHeader, userAuth, zod } from '../../lib/http.ts';
import { createSale, getSale, listSales, refundSale, voidSale } from './service.ts';

const idParams = z.object({ id: uuidSchema });

export async function saleRoutes(app: App) {
  const r = zod(app);
  const db = app.deps.db;
  const tags = ['sales'];

  r.post(
    '/sales',
    { schema: { tags, body: saleCreateSchema }, preHandler: [userAuth('sale.create'), deviceHeader()] },
    async (req, reply) => {
      const result = await createSale(db, req.body, ctx(req));
      reply.code(result.created ? 201 : 200);
      return result.sale;
    },
  );

  r.get(
    '/sales',
    {
      schema: {
        tags,
        querystring: paginationSchema.extend({
          from: dateSchema.optional(),
          to: dateSchema.optional(),
          userId: uuidSchema.optional(),
          sessionId: uuidSchema.optional(),
          customerId: uuidSchema.optional(),
          status: z.enum(['completed', 'voided']).optional(),
          number: z.string().max(40).optional(),
        }),
      },
      preHandler: userAuth(),
    },
    async (req) => listSales(db, req.query, ctx(req)),
  );

  r.get('/sales/:id', { schema: { tags, params: idParams }, preHandler: userAuth() }, async (req) =>
    getSale(db, req.params.id, ctx(req)),
  );

  r.post(
    '/sales/:id/void',
    { schema: { tags, params: idParams, body: saleVoidSchema }, preHandler: [userAuth('sale.void'), deviceHeader(false)] },
    async (req) => voidSale(db, req.params.id, req.body.reason, ctx(req)),
  );

  r.post(
    '/sales/:id/refund',
    {
      schema: { tags, params: idParams, body: saleRefundSchema },
      preHandler: [userAuth('sale.refund'), deviceHeader(false)],
    },
    async (req, reply) => {
      reply.code(201);
      return refundSale(db, req.params.id, req.body, ctx(req));
    },
  );
}
