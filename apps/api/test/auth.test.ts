import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditActions, PASSWORD, setup, type TestEnv } from './helpers.ts';

let env: TestEnv;
beforeAll(async () => {
  env = await setup({ LOGIN_MAX_FAILURES: '3' });
});
afterAll(() => env.close());

describe('health', () => {
  it('reports ok', async () => {
    const res = await env.call('GET', '/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'ok' });
  });
  it('serves the OpenAPI document', async () => {
    const res = await env.app.inject({ method: 'GET', url: '/docs/json' });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).paths['/api/v1/sales']).toBeDefined();
  });
});

describe('login', () => {
  it('returns tokens, user and permissions', async () => {
    const res = await env.login('manager@test.ht', PASSWORD);
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTypeOf('string');
    expect(res.body.refreshToken).toBeTypeOf('string');
    expect(res.body.user).toMatchObject({ email: 'manager@test.ht', role: 'manager' });
    expect(res.body.user.permissions).toContain('sale.void');
    expect(res.body.user.permissions).not.toContain('report.profit');
    expect(res.body.user.passwordHash).toBeUndefined();
  });

  it('is case-insensitive on email', async () => {
    const res = await env.login('MANAGER@Test.ht', PASSWORD);
    expect(res.status).toBe(200);
  });

  it('rejects a bad password and an unknown email the same way', async () => {
    const bad = await env.login('manager@test.ht', 'wrong-password');
    const unknown = await env.login('nobody@test.ht', 'wrong-password');
    expect(bad.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(bad.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknown.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('locks the account after too many failures', async () => {
    await env.call('POST', '/users', {
      token: env.tokens.admin,
      body: { name: 'Lock', email: 'lock@test.ht', password: PASSWORD, role: 'cashier' },
    });
    for (let i = 0; i < 3; i++) await env.login('lock@test.ht', 'nope-nope');
    const res = await env.login('lock@test.ht', PASSWORD);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(res.body.error.message).toMatch(/nan \d+ minit/);
    expect(res.body.error.details.minutes).toBeGreaterThanOrEqual(1);
    const failures = await auditActions(env, 'auth.login_failed');
    expect(failures.length).toBeGreaterThanOrEqual(3);
  });

  it('validates the body', async () => {
    const res = await env.call('POST', '/auth/login', { body: { email: 'not-an-email' } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('tokens', () => {
  it('rejects missing or invalid tokens', async () => {
    expect((await env.call('GET', '/auth/me')).status).toBe(401);
    expect((await env.call('GET', '/auth/me', { token: 'garbage' })).status).toBe(401);
  });

  it('rotates refresh tokens and detects reuse', async () => {
    const first = await env.login('cashier@test.ht', PASSWORD);
    const r1 = await env.call('POST', '/auth/refresh', { body: { refreshToken: first.body.refreshToken } });
    expect(r1.status).toBe(200);
    expect(r1.body.refreshToken).not.toBe(first.body.refreshToken);

    // Reusing the old token revokes the whole family, including the new one.
    const reuse = await env.call('POST', '/auth/refresh', { body: { refreshToken: first.body.refreshToken } });
    expect(reuse.status).toBe(401);
    const r2 = await env.call('POST', '/auth/refresh', { body: { refreshToken: r1.body.refreshToken } });
    expect(r2.status).toBe(401);
  });

  it('logout revokes the refresh token', async () => {
    const session = await env.login('cashier@test.ht', PASSWORD);
    const out = await env.call('POST', '/auth/logout', { body: { refreshToken: session.body.refreshToken } });
    expect(out.status).toBe(204);
    const r = await env.call('POST', '/auth/refresh', { body: { refreshToken: session.body.refreshToken } });
    expect(r.status).toBe(401);
  });

  it('a disabled user is rejected immediately, even with a valid access token', async () => {
    const created = await env.call('POST', '/users', {
      token: env.tokens.admin,
      body: { name: 'Temp', email: 'temp@test.ht', password: PASSWORD, role: 'cashier' },
    });
    const token = (await env.login('temp@test.ht', PASSWORD)).body.accessToken;
    expect((await env.call('GET', '/auth/me', { token })).status).toBe(200);
    await env.call('PATCH', `/users/${created.body.id}`, { token: env.tokens.admin, body: { active: false } });
    const me = await env.call('GET', '/auth/me', { token });
    expect(me.status).toBe(401);
    expect(me.body.error.code).toBe('ACCOUNT_DISABLED');
  });

  it('change-password requires the current password and revokes sessions', async () => {
    await env.call('POST', '/users', {
      token: env.tokens.admin,
      body: { name: 'Pw', email: 'pw@test.ht', password: PASSWORD, role: 'cashier' },
    });
    const s = await env.login('pw@test.ht', PASSWORD);
    const bad = await env.call('POST', '/auth/change-password', {
      token: s.body.accessToken,
      body: { currentPassword: 'wrong', newPassword: 'new-password-1' },
    });
    expect(bad.status).toBe(401);
    const ok = await env.call('POST', '/auth/change-password', {
      token: s.body.accessToken,
      body: { currentPassword: PASSWORD, newPassword: 'new-password-1' },
    });
    expect(ok.status).toBe(204);
    expect((await env.call('POST', '/auth/refresh', { body: { refreshToken: s.body.refreshToken } })).status).toBe(401);
    expect((await env.login('pw@test.ht', 'new-password-1')).status).toBe(200);
  });
});

describe('devices', () => {
  it('issues a device token with the secret, and rejects a wrong one', async () => {
    const ok = await env.call('POST', '/auth/device-token', { body: { deviceId: env.device.id, secret: env.device.secret } });
    expect(ok.status).toBe(200);
    expect(ok.body.device.prefix).toBe('K1');
    const bad = await env.call('POST', '/auth/device-token', {
      body: { deviceId: env.device.id, secret: 'x'.repeat(43) },
    });
    expect(bad.status).toBe(401);
  });

  it('a device token cannot be used as a user token', async () => {
    const dt = (await env.call('POST', '/auth/device-token', { body: { deviceId: env.device.id, secret: env.device.secret } }))
      .body.accessToken;
    expect((await env.call('GET', '/auth/me', { token: dt })).status).toBe(401);
  });

  it('never lists secrets and refuses duplicate prefixes', async () => {
    const list = await env.call('GET', '/devices', { token: env.tokens.admin });
    expect(list.body[0].secretHash).toBeUndefined();
    const dup = await env.call('POST', '/devices', { token: env.tokens.admin, body: { name: 'X', prefix: 'K1' } });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('PREFIX_TAKEN');
  });
});

describe('users', () => {
  it('refuses to remove the last admin', async () => {
    const res = await env.call('PATCH', `/users/${env.users.admin}`, { token: env.tokens.admin, body: { role: 'manager' } });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('LAST_ADMIN');
  });

  it('refuses duplicate emails', async () => {
    const res = await env.call('POST', '/users', {
      token: env.tokens.admin,
      body: { name: 'Dup', email: 'cashier@test.ht', password: PASSWORD, role: 'cashier' },
    });
    expect(res.status).toBe(409);
  });
});

describe('audit log', () => {
  it('is append-only at the database level', async () => {
    await expect(env.db.execute(sql`update audit_log set action = 'x'`)).rejects.toThrow();
    await expect(env.db.execute(sql`delete from audit_log`)).rejects.toThrow();
  });
});
