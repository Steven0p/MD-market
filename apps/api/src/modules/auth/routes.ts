import { changePasswordSchema, deviceTokenSchema, loginSchema, permissionsFor, refreshSchema } from '@mdmarket/shared';
import { type App, userAuth, zod } from '../../lib/http.ts';
import { changePassword, deviceToken, login, logout, refresh } from './service.ts';

export async function authRoutes(app: App) {
  const r = zod(app);
  const tags = ['auth'];
  const strictLimit = { rateLimit: { max: app.deps.config.loginRateLimitMax, timeWindow: '1 minute' } };

  r.post('/auth/login', { schema: { tags, body: loginSchema }, config: strictLimit }, async (req) =>
    login(app.deps, req.body, req.ip),
  );

  r.post('/auth/refresh', { schema: { tags, body: refreshSchema }, config: strictLimit }, async (req) =>
    refresh(app.deps, req.body.refreshToken, req.ip),
  );

  r.post('/auth/logout', { schema: { tags, body: refreshSchema } }, async (req, reply) => {
    await logout(app.deps.db, req.body.refreshToken);
    return reply.code(204).send();
  });

  r.get('/auth/me', { schema: { tags }, preHandler: userAuth() }, async (req) => {
    const actor = req.actor!;
    return { ...actor, permissions: permissionsFor(actor.role) };
  });

  r.post(
    '/auth/change-password',
    { schema: { tags, body: changePasswordSchema }, preHandler: userAuth() },
    async (req, reply) => {
      await changePassword(app.deps.db, req.actor!, req.body, req.ip);
      return reply.code(204).send();
    },
  );

  r.post('/auth/device-token', { schema: { tags, body: deviceTokenSchema }, config: strictLimit }, async (req) =>
    deviceToken(app.deps, req.body, req.ip),
  );
}
