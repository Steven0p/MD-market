import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LocalDb } from '../src/db/local.ts';
import { type ApiClient, ApiError, NetworkError } from '../src/lib/api.ts';
import { INCOMPLETE_RETRY_MS, REFUSED_PAUSE_MS, SyncEngine } from '../src/sync/engine.ts';
import { freshDb, product } from './fixtures.ts';

let db: LocalDb;
beforeEach(() => {
  db = freshDb();
});
afterEach(async () => {
  await db.delete();
});

const empty = { products: [], categories: [], users: [], customers: [], devices: [], settings: null };
const page = (cursor: number, over: object = {}) => ({ cursor, hasMore: false, changes: { ...empty, ...over }, stock: [] });

/** An engine whose server answers what `answer` says, with the clock in hand. */
function engineWith(answer: () => unknown) {
  let calls = 0;
  let now = Date.parse('2026-12-10T15:00:00Z');
  const api = {
    deviceRequest: async () => {
      calls += 1;
      return answer();
    },
  } as unknown as ApiClient;
  const engine = new SyncEngine(db, api, { now: () => now });
  return { engine, calls: () => calls, wait: (ms: number) => (now += ms) };
}

describe('when the server refuses the register', () => {
  it('says why, stops insisting, and tries again after the pause or when asked', async () => {
    let refuse = true;
    const { engine, calls, wait } = engineWith(() => {
      if (refuse) throw new ApiError(401, 'INVALID_DEVICE_CREDENTIALS', 'Sèvè a pa rekonèt aparèy sa a');
      return page(1);
    });
    await engine.syncNow();
    expect(engine.state).toMatchObject({ online: true, syncing: false, lastError: { code: 'INVALID_DEVICE_CREDENTIALS' } });
    await engine.syncNow();
    expect(calls()).toBe(1);
    await engine.syncNow({ force: true });
    expect(calls()).toBe(2);
    wait(REFUSED_PAUSE_MS + 1);
    refuse = false;
    await engine.syncNow();
    expect(calls()).toBe(3);
    expect(engine.state).toMatchObject({ online: true, lastError: null });
    expect(engine.state.lastSyncAt).toBeTruthy();
    await engine.syncNow();
    expect(calls()).toBe(4);
  });

  it('shows any other failure without pausing', async () => {
    const { engine, calls } = engineWith(() => {
      throw new ApiError(500, 'INTERNAL_ERROR', 'Erè');
    });
    await engine.syncNow();
    await engine.syncNow();
    expect(calls()).toBe(2);
    expect(engine.state.lastError?.code).toBe('INTERNAL_ERROR');
  });

  it('no network is not an error: the register keeps selling', async () => {
    const { engine } = engineWith(() => {
      throw new NetworkError('x');
    });
    await engine.syncNow();
    expect(engine.state).toMatchObject({ online: false, lastError: null });
  });
});

it('asks again soon when the server had to cut the answer short, and does not call it done', async () => {
  let busy = true;
  const { engine, calls } = engineWith(() => ({ ...page(busy ? 0 : 5, { products: [product()] }), incomplete: busy }));
  await engine.syncNow();
  expect(await db.products.count()).toBe(1);
  expect(engine.state).toMatchObject({ online: true, lastSyncAt: null });
  busy = false;
  await new Promise((r) => setTimeout(r, INCOMPLETE_RETRY_MS + 300));
  expect(calls()).toBe(2);
  expect(engine.state.lastSyncAt).toBeTruthy();
  engine.stop();
}, 10_000);

it('writes nothing once stopped, even with an answer on its way', async () => {
  let reply!: (v: unknown) => void;
  let asked!: () => void;
  const sent = new Promise<void>((r) => (asked = r));
  const { engine } = engineWith(() => {
    asked();
    return new Promise((r) => (reply = r));
  });
  const run = engine.syncNow();
  await sent;
  engine.stop();
  reply(page(9, { products: [product()] }));
  await run;
  expect(await db.products.count()).toBe(0);
  expect(await db.getMeta('cursor')).toBeUndefined();
  expect(await db.getMeta('lastSyncAt')).toBeUndefined();
});
