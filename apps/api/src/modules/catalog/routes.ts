import {
  categoryCreateSchema,
  categoryUpdateSchema,
  paginationSchema,
  productCreateSchema,
  productImportSchema,
  productUpdateSchema,
  uuidSchema,
} from '@mdmarket/shared';
import { z } from 'zod';
import { type App, created, ctx, userAuth, zod } from '../../lib/http.ts';
import { importProducts } from './import.ts';
import {
  createCategory,
  createProduct,
  deleteCategory,
  deleteProduct,
  getProduct,
  listCategories,
  listProducts,
  updateCategory,
  updateProduct,
} from './service.ts';

const idParams = z.object({ id: uuidSchema });
export const boolQuery = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();

export async function catalogRoutes(app: App) {
  const r = zod(app);
  const db = app.deps.db;

  // Categories
  {
    const tags = ['categories'];
    r.get('/categories', { schema: { tags, querystring: z.object({ active: boolQuery }) }, preHandler: userAuth() }, async (req) =>
      listCategories(db, req.query.active),
    );
    r.post(
      '/categories',
      { schema: { tags, body: categoryCreateSchema }, preHandler: userAuth('product.write') },
      async (req, reply) => created(reply, await createCategory(db, req.body, ctx(req))),
    );
    r.patch(
      '/categories/:id',
      { schema: { tags, params: idParams, body: categoryUpdateSchema }, preHandler: userAuth('product.write') },
      async (req) => updateCategory(db, req.params.id, req.body, ctx(req)),
    );
    r.delete(
      '/categories/:id',
      { schema: { tags, params: idParams }, preHandler: userAuth('product.write') },
      async (req) => deleteCategory(db, req.params.id, ctx(req)),
    );
  }

  // Products
  {
    const tags = ['products'];
    const listQuery = paginationSchema.extend({
      q: z.string().trim().max(100).optional(),
      barcode: z.string().trim().max(64).optional(),
      categoryId: uuidSchema.optional(),
      active: boolQuery,
      deleted: boolQuery,
    });
    r.get('/products', { schema: { tags, querystring: listQuery }, preHandler: userAuth() }, async (req) =>
      listProducts(db, req.query),
    );
    r.get('/products/:id', { schema: { tags, params: idParams }, preHandler: userAuth() }, async (req) =>
      getProduct(db, req.params.id),
    );
    r.post(
      '/products',
      { schema: { tags, body: productCreateSchema }, preHandler: userAuth('product.write') },
      async (req, reply) => created(reply, await createProduct(db, req.body, ctx(req))),
    );
    // Spreadsheet import (SPEC §6.11): dryRun first for the preview, then the same rows for real.
    r.post(
      '/products/import',
      { schema: { tags, body: productImportSchema }, preHandler: userAuth('product.write') },
      async (req) => importProducts(db, req.body, ctx(req)),
    );
    r.patch(
      '/products/:id',
      { schema: { tags, params: idParams, body: productUpdateSchema }, preHandler: userAuth('product.write') },
      async (req) => updateProduct(db, req.params.id, req.body, ctx(req)),
    );
    r.delete(
      '/products/:id',
      { schema: { tags, params: idParams }, preHandler: userAuth('product.write') },
      async (req) => deleteProduct(db, req.params.id, ctx(req)),
    );
  }
}
