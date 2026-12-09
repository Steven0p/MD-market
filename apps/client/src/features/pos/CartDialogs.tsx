import { can } from '@mdmarket/shared';
import { useState } from 'react';
import type { CartSnapshot } from '../../db/local.ts';
import { useT } from '../../i18n/index.ts';
import { htg } from '../../lib/format.ts';
import { cartTotals, discountNeedsApproval, getCartSnapshot, useCart } from '../../pos/cart.ts';
import { useApp } from '../../state/app.ts';
import { Alert, Button, cx, Field, fieldClass, inputClass, Modal, MoneyInput } from '../../ui/kit.tsx';
import { ApprovalDialog } from './ApprovalDialog.tsx';

/** Line discount (lineId) or whole-cart discount (lineId = null), with the manager check of SPEC §6.3. */
export function DiscountDialog({ lineId, onClose }: { lineId: string | null; onClose: () => void }) {
  const t = useT();
  const user = useApp((s) => s.user)!;
  const settings = useApp((s) => s.settings);
  const cart = useCart();
  const line = lineId ? cart.lines.find((l) => l.id === lineId) : undefined;
  const base = line
    ? line.unitPrice * line.qty
    : cart.lines.reduce((a, l) => a + l.unitPrice * l.qty - l.discount, 0);
  const current = line ? line.discount : cart.cartDiscount;

  const [mode, setMode] = useState<'amount' | 'percent'>('amount');
  const [amount, setAmount] = useState<number | null>(current);
  const [percent, setPercent] = useState('');
  const [pendingApproval, setPendingApproval] = useState<number | null>(null);

  const pct = Number(percent.replace(',', '.'));
  const cents = mode === 'amount' ? amount : percent.trim() && Number.isFinite(pct) ? Math.round((base * pct) / 100) : null;
  const invalid = cents === null || cents < 0;
  const tooHigh = cents !== null && cents > base;

  const write = (value: number) => {
    if (line) cart.setLineDiscount(line.id, value);
    else cart.setCartDiscount(value);
  };

  const apply = (value: number) => {
    const snapshot: CartSnapshot = getCartSnapshot();
    const next: CartSnapshot = line
      ? { ...snapshot, lines: snapshot.lines.map((l) => (l.id === line.id ? { ...l, discount: value } : l)) }
      : { ...snapshot, cartDiscount: value };
    const totals = cartTotals(next, settings.pricesIncludeTax);
    // Lowering a discount never needs a manager.
    if (value > current && discountNeedsApproval(totals, user.role, settings.cashierMaxDiscountPct)) {
      setPendingApproval(value);
      return;
    }
    write(value);
    onClose();
  };

  if (pendingApproval !== null) {
    return (
      <ApprovalDialog
        permission="sale.discount.unlimited"
        reason={t('discount.needsApproval', { pct: settings.cashierMaxDiscountPct })}
        onCancel={() => setPendingApproval(null)}
        onApproved={(approver) => {
          write(pendingApproval);
          cart.setApproval(approver.id);
          onClose();
        }}
      />
    );
  }

  return (
    <Modal
      title={`${t('discount.title')} · ${line ? line.name : t('pos.cartDiscount')}`}
      onClose={onClose}
      footer={
        <>
          {current > 0 && (
            <Button variant="danger" onClick={() => apply(0)}>
              {t('discount.remove')}
            </Button>
          )}
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={invalid || tooHigh} onClick={() => cents !== null && apply(cents)}>
            {t('discount.apply')}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-slate-500">{htg(base)}</p>
      <div className="mb-4 grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
        {(['amount', 'percent'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={cx('rounded-lg py-2 text-sm font-semibold', mode === m ? 'bg-white shadow' : 'text-slate-600')}
          >
            {m === 'amount' ? t('discount.amount') : t('discount.percent')}
          </button>
        ))}
      </div>
      {mode === 'amount' ? (
        <MoneyInput value={amount} onChange={setAmount} autoFocus onEnter={() => cents !== null && !tooHigh && apply(cents)} />
      ) : (
        <Field label={t('discount.percent')}>
          <input
            autoFocus
            inputMode="decimal"
            className={cx(inputClass, 'text-right font-mono')}
            value={percent}
            onChange={(e) => setPercent(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && cents !== null && !tooHigh) apply(cents);
            }}
          />
        </Field>
      )}
      {mode === 'percent' && cents !== null && !tooHigh && <p className="mt-2 text-right text-sm text-slate-500">− {htg(cents)}</p>}
      {tooHigh && (
        <div className="mt-3">
          <Alert>{t('discount.tooHigh')}</Alert>
        </div>
      )}
      {!can(user.role, 'sale.discount.unlimited') && (
        <p className="mt-3 text-xs text-slate-500">{t('discount.needsApproval', { pct: settings.cashierMaxDiscountPct })}</p>
      )}
    </Modal>
  );
}

/** F4: type a quantity for the selected line. */
export function QtyDialog({ lineId, onClose }: { lineId: string; onClose: () => void }) {
  const t = useT();
  const line = useCart((s) => s.lines.find((l) => l.id === lineId));
  const setQty = useCart((s) => s.setQty);
  const [value, setValue] = useState(String(line?.qty ?? 1));
  const qty = Number(value);
  const valid = Number.isInteger(qty) && qty >= 0 && qty <= 100_000;
  const save = () => {
    if (!valid || !line) return;
    setQty(line.id, qty);
    onClose();
  };
  if (!line) return null;
  return (
    <Modal
      title={`${t('pos.qty')} · ${line.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!valid} onClick={save}>
            {t('common.confirm')}
          </Button>
        </>
      }
    >
      <input
        autoFocus
        inputMode="numeric"
        className={cx(fieldClass, 'h-14 w-full text-right font-mono text-2xl')}
        value={value}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') save();
        }}
      />
    </Modal>
  );
}
