import { DEFAULT_SETTINGS, type Settings } from '@mdmarket/shared';
import type { LocalCategory, LocalCustomer, LocalDb, LocalProduct, LocalUser, OutboxOp } from '../db/local.ts';
import { sealCustomers, sealUsers } from '../db/sealed.ts';
import { type ApiClient, ApiError, NetworkError } from '../lib/api.ts';
import { newId } from '../lib/ids.ts';

/** SPEC §9: push the outbox in order, then pull changes since the last cursor. */

/** Why the last pass failed although the server answers. */
export interface SyncProblem {
  code: string;
  message: string;
  details?: unknown;
}

export interface SyncState {
  online: boolean;
  syncing: boolean;
  pending: number;
  conflicts: number;
  lastSyncAt: string | null;
  lastError: SyncProblem | null;
}

interface PushResult {
  opId: string;
  status: 'done' | 'failed' | 'conflict';
  error?: { code: string; message: string };
}

interface PullResponse {
  cursor: number;
  hasMore: boolean;
  /** Lists were cut short while the server was busy writing (older servers omit it). */
  incomplete?: boolean;
  changes: {
    products: LocalProduct[];
    categories: LocalCategory[];
    users: LocalUser[];
    customers: LocalCustomer[];
    devices: { id: string; name: string; prefix: string; active: boolean }[];
    settings: Settings | null;
  };
  stock: { productId: string; qty: number }[];
  /** Highest sale sequence the server has for this register today (older servers omit it). */
  saleSeq?: { date: string; seq: number };
}

export interface SyncEngineOptions {
  batchSize?: number;
  pullLimit?: number;
  now?: () => number;
  /** Called after a pull applied changes (to refresh in-memory caches). */
  onPulled?: () => void | Promise<void>;
  /** Called after ops changed status (to refresh sale badges, counters). */
  onPushed?: () => void | Promise<void>;
}

export const MAX_BACKOFF_MS = 5 * 60_000;
export const backoffMs = (attempts: number) => Math.min(1000 * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_MS);

/** The server does not know this register (deleted, deactivated, new secret): asking again every few seconds is no use. */
const REFUSED = new Set(['INVALID_DEVICE_CREDENTIALS', 'DEVICE_DISABLED']);
export const REFUSED_PAUSE_MS = 5 * 60_000;
/** Wait before asking again for a pull the server had to cut short. */
export const INCOMPLETE_RETRY_MS = 3000;

const problemOf = (err: unknown): SyncProblem =>
  err instanceof ApiError
    ? { code: err.code, message: err.message, details: err.details }
    : { code: 'CLIENT_ERROR', message: err instanceof Error ? err.message : String(err) };

/** A pull still in flight when its engine was stopped: what it brings is no longer wanted. */
class EngineStopped extends Error {}

const pickFields = <T extends object>(row: Record<string, unknown>, keys: (keyof T)[]): T =>
  Object.fromEntries(keys.map((k) => [k, row[k as string] ?? null])) as T;

export class SyncEngine {
  private current: Promise<void> | null = null;
  private again = false;
  private stopped = false;
  private pausedUntil = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly batchSize: number;
  private readonly pullLimit: number;
  private readonly now: () => number;
  state: SyncState = { online: true, syncing: false, pending: 0, conflicts: 0, lastSyncAt: null, lastError: null };
  private listeners = new Set<(s: SyncState) => void>();

  constructor(
    private readonly db: LocalDb,
    private readonly api: ApiClient,
    private readonly options: SyncEngineOptions = {},
  ) {
    this.batchSize = options.batchSize ?? 50;
    this.pullLimit = options.pullLimit ?? 1000;
    this.now = options.now ?? Date.now;
  }

  subscribe(listener: (s: SyncState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  private set(patch: Partial<SyncState>) {
    this.state = { ...this.state, ...patch };
    if (this.stopped) return;
    for (const l of this.listeners) l(this.state);
  }

  async refreshCounts(): Promise<void> {
    const [pending, conflicts] = await Promise.all([
      this.db.outbox.where('status').anyOf('pending', 'sending', 'failed').count(),
      this.db.outbox.where('status').equals('conflict').count(),
    ]);
    const lastSyncAt = (await this.db.getMeta('lastSyncAt')) ?? null;
    this.set({ pending, conflicts, lastSyncAt });
  }

  /** Ops left in `sending` by a crash or a closed tab go back to the queue. */
  async recover(): Promise<void> {
    await this.db.outbox.where('status').equals('sending').modify({ status: 'pending' });
    await this.refreshCounts();
  }

  start(intervalMs = 20_000): void {
    if (this.timer) return;
    this.stopped = false;
    void this.recover().then(() => this.syncNow());
    this.timer = setInterval(() => void this.syncNow(), intervalMs);
    globalThis.addEventListener?.('online', this.onOnline);
  }

  /** A run in progress writes nothing more to the local data (the device may be changing server or being removed). */
  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    clearTimeout(this.retryTimer);
    this.timer = undefined;
    globalThis.removeEventListener?.('online', this.onOnline);
  }

  private onOnline = () => void this.syncNow();

  /**
   * Runs push then pull. A call made while a run is in progress coalesces into one extra
   * pass of that run, and resolves only once that pass is over. `force`: a person asked, do not
   * wait for the end of the pause that follows a refusal.
   */
  syncNow(options: { force?: boolean } = {}): Promise<void> {
    if (this.current) {
      this.again = true;
      return this.current;
    }
    if (!options.force && this.now() < this.pausedUntil) return this.refreshCounts();
    this.current = this.run().finally(() => {
      this.current = null;
    });
    return this.current;
  }

  private async run(): Promise<void> {
    this.set({ syncing: true });
    try {
      let complete: boolean;
      do {
        this.again = false;
        await this.pushAll();
        complete = await this.pullAll();
      } while (this.again);
      this.pausedUntil = 0;
      if (!complete) {
        this.retryTimer = setTimeout(() => void (this.stopped || this.syncNow()), INCOMPLETE_RETRY_MS);
        this.set({ online: true, lastError: null });
        return;
      }
      const at = new Date(this.now()).toISOString();
      await this.db.setMeta('lastSyncAt', at);
      this.set({ online: true, lastError: null, lastSyncAt: at });
    } catch (err) {
      if (err instanceof NetworkError) this.set({ online: false });
      else if (!(err instanceof EngineStopped)) {
        const problem = problemOf(err);
        if (REFUSED.has(problem.code)) this.pausedUntil = this.now() + REFUSED_PAUSE_MS;
        this.set({ online: true, lastError: problem });
      }
    } finally {
      this.set({ syncing: false });
      await this.refreshCounts();
    }
  }

  private async dueOps(): Promise<OutboxOp[]> {
    const now = this.now();
    return this.db.outbox
      .orderBy('seq')
      .filter((op) => (op.status === 'pending' || op.status === 'failed') && op.nextAttemptAt <= now)
      .limit(this.batchSize)
      .toArray();
  }

  async pushAll(): Promise<void> {
    for (let round = 0; round < 50; round++) {
      const ops = await this.dueOps();
      if (ops.length === 0) return;
      const seqs = ops.map((o) => o.seq!);
      await this.db.outbox.where('seq').anyOf(seqs).modify({ status: 'sending' });

      let results: PushResult[];
      try {
        const res = await this.api.deviceRequest<{ results: PushResult[] }>('POST', '/sync/push', {
          body: { ops: ops.map((o) => ({ opId: o.opId, type: o.type, actorId: o.actorId, data: o.data })) },
        });
        results = res.results;
      } catch (err) {
        // Nothing was applied from our side: put the batch back as it was.
        await this.db.transaction('rw', this.db.outbox, async () => {
          for (const op of ops) await this.db.outbox.update(op.seq!, { status: op.status });
        });
        throw err;
      }
      await this.applyPushResults(ops, results);
      await this.options.onPushed?.();
    }
  }

  private async applyPushResults(ops: OutboxOp[], results: PushResult[]): Promise<void> {
    const byId = new Map(results.map((r) => [r.opId, r]));
    const now = this.now();
    await this.db.transaction('rw', [this.db.outbox, this.db.sales, this.db.refunds, this.db.customerPayments], async () => {
      for (const op of ops) {
        const r = byId.get(op.opId);
        if (!r || r.status === 'failed') {
          const attempts = op.attempts + 1;
          await this.db.outbox.update(op.seq!, {
            status: 'failed',
            attempts,
            nextAttemptAt: now + backoffMs(attempts),
            lastError: r?.error ?? { code: 'NO_RESULT', message: 'Sèvè a pa reponn pou operasyon sa a' },
          });
          continue;
        }
        // The server has the customer now: its phone does not stay in the outbox (SPEC §10.1).
        const redact = r.status === 'done' && op.type === 'customer.upsert' && op.data.phone != null;
        await this.db.outbox.update(op.seq!, { status: r.status, lastError: r.error, ...(redact ? { data: { ...op.data, phone: null } } : {}) });
        const syncStatus = r.status === 'done' ? 'done' : 'conflict';
        if (op.type === 'sale.create') await this.db.sales.update(op.entityId, { syncStatus });
        if (op.type === 'sale.refund') await this.db.refunds.update(op.entityId, { syncStatus });
        if (op.type === 'customer_payment.create') await this.db.customerPayments.update(op.entityId, { syncStatus });
      }
    });
  }

  /** False when the server could not give everything yet. */
  async pullAll(): Promise<boolean> {
    let complete = true;
    let cursor = (await this.db.getMeta('cursor')) ?? 0;
    for (let page = 0; page < 200; page++) {
      const res = await this.api.deviceRequest<PullResponse>('GET', '/sync/pull', {
        query: { since: cursor, limit: this.pullLimit },
      });
      await this.applyPull(res);
      cursor = res.cursor;
      complete = !res.incomplete;
      if (!res.hasMore) break;
    }
    await this.options.onPulled?.();
    return complete;
  }

  private async applyPull(res: PullResponse): Promise<void> {
    const { changes } = res;
    const db = this.db;
    // PIN hashes and contacts are sealed before the transaction: WebCrypto would commit it early.
    const users = await sealUsers(
      db,
      changes.users.map((u) =>
        pickFields<LocalUser>(u as unknown as Record<string, unknown>, ['id', 'name', 'email', 'role', 'active', 'pinHash', 'version']),
      ),
    );
    const customers = await sealCustomers(
      db,
      changes.customers.map((c) =>
        pickFields<LocalCustomer>(c as unknown as Record<string, unknown>, [
          'id', 'name', 'phone', 'email', 'creditLimit', 'note', 'active', 'balance', 'version',
        ]),
      ),
    );
    await db.transaction('rw', [db.products, db.categories, db.users, db.customers, db.stock, db.meta], async () => {
      if (this.stopped) throw new EngineStopped();
      if (changes.products.length) {
        await db.products.bulkPut(
          changes.products.map((p) =>
            pickFields<LocalProduct>(p as unknown as Record<string, unknown>, [
              'id', 'sku', 'barcode', 'name', 'categoryId', 'salePrice', 'costPrice', 'taxRate', 'minStock', 'quickKey', 'active', 'version',
            ]),
          ),
        );
      }
      if (changes.categories.length) {
        await db.categories.bulkPut(
          changes.categories.map((c) =>
            pickFields<LocalCategory>(c as unknown as Record<string, unknown>, ['id', 'name', 'active', 'version']),
          ),
        );
      }
      if (users.length) await db.users.bulkPut(users);
      if (customers.length) await db.customers.bulkPut(customers);
      if (res.stock.length) await db.stock.bulkPut(res.stock);
      if (changes.settings) await db.setMeta('settings', { ...DEFAULT_SETTINGS, ...changes.settings });
      if (res.saleSeq) {
        // Never go back: local sales not pushed yet may already be past the server's number.
        const local = await db.getMeta('saleSeq');
        const behind = !local || local.date < res.saleSeq.date || (local.date === res.saleSeq.date && local.seq < res.saleSeq.seq);
        if (behind) await db.setMeta('saleSeq', res.saleSeq);
      }
      await db.setMeta('cursor', res.cursor);
    });
  }

  /**
   * Puts conflicted ops back in the queue (after someone fixed the cause on the server).
   * They get a new opId: the server remembers the outcome of each opId.
   */
  async retryConflicts(): Promise<void> {
    await this.db.outbox
      .where('status')
      .equals('conflict')
      .modify((op) => {
        op.opId = newId();
        op.status = 'pending';
        op.nextAttemptAt = 0;
        op.attempts = 0;
      });
    await this.refreshCounts();
    void this.syncNow({ force: true });
  }
}
