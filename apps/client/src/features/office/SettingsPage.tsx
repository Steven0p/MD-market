import type { Settings } from '@mdmarket/shared';
import { useEffect, useState } from 'react';
import { useT } from '../../i18n/index.ts';
import { getSettings, updateSettings } from '../../office/api.ts';
import { useMutation, useRemote } from '../../office/hooks.ts';
import { changedFields, parseDecimal } from '../../office/logic.ts';
import { Checkbox, ErrorBox, PageHeader, Select } from '../../office/ui.tsx';
import { Alert, Button, Field, TextInput } from '../../ui/kit.tsx';
import { BackupStatusBar } from './BackupStatus.tsx';

export function SettingsPage() {
  const t = useT();
  const remote = useRemote(getSettings, []);
  const { run, busy, error } = useMutation();
  const [form, setForm] = useState<Record<string, string>>({});
  const [flags, setFlags] = useState({ usdEnabled: true, pricesIncludeTax: true });
  const [saved, setSaved] = useState(false);
  const current = remote.data;

  useEffect(() => {
    if (!current) return;
    setForm({
      storeName: current.storeName,
      address: current.address,
      phone: current.phone,
      receiptFooter: current.receiptFooter,
      usdRate: String(current.usdRate),
      defaultTaxRate: String(current.defaultTaxRate / 100),
      cashierMaxDiscountPct: String(current.cashierMaxDiscountPct),
      sessionLockMinutes: String(current.sessionLockMinutes),
      expiryAlertDays: String(current.expiryAlertDays),
      timezone: current.timezone,
      defaultLanguage: current.defaultLanguage,
    });
    setFlags({ usdEnabled: current.usdEnabled, pricesIncludeTax: current.pricesIncludeTax });
  }, [current]);

  if (!current) return <ErrorBox error={remote.error} onRetry={remote.reload} />;

  const usdRate = parseDecimal(form.usdRate ?? '');
  const tax = parseDecimal(form.defaultTaxRate ?? '');
  const maxDiscount = parseDecimal(form.cashierMaxDiscountPct ?? '');
  const lock = parseDecimal(form.sessionLockMinutes ?? '');
  const expiryDays = parseDecimal(form.expiryAlertDays ?? '');
  const next: Settings = {
    ...current,
    storeName: (form.storeName ?? '').trim(),
    address: form.address ?? '',
    phone: form.phone ?? '',
    receiptFooter: form.receiptFooter ?? '',
    usdEnabled: flags.usdEnabled,
    usdRate: usdRate ?? 0,
    pricesIncludeTax: flags.pricesIncludeTax,
    defaultTaxRate: Math.round((tax ?? -1) * 100),
    cashierMaxDiscountPct: maxDiscount ?? -1,
    sessionLockMinutes: lock ?? 0,
    expiryAlertDays: expiryDays ?? -1,
    timezone: (form.timezone ?? '').trim(),
    defaultLanguage: (form.defaultLanguage ?? 'ht') as Settings['defaultLanguage'],
  };
  const invalid: string[] = [];
  if (!next.storeName) invalid.push(t('office.settings.storeName'));
  if (!usdRate || usdRate > 100_000) invalid.push(t('office.settings.usdRate'));
  if (tax === null || tax > 100) invalid.push(t('office.settings.defaultTax'));
  if (maxDiscount === null || maxDiscount > 100) invalid.push(t('office.settings.cashierMaxDiscount'));
  if (lock === null || !Number.isInteger(lock) || lock < 1 || lock > 240) invalid.push(t('office.settings.lockMinutes'));
  if (expiryDays === null || !Number.isInteger(expiryDays) || expiryDays < 0 || expiryDays > 365) invalid.push(t('office.settings.expiryAlertDays'));
  const patch = changedFields(current, next);
  const dirty = Object.keys(patch).length > 0;

  const save = async () => {
    setSaved(false);
    const res = await run((s) => updateSettings(s, patch), { affectsRegister: true });
    if (res) {
      setSaved(true);
      remote.reload();
    }
  };
  const field = (key: string) => ({ value: form[key] ?? '', onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }) });

  return (
    <form
      className="max-w-3xl"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && invalid.length === 0) void save();
      }}
    >
      <PageHeader
        title={t('office.nav.settings')}
        actions={
          <Button type="submit" variant="primary" disabled={!dirty || invalid.length > 0 || busy}>
            {t('common.save')}
          </Button>
        }
      />
      <BackupStatusBar />
      <div className="space-y-6">
        <section className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 md:grid-cols-2">
          <h2 className="font-bold md:col-span-2">{t('office.settings.store')}</h2>
          <Field label={t('office.settings.storeName')}>
            <TextInput maxLength={100} {...field('storeName')} />
          </Field>
          <Field label={t('customer.phone')}>
            <TextInput maxLength={50} {...field('phone')} />
          </Field>
          <div className="md:col-span-2">
            <Field label={t('office.supplier.address')}>
              <TextInput maxLength={200} {...field('address')} />
            </Field>
          </div>
          <div className="md:col-span-2">
            <Field label={t('office.settings.receiptFooter')}>
              <TextInput maxLength={300} {...field('receiptFooter')} />
            </Field>
          </div>
        </section>

        <section className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 md:grid-cols-2">
          <h2 className="font-bold md:col-span-2">{t('office.settings.money')}</h2>
          <Field label={t('office.settings.usdRate')} hint={t('office.settings.usdRateHint')}>
            <TextInput inputMode="decimal" className="font-mono" {...field('usdRate')} />
          </Field>
          <Checkbox checked={flags.usdEnabled} onChange={(v) => setFlags({ ...flags, usdEnabled: v })} label={t('office.settings.usdEnabled')} />
          <Field label={t('office.settings.defaultTax')}>
            <TextInput inputMode="decimal" className="font-mono" {...field('defaultTaxRate')} />
          </Field>
          <Checkbox checked={flags.pricesIncludeTax} onChange={(v) => setFlags({ ...flags, pricesIncludeTax: v })} label={t('office.settings.pricesIncludeTax')} />
          {flags.pricesIncludeTax !== current.pricesIncludeTax && (
            <div className="md:col-span-2">
              <Alert tone="warn">{t('office.settings.pricesIncludeTaxWarning')}</Alert>
            </div>
          )}
        </section>

        <section className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 md:grid-cols-2">
          <h2 className="font-bold md:col-span-2">{t('office.settings.register')}</h2>
          <Field label={t('office.settings.cashierMaxDiscount')}>
            <TextInput inputMode="decimal" className="font-mono" {...field('cashierMaxDiscountPct')} />
          </Field>
          <Field label={t('office.settings.lockMinutes')}>
            <TextInput inputMode="numeric" className="font-mono" {...field('sessionLockMinutes')} />
          </Field>
          <Field label={t('office.settings.expiryAlertDays')} hint={t('office.settings.expiryAlertHint')}>
            <TextInput inputMode="numeric" className="font-mono" {...field('expiryAlertDays')} />
          </Field>
          <Field label={t('office.settings.timezone')}>
            <TextInput className="font-mono" maxLength={64} {...field('timezone')} />
          </Field>
          <Field label={t('office.settings.language')}>
            <Select className="w-full" {...field('defaultLanguage')}>
              <option value="ht">Kreyòl</option>
              <option value="fr">Français</option>
              <option value="en">English</option>
            </Select>
          </Field>
        </section>

        {invalid.length > 0 && <Alert tone="warn">{t('office.settings.invalid', { fields: invalid.join(', ') })}</Alert>}
        {error && <Alert>{error}</Alert>}
        {saved && !dirty && <Alert tone="ok">{t('office.settings.saved')}</Alert>}
      </div>
    </form>
  );
}
