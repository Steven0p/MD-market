import { cashSessionCloseSchema, cashSessionOpenSchema, dateSchema, paginationSchema, uuidSchema } from '@mdmarket/shared';
import { z } from 'zod';
import { type App, created, ctx, deviceHeader, userAuth, zod } from '../../lib/http.ts';
import { closeSession, currentSession, getSession, listSessions, openSession } from './service.ts';

const idParams = z.object({ id: uuidSchema });

export async function cashSessionRoutes(app: App) {
  const r = zod(app);
  const db = app.deps.db;
  const tags = ['cash-sessions'];

  r.post(
    '/cash-sessions/open',
    { schema: { tags, body: cashSessionOpenSchema }, preHandler: [userAuth('sale.create'), deviceHeader()] },
    async (req, reply) => created(reply, await openSession(db, req.body, ctx(req))),
  );

  r.get(
    '/cash-sessions/current',
    { schema: { tags }, preHandler: [userAuth('sale.create'), deviceHeader()] },
    async (req) => currentSession(db, ctx(req)),
  );

  r.get(
    '/cash-sessions',
    {
      schema: {
        tags,
        querystring: paginationSchema.extend({
          status: z.enum(['open', 'closed']).optional(),
          deviceId: uuidSchema.optional(),
          userId: uuidSchema.optional(),
          from: dateSchema.optional(),
          to: dateSchema.optional(),
        }),
      },
      preHandler: userAuth('cash.session.manage'),
    },
    async (req) => listSessions(db, req.query),
  );

  r.get('/cash-sessions/:id', { schema: { tags, params: idParams }, preHandler: userAuth() }, async (req) =>
    getSession(db, req.params.id, ctx(req)),
  );

  r.post(
    '/cash-sessions/:id/close',
    { schema: { tags, params: idParams, body: cashSessionCloseSchema }, preHandler: [userAuth(), deviceHeader(false)] },
    async (req) => closeSession(db, req.params.id, req.body, ctx(req)),
  );
}
