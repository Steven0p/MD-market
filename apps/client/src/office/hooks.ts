import { useLiveQuery } from 'dexie-react-hooks';
import { type DependencyList, useCallback, useEffect, useRef, useState } from 'react';
import { translate, useLang } from '../i18n/index.ts';
import { ApiError, NetworkError } from '../lib/api.ts';
import { SessionExpiredError, type UserSession } from '../lib/user-session.ts';
import { useApp } from '../state/app.ts';

/** The back-office session; sections render only when it exists (see OfficeScreen). */
export function useOffice(): UserSession {
  const office = useApp((s) => s.office);
  if (!office) throw new Error('useOffice outside an office session');
  return office;
}

/** A refused refresh token sends the person back to the password prompt. */
function noteExpiry(err: unknown) {
  if (err instanceof SessionExpiredError) useApp.getState().setOffice(null);
}

export function errorText(err: unknown): string {
  const lang = useLang.getState().lang;
  if (err instanceof NetworkError) return translate(lang, 'common.offlineAction');
  if (err instanceof ApiError) {
    if (err.status === 403) return translate(lang, 'office.forbidden');
    return err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

export interface Remote<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload: () => void;
}

/** Loads data for a screen; a newer load always wins over a slower older one. */
export function useRemote<T>(load: (s: UserSession) => Promise<T>, deps: DependencyList): Remote<T> {
  const office = useApp((s) => s.office);
  const [state, setState] = useState<{ data?: T; error?: unknown; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    if (!office) return;
    let current = true;
    setState((s) => ({ ...s, loading: true, error: undefined }));
    loadRef
      .current(office)
      .then((data) => current && setState({ data, loading: false }))
      .catch((error: unknown) => {
        noteExpiry(error);
        if (current) setState((s) => ({ ...s, error, loading: false }));
      });
    return () => {
      current = false;
    };
  }, [office, tick, ...deps]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data: state.data, error: state.error, loading: state.loading, reload };
}

/**
 * Runs a write. `affectsRegister` pulls the change to this register right away
 * (catalogue, users, settings, stock), instead of waiting for the next sync tick.
 * Without a register it refreshes what the screens keep in memory.
 */
export function useMutation() {
  const office = useApp((s) => s.office);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async <T,>(fn: (s: UserSession) => Promise<T>, options: { affectsRegister?: boolean } = {}): Promise<T | undefined> => {
      if (!office) return undefined;
      setBusy(true);
      setError(null);
      try {
        const result = await fn(office);
        if (options.affectsRegister) useApp.getState().officeChanged();
        return result;
      } catch (err) {
        noteExpiry(err);
        setError(errorText(err));
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [office],
  );

  return { run, busy, error, setError };
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setV(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return v;
}

/** Names of every product, active or not (for purchase and inventory lines). Loads them if this device is not a register. */
export function useProductNames(): Map<string, string> {
  const db = useApp((s) => s.db);
  const registered = useApp((s) => s.device !== null);
  const names = useApp((s) => s.productNames);
  const version = useApp((s) => s.officeVersion);
  const load = useApp((s) => s.loadOfficeCatalogue);
  useEffect(() => {
    load().catch(noteExpiry);
  }, [load, version]);
  const rows = useLiveQuery(() => db.products.toArray(), [db]);
  if (!registered) return names;
  return new Map((rows ?? []).map((p) => [p.id, p.name]));
}
