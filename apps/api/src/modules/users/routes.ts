import { userCreateSchema, userUpdateSchema, uuidSchema } from '@mdmarket/shared';
import { z } from 'zod';
import { type App, created, ctx, userAuth, zod } from '../../lib/http.ts';
import { createUser, deleteUser, getUser, listUsers, updateUser } from './service.ts';

const idParams = z.object({ id: uuidSchema });

export async function userRoutes(app: App) {
  const r = zod(app);
  const tags = ['users'];
  const admin = userAuth('user.manage');

  r.get('/users', { schema: { tags }, preHandler: admin }, async () => listUsers(app.deps.db));
  r.get('/users/:id', { schema: { tags, params: idParams }, preHandler: admin }, async (req) =>
    getUser(app.deps.db, req.params.id),
  );
  r.post('/users', { schema: { tags, body: userCreateSchema }, preHandler: admin }, async (req, reply) =>
    created(reply, await createUser(app.deps.db, req.body, ctx(req))),
  );
  r.patch('/users/:id', { schema: { tags, params: idParams, body: userUpdateSchema }, preHandler: admin }, async (req) =>
    updateUser(app.deps.db, req.params.id, req.body, ctx(req)),
  );
  r.delete('/users/:id', { schema: { tags, params: idParams }, preHandler: admin }, async (req) =>
    deleteUser(app.deps.db, req.params.id, ctx(req)),
  );
}
