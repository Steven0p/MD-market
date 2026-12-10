import { useMemo, useRef, useState } from 'react';
import type { LocalCustomer } from '../../db/local.ts';
import { useT } from '../../i18n/index.ts';
import { errorText } from '../../lib/error-text.ts';
import { htg, normalize } from '../../lib/format.ts';
import { useCart } from '../../pos/cart.ts';
import { createCustomer } from '../../pos/operations.ts';
import { useApp } from '../../state/app.ts';
import { Alert, Button, cx, Field, Modal, TextInput } from '../../ui/kit.tsx';
import { CustomerPaymentDialog } from './CustomerPaymentDialog.tsx';
import { Icon } from '../../ui/Icon.tsx';

export function CustomerDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const db = useApp((s) => s.db);
  const user = useApp((s) => s.user)!;
  const customers = useApp((s) => s.customers);
  const balances = useApp((s) => s.balances);
  const [paying, setPaying] = useState<LocalCustomer | null>(null);
  const refreshCaches = useApp((s) => s.refreshCaches);
  const engine = useApp((s) => s.engine);
  const customerId = useCart((s) => s.customerId);
  const setCustomer = useCart((s) => s.setCustomer);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '' });
  const [error, setError] = useState<string | null>(null);

  const results = useMemo(() => {
    const q = normalize(query);
    const digits = query.replace(/\D/g, '');
    const list = customers.filter(
      (c) => !q || normalize(c.name).includes(q) || (digits.length > 0 && (c.phone ?? '').replace(/\D/g, '').includes(digits)),
    );
    return list.sort((a, b) => a.name.localeCompare(b.name, 'fr')).slice(0, 50);
  }, [customers, query]);

  const choose = (id: string | null) => {
    setCustomer(id);
    onClose();
  };

  const busy = useRef(false); // a double click would create the customer twice
  const create = async () => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try {
      const customer = await createCustomer(db, user, form);
      await refreshCaches();
      void engine?.syncNow();
      choose(customer.id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      busy.current = false;
    }
  };

  if (paying) return <CustomerPaymentDialog customer={paying} onClose={() => setPaying(null)} />;

  return (
    <Modal
      title={creating ? t('customer.new') : t('customer.title')}
      onClose={onClose}
      footer={
        creating ? (
          <>
            <Button onClick={() => setCreating(false)}>{t('common.back')}</Button>
            <Button variant="primary" disabled={form.name.trim().length < 2} onClick={() => void create()}>
              {t('customer.create')}
            </Button>
          </>
        ) : (
          <>
            {customerId && (
              <Button variant="danger" onClick={() => choose(null)}>
                {t('customer.remove')}
              </Button>
            )}
            <Button
              variant="primary"
              onClick={() => {
                setCreating(true);
                setForm({ name: /\d/.test(query) ? '' : query, phone: /\d/.test(query) ? query : '' });
              }}
            >
              <Icon name="plus" /> {t('customer.new')}
            </Button>
          </>
        )
      }
    >
      {creating ? (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (form.name.trim().length >= 2) void create();
          }}
        >
          <Field label={t('customer.name')}>
            <TextInput autoFocus value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label={t('customer.phone')}>
            <TextInput inputMode="tel" value={form.phone} maxLength={30} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </Field>
          {error && <Alert>{error}</Alert>}
          <button type="submit" hidden />
        </form>
      ) : (
        <>
          <TextInput autoFocus placeholder={t('customer.searchPlaceholder')} value={query} onChange={(e) => setQuery(e.target.value)} />
          <ul className="mt-3 max-h-[50vh] divide-y divide-slate-100 overflow-y-auto">
            {results.length === 0 && <li className="py-6 text-center text-slate-400">{t('customer.empty')}</li>}
            {results.map((c) => {
              const balance = balances.get(c.id) ?? c.balance;
              return (
                <li key={c.id} className={cx('flex items-center gap-2', c.id === customerId && 'bg-brand-50')}>
                  <button
                    type="button"
                    onClick={() => choose(c.id)}
                    className="flex flex-1 items-center gap-3 px-2 py-3 text-left hover:bg-brand-50"
                  >
                    <span className="min-w-0 flex-1 break-words">
                      <span className="block font-semibold">{c.name}</span>
                      {c.phone && <span className="text-sm text-slate-500">{c.phone}</span>}
                    </span>
                    {balance > 0 && (
                      <span className="text-right text-sm">
                        <span className="block text-slate-500">{t('customer.balance')}</span>
                        <span className="font-mono font-semibold text-amber-700">{htg(balance)}</span>
                      </span>
                    )}
                  </button>
                  {balance > 0 && (
                    <Button size="sm" variant="pay" className="mr-2" onClick={() => setPaying(c)}>
                      {t('custpay.open')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Modal>
  );
}
