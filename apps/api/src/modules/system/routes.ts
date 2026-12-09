import { type App, userAuth, zod } from '../../lib/http.ts';
import { backupStatus } from './service.ts';

export async function systemRoutes(app: App) {
  const r = zod(app);
  r.get('/system/backup', { schema: { tags: ['system'] }, preHandler: userAuth('audit.read') }, async () =>
    backupStatus(app.deps.config.backupStatusDir),
  );
}
