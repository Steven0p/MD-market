import { settingsPatchSchema } from '@mdmarket/shared';
import { type App, ctx, userAuth, zod } from '../../lib/http.ts';
import { getSettings, updateSettings } from './service.ts';

export async function settingsRoutes(app: App) {
  const r = zod(app);
  const tags = ['settings'];

  r.get('/settings', { schema: { tags }, preHandler: userAuth() }, async () => getSettings(app.deps.db));

  r.patch(
    '/settings',
    { schema: { tags, body: settingsPatchSchema }, preHandler: userAuth('settings.write') },
    async (req) => updateSettings(app.deps.db, req.body, ctx(req)),
  );
}
