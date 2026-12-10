import { deviceCreateSchema, deviceUpdateSchema, uuidSchema } from '@mdmarket/shared';
import { z } from 'zod';
import { type App, created, ctx, userAuth, zod } from '../../lib/http.ts';
import { createDevice, deleteDevice, getDevice, listDevices, rotateDeviceSecret, updateDevice } from './service.ts';

const idParams = z.object({ id: uuidSchema });

export async function deviceRoutes(app: App) {
  const r = zod(app);
  const tags = ['devices'];
  const admin = userAuth('device.manage');

  r.get('/devices', { schema: { tags }, preHandler: admin }, async () => listDevices(app.deps.db));
  r.get('/devices/:id', { schema: { tags, params: idParams }, preHandler: admin }, async (req) =>
    getDevice(app.deps.db, req.params.id),
  );
  r.post('/devices', { schema: { tags, body: deviceCreateSchema }, preHandler: admin }, async (req, reply) =>
    created(reply, await createDevice(app.deps.db, req.body, ctx(req))),
  );
  r.patch(
    '/devices/:id',
    { schema: { tags, params: idParams, body: deviceUpdateSchema }, preHandler: admin },
    async (req) => updateDevice(app.deps.db, req.params.id, req.body, ctx(req)),
  );
  r.delete('/devices/:id', { schema: { tags, params: idParams }, preHandler: admin }, async (req) =>
    deleteDevice(app.deps.db, req.params.id, ctx(req)),
  );
  r.post('/devices/:id/rotate-secret', { schema: { tags, params: idParams }, preHandler: admin }, async (req) =>
    rotateDeviceSecret(app.deps.db, req.params.id, ctx(req)),
  );
}
