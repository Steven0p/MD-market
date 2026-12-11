import { describe, expect, it } from 'vitest';
import { ApiClient, ApiError } from '../src/lib/api.ts';
import { SessionExpiredError, type TokenPair, UserSession } from '../src/lib/user-session.ts';
import { toCsv } from '../src/office/export.ts';
import { addDays, backupHealth, changedFields, expiryTone, findCategory, marginPct, parseDecimal, parseTaxRate, planInventory, presetRange, resumeCount } from '../src/office/logic.ts';
import { hasOfficeAccess, sectionsFor } from '../src/office/sections.ts';

describe('back-office logic', () => {
  it('reads a TCA typed in percent', () => {
    expect(['10', '0', '8,5', '8.25', ' 10 % ', '100'].map(parseTaxRate)).toEqual([1000, 0, 850, 825, 1000, 10_000]);
    expect(['', 'abc', '-1', '100,1', '1 0'].map(parseTaxRate)).toEqual([null, null, null, null, null]);
  });

  it('finds a category by its name, whatever the capitals, accents and spaces', () => {
    const list = [{ name: 'Bwason' }, { name: 'Pwodwi  lakay' }, { name: 'Manje bebè' }];
    expect(findCategory(list, ' bwason ')?.name).toBe('Bwason');
    expect(findCategory(list, 'PWODWI LAKAY')?.name).toBe('Pwodwi  lakay');
    expect(findCategory(list, 'manje bebe')?.name).toBe('Manje bebè');
    expect(findCategory(list, 'Bwa')).toBeUndefined();
    expect(findCategory(list, '')).toBeUndefined();
  });

  it('computes the margin on the price without tax', () => {
    expect(marginPct(11_000, 7_000, 1000, true)).toBe(30);
    expect(marginPct(10_000, 7_000, 1000, false)).toBe(30);
    expect(marginPct(10_000, 12_000, 0, true)).toBe(-20);
    expect(marginPct(0, 100, 0, true)).toBeNull();
  });

  it('sends only what changed', () => {
    const before = { name: 'Diri', salePrice: 100, active: true, barcode: null as string | null };
    expect(changedFields(before, { ...before })).toEqual({});
    expect(changedFields(before, { ...before, salePrice: 120, barcode: '123' })).toEqual({ salePrice: 120, barcode: '123' });
  });

  it('turns the count sheet into inventory lines, skipping blanks', () => {
    const rows = [
      { productId: 'a', stock: 10 },
      { productId: 'b', stock: 5 },
      { productId: 'c', stock: 0 },
      { productId: 'd', stock: 2 },
    ];
    const plan = planInventory(rows, { a: '10', b: '3', c: '', d: '2x' });
    expect(plan.counts).toEqual([
      { productId: 'a', counted: 10 },
      { productId: 'b', counted: 3 },
    ]);
    expect(plan.differences).toBe(1);
    expect(plan.invalid).toEqual(['d']);
  });

  it('takes a count up again without the products sold since', () => {
    const rows = [
      { productId: 'a', stock: 20 },
      { productId: 'b', stock: 4 },
      { productId: 'c', stock: 7 },
    ];
    const draft = { cells: { a: '20', b: '5', c: '' }, base: { a: 28, b: 4 }, note: 'Etajè 2', at: '2026-12-10T15:00:00Z' };
    const again = resumeCount(draft, rows);
    expect(again.moved).toEqual([rows[0]]);
    expect(again.draft).toEqual({ ...draft, cells: { b: '5', c: '' }, base: { b: 4 } });
    // Saved before the stock was kept along: nothing says it is still right.
    expect(resumeCount({ ...draft, base: {} }, rows).draft.cells).toEqual({ c: '' });
  });

  it('writes Excel-friendly CSV', () => {
    const csv = toCsv(
      [
        { header: 'Pwodwi', value: (r: { name: string; n: number }) => r.name },
        { header: 'Kantite', value: (r) => r.n },
      ],
      [
        { name: 'Kafé "Rebo"; 8 oz', n: 3 },
        { name: 'Sèl', n: 1 },
      ],
    );
    expect(csv).toBe('﻿Pwodwi;Kantite\r\n"Kafé ""Rebo""; 8 oz";3\r\nSèl;1\r\n');
  });

  it('builds date presets in the store time zone', () => {
    // 2026-12-01 02:00 UTC is still 30 November in Port-au-Prince.
    const now = new Date('2026-12-01T02:00:00Z');
    const tz = 'America/Port-au-Prince';
    expect(presetRange('today', now, tz)).toEqual({ from: '2026-11-30', to: '2026-11-30' });
    expect(presetRange('last7', now, tz)).toEqual({ from: '2026-11-24', to: '2026-11-30' });
    expect(presetRange('thisMonth', now, tz)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(presetRange('lastMonth', now, tz)).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('parses decimals typed with a comma or a dot', () => {
    expect(parseDecimal('132,5')).toBe(132.5);
    expect(parseDecimal(' 131.75 ')).toBe(131.75);
    expect(parseDecimal('')).toBeNull();
    expect(parseDecimal('-1')).toBeNull();
    expect(parseDecimal('12abc')).toBeNull();
  });

  it('opens the back-office only to roles that manage something', () => {
    expect(hasOfficeAccess('cashier')).toBe(false);
    expect(sectionsFor('manager').map((s) => s.id)).toEqual(['products', 'stock', 'purchases', 'customers', 'reports']);
    // The owner also reads the journal (audit.read); devices and users stay with the admin.
    expect(sectionsFor('owner').map((s) => s.id)).toEqual(['products', 'stock', 'purchases', 'customers', 'reports', 'audit']);
    expect(sectionsFor('admin').map((s) => s.id)).toEqual(['users', 'devices', 'audit', 'settings']);
  });
});

/**
 * A fake auth server with the real rules: access tokens can be revoked, refresh tokens rotate,
 * and presenting a rotated refresh token again revokes the whole family (SPEC §10).
 */
function fakeServer() {
  const state = { access: new Set(['access-1']), refresh: 'refresh-1', revoked: false, refreshes: 0, calls: [] as string[] };
  let next = 1;
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace('/api/v1', '');
    state.calls.push(`${init?.method} ${path}`);
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (path === '/auth/refresh') {
      state.refreshes++;
      await new Promise((r) => setTimeout(r, 5));
      const sent = JSON.parse(String(init?.body)).refreshToken as string;
      if (state.revoked || sent !== state.refresh) {
        state.revoked = true;
        return json(401, { error: { code: 'INVALID_REFRESH_TOKEN', message: 'reuse' } });
      }
      next++;
      state.refresh = `refresh-${next}`;
      state.access = new Set([`access-${next}`]);
      return json(200, tokens(next));
    }
    if (path === '/auth/logout') return new Response(null, { status: 204 });
    const auth = (init?.headers as Record<string, string>).authorization?.replace('Bearer ', '') ?? '';
    if (!state.access.has(auth)) return json(401, { error: { code: 'UNAUTHORIZED', message: 'expired' } });
    if (path === '/forbidden') return json(403, { error: { code: 'FORBIDDEN', message: 'no' } });
    return json(200, { ok: true, token: auth });
  };
  return { api: new ApiClient('http://pos.test', undefined, fetchImpl), state };
}

const tokens = (g: number): TokenPair => ({
  accessToken: `access-${g}`,
  refreshToken: `refresh-${g}`,
  expiresIn: 900,
  user: { id: 'u1', name: 'Jean', email: 'jean@test.ht', role: 'manager' },
});

describe('UserSession', () => {
  it('shares one refresh between parallel 401s (a second refresh would revoke the family)', async () => {
    const { api, state } = fakeServer();
    const session = new UserSession(api, tokens(1));
    state.access.clear(); // the server no longer accepts access-1
    const results = await Promise.all(['/a', '/b', '/c'].map((p) => session.request<{ token: string }>('GET', p)));
    expect(results.map((r) => r.token)).toEqual(['access-2', 'access-2', 'access-2']);
    expect(state.refreshes).toBe(1);
    expect(state.revoked).toBe(false);
  });

  it('renews shortly before expiry instead of collecting a 401', async () => {
    const { api, state } = fakeServer();
    let now = 1_000_000;
    const session = new UserSession(api, tokens(1), 'device-1', () => now);
    now += 899_000; // 1 s left of the 900 s token
    await session.request('GET', '/products');
    expect(state.calls).toEqual(['POST /auth/refresh', 'GET /products']);
  });

  it('reports an expired session when the refresh is refused, then fails fast', async () => {
    const { api, state } = fakeServer();
    const session = new UserSession(api, tokens(1));
    state.access.clear();
    state.revoked = true; // e.g. the person was deactivated or logged out elsewhere
    await expect(session.request('GET', '/x')).rejects.toBeInstanceOf(SessionExpiredError);
    expect(session.isExpired).toBe(true);
    const calls = state.calls.length;
    await expect(session.request('GET', '/x')).rejects.toBeInstanceOf(SessionExpiredError);
    expect(state.calls.length).toBe(calls);
  });

  it('does not refresh on other errors', async () => {
    const { api, state } = fakeServer();
    const session = new UserSession(api, tokens(1));
    const err = await session.request('GET', '/forbidden').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(403);
    expect(state.refreshes).toBe(0);
  });
});

describe('backup health', () => {
  const now = new Date('2026-12-09T15:00:00Z');
  const ok = { at: '2026-12-09T07:30:00Z' };
  it('is ok after last night, stale after a missed night, an error when the latest run failed', () => {
    expect(backupHealth({ configured: false, lastSuccess: null, lastError: null }, now)).toBe('unwired');
    expect(backupHealth({ configured: true, lastSuccess: null, lastError: null }, now)).toBe('never');
    expect(backupHealth({ configured: true, lastSuccess: ok, lastError: null }, now)).toBe('ok');
    expect(backupHealth({ configured: true, lastSuccess: { at: '2026-12-08T02:59:00Z' }, lastError: null }, now)).toBe('stale');
    expect(backupHealth({ configured: true, lastSuccess: ok, lastError: { at: '2026-12-09T07:31:00Z' } }, now)).toBe('error');
    // An old error followed by a good backup is history, not an alarm.
    expect(backupHealth({ configured: true, lastSuccess: ok, lastError: { at: '2026-12-08T07:30:00Z' } }, now)).toBe('ok');
    expect(backupHealth({ configured: true, lastSuccess: null, lastError: { at: '2026-12-08T07:30:00Z' } }, now)).toBe('error');
  });
});

describe('expiry alert colours', () => {
  it('red once expired, amber within a week, plain after', () => {
    expect([-3, -1, 0, 7, 8, 30].map(expiryTone)).toEqual(['red', 'red', 'amber', 'amber', 'slate', 'slate']);
  });
});
