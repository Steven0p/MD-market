import { customerPaymentSchema, customerUpdateSchema, customerUpsertSchema, paginationSchema, uuidSchema } from '@mdmarket/shared';
import { z } from 'zod';
import { type App, created, ctx, deviceHeader, userAuth, zod } from '../../lib/http.ts';
import { boolQuery } from '../catalog/routes.ts';
import { createCustomerPayment, deleteCustomer, getCustomer, listCustomers, updateCustomer, upsertCustomer } from './service.ts';

const idParams = z.object({ id: uuidSchema });

export async function customerRoutes(app: App) {
  const r = zod(app);
  const db = app.deps.db;
  const tags = ['customers'];
  const auth = [userAuth('customer.write'), deviceHeader(false)];

  r.get(
    '/customers',
    {
      schema: { tags, querystring: paginationSchema.extend({ q: z.string().trim().max(100).optional(), active: boolQuery, owing: boolQuery }) },
      preHandler: auth,
    },
    async (req) => listCustomers(db, req.query),
  );
  r.get('/customers/:id', { schema: { tags, params: idParams }, preHandler: auth }, async (req) =>
    getCustomer(db, req.params.id),
  );
  r.post('/customers', { schema: { tags, body: customerUpsertSchema }, preHandler: auth }, async (req, reply) =>
    created(reply, await upsertCustomer(db, req.body, ctx(req))),
  );
  r.patch(
    '/customers/:id',
    { schema: { tags, params: idParams, body: customerUpdateSchema }, preHandler: auth },
    async (req) => updateCustomer(db, req.params.id, req.body, ctx(req)),
  );
  // A seller may add a customer; removing one is for whoever manages credit.
  r.delete('/customers/:id', { schema: { tags, params: idParams }, preHandler: userAuth('customer.credit') }, async (req) =>
    deleteCustomer(db, req.params.id, ctx(req)),
  );
  r.post(
    '/customers/:id/payments',
    { schema: { tags, params: idParams, body: customerPaymentSchema }, preHandler: auth },
    async (req, reply) => created(reply, await createCustomerPayment(db, req.params.id, req.body, ctx(req))),
  );
}
