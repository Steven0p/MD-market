import {
  dateSchema,
  paginationSchema,
  purchaseCreateSchema,
  purchaseReceiveSchema,
  purchaseUpdateSchema,
  supplierCreateSchema,
  supplierUpdateSchema,
  uuidSchema,
} from '@mdmarket/shared';
import { z } from 'zod';
import { type App, created, ctx, deviceHeader, userAuth, zod } from '../../lib/http.ts';
import { boolQuery } from '../catalog/routes.ts';
import {
  cancelPurchase,
  createPurchase,
  createSupplier,
  deletePurchase,
  deleteSupplier,
  getPurchase,
  listPurchases,
  listSuppliers,
  receivePurchase,
  updatePurchase,
  updateSupplier,
} from './service.ts';

const idParams = z.object({ id: uuidSchema });

export async function purchaseRoutes(app: App) {
  const r = zod(app);
  const db = app.deps.db;

  {
    const tags = ['suppliers'];
    const auth = userAuth('supplier.manage');
    r.get(
      '/suppliers',
      { schema: { tags, querystring: z.object({ q: z.string().trim().max(100).optional(), active: boolQuery }) }, preHandler: auth },
      async (req) => listSuppliers(db, req.query.q, req.query.active),
    );
    r.post('/suppliers', { schema: { tags, body: supplierCreateSchema }, preHandler: auth }, async (req, reply) =>
      created(reply, await createSupplier(db, req.body, ctx(req))),
    );
    r.patch(
      '/suppliers/:id',
      { schema: { tags, params: idParams, body: supplierUpdateSchema }, preHandler: auth },
      async (req) => updateSupplier(db, req.params.id, req.body, ctx(req)),
    );
    r.delete('/suppliers/:id', { schema: { tags, params: idParams }, preHandler: auth }, async (req) =>
      deleteSupplier(db, req.params.id, ctx(req)),
    );
  }

  {
    const tags = ['purchases'];
    const auth = [userAuth('purchase.manage'), deviceHeader(false)];
    const listQuery = paginationSchema.extend({
      status: z.enum(['draft', 'received', 'cancelled']).optional(),
      supplierId: uuidSchema.optional(),
      from: dateSchema.optional(),
      to: dateSchema.optional(),
    });
    r.get('/purchases', { schema: { tags, querystring: listQuery }, preHandler: auth }, async (req) =>
      listPurchases(db, req.query),
    );
    r.get('/purchases/:id', { schema: { tags, params: idParams }, preHandler: auth }, async (req) =>
      getPurchase(db, req.params.id),
    );
    r.post('/purchases', { schema: { tags, body: purchaseCreateSchema }, preHandler: auth }, async (req, reply) =>
      created(reply, await createPurchase(db, req.body, ctx(req))),
    );
    r.patch(
      '/purchases/:id',
      { schema: { tags, params: idParams, body: purchaseUpdateSchema }, preHandler: auth },
      async (req) => updatePurchase(db, req.params.id, req.body, ctx(req)),
    );
    r.delete('/purchases/:id', { schema: { tags, params: idParams }, preHandler: auth }, async (req) =>
      deletePurchase(db, req.params.id, ctx(req)),
    );
    r.post(
      '/purchases/:id/receive',
      { schema: { tags, params: idParams, body: purchaseReceiveSchema.nullish() }, preHandler: auth },
      async (req) => receivePurchase(db, req.params.id, req.body ?? {}, ctx(req)),
    );
    r.post('/purchases/:id/cancel', { schema: { tags, params: idParams }, preHandler: auth }, async (req) =>
      cancelPurchase(db, req.params.id, ctx(req)),
    );
  }
}
