import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type TestEnv } from './helpers.ts';

describe('backup status (SPEC §11.1)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mdmarket-backup-'));
  let env: TestEnv;
  let bare: TestEnv;
  beforeAll(async () => {
    env = await setup({ BACKUP_STATUS_DIR: dir });
    bare = await setup();
  });
  afterAll(async () => {
    await env.close();
    await bare.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('says when backups are not wired to the API', async () => {
    const res = await bare.call('GET', '/system/backup', { token: bare.tokens.admin });
    expect(res.body).toEqual({ configured: false, lastSuccess: null, lastError: null });
  });

  it('reads what backup.sh wrote, for owner and admin only', async () => {
    let res = await env.call('GET', '/system/backup', { token: env.tokens.owner });
    expect(res.body).toEqual({ configured: true, lastSuccess: null, lastError: null });

    writeFileSync(join(dir, 'last-success'), '2026-12-09T07:30:04Z daily/mdmarket-20261209-023000.dump 12M\n');
    writeFileSync(join(dir, 'last-error'), '2026-12-10T07:30:02Z pg_dump\n');
    res = await env.call('GET', '/system/backup', { token: env.tokens.admin });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      configured: true,
      lastSuccess: { at: '2026-12-09T07:30:04.000Z', file: 'daily/mdmarket-20261209-023000.dump', size: '12M' },
      lastError: { at: '2026-12-10T07:30:02.000Z', message: 'pg_dump' },
    });

    writeFileSync(join(dir, 'last-error'), 'not a date\n');
    expect((await env.call('GET', '/system/backup', { token: env.tokens.admin })).body.lastError).toBeNull();

    expect((await env.call('GET', '/system/backup', { token: env.tokens.manager })).status).toBe(403);
    expect((await env.call('GET', '/system/backup', { token: env.tokens.cashier })).status).toBe(403);
    expect((await env.call('GET', '/system/backup')).status).toBe(401);
  });
});
