import { can } from '@mdmarket/shared';
import { useEffect, useState } from 'react';
import { type MessageKey, useT } from '../../i18n/index.ts';
import { type CodePage, columnsFor, layoutTicket } from '../../lib/escpos.ts';
import { nativeBridge } from '../../lib/native.ts';
import {
  availableKinds,
  isThermal,
  listBluetoothPrinters,
  openDrawer,
  pairSerial,
  pairUsb,
  PRINTER_ERROR_CODES,
  type PrinterConfig,
  PrinterError,
  type PrinterKind,
  printOnThermal,
  testTicket,
} from '../../lib/printers.ts';
import { Checkbox, Select } from '../../office/ui.tsx';
import { useApp } from '../../state/app.ts';
import { Alert, Button, cx, Field, Modal, TextInput } from '../../ui/kit.tsx';
import { printTicket, usePrinterStatus } from '../../ui/printing.ts';
import { Icon } from '../../ui/Icon.tsx';

const KINDS: PrinterKind[] = ['browser', 'usb', 'serial', 'system', 'network', 'bluetooth'];
const CODE_PAGES: CodePage[] = ['cp850', 'cp858', 'wpc1252', 'ascii'];
const BAUD_RATES = [9600, 19200, 38400, 115200];

/** A PrinterError code (or a raw message from the browser / native shell) as text for people. */
export function printerErrorText(t: (key: MessageKey) => string, raw: string): string {
  return (PRINTER_ERROR_CODES as readonly string[]).includes(raw) ? t(`printer.error.${raw}` as MessageKey) : raw;
}

/** Receipt printer of this register (SPEC §6.10): kind, paper, characters, test page, drawer. */
export function PrinterDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const saved = useApp((s) => s.printer);
  const setPrinter = useApp((s) => s.setPrinter);
  const settings = useApp((s) => s.settings);
  const user = useApp((s) => s.user);
  const lastError = usePrinterStatus((s) => s.error);
  const [cfg, setCfg] = useState<PrinterConfig>(saved);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [systemPrinters, setSystemPrinters] = useState<{ name: string; isDefault: boolean }[]>([]);
  const [btPrinters, setBtPrinters] = useState<{ name: string; address: string }[]>([]);
  const available = availableKinds();
  const native = nativeBridge();
  const canDrawer = !!user && can(user.role, 'cash.session.manage');

  const loadBluetooth = () =>
    listBluetoothPrinters()
      .then(setBtPrinters)
      .catch((err: unknown) => {
        setBtPrinters([]);
        fail(err);
      });

  useEffect(() => {
    if (cfg.kind === 'system' && native?.listSystemPrinters) void native.listSystemPrinters().then(setSystemPrinters).catch(() => setSystemPrinters([]));
    if (cfg.kind === 'bluetooth' && native?.listBluetoothPrinters) void loadBluetooth();
    // Reload only when the kind changes (or with the button).
  }, [cfg.kind, native]);

  const patch = (p: Partial<PrinterConfig>) => {
    setMessage(null);
    setCfg((c) => ({ ...c, ...p }));
  };

  const fail = (err: unknown) => {
    setMessage({ tone: 'error', text: printerErrorText(t, err instanceof PrinterError ? err.code : (err as Error).message) });
  };

  const run = async (action: () => Promise<void>, okText?: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      if (okText) setMessage({ tone: 'ok', text: okText });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const test = testTicket(cfg, settings, { title: t('printer.testTitle'), kind: t(`printer.kind.${cfg.kind}` as MessageKey) });
  const printTest = () =>
    run(async () => {
      if (isThermal(cfg)) await printOnThermal(cfg, test);
      else await printTicket(test);
    }, isThermal(cfg) ? t('printer.testSent') : undefined);

  const configured =
    cfg.kind === 'browser' ||
    (cfg.kind === 'usb' && !!cfg.usb) ||
    (cfg.kind === 'serial' && !!cfg.serial) ||
    (cfg.kind === 'system' && !!cfg.system?.name) ||
    (cfg.kind === 'network' && !!cfg.network?.host) ||
    (cfg.kind === 'bluetooth' && !!cfg.bluetooth?.address);

  return (
    <Modal
      wide
      title={
        <>
          <Icon name="print" /> {t('printer.title')}
        </>
      }
      onClose={onClose}
      footer={
        <>
          {canDrawer && isThermal(cfg) && (
            <Button className="mr-auto" disabled={busy || !configured} onClick={() => void run(() => openDrawer(cfg), t('printer.drawerOpened'))}>
              {t('printer.openDrawer')}
            </Button>
          )}
          <Button disabled={busy || !configured} onClick={() => void printTest()}>
            {t('printer.test')}
          </Button>
          <Button
            variant="primary"
            disabled={busy || !configured}
            onClick={() =>
              void run(async () => {
                await setPrinter(cfg);
                onClose();
              })
            }
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-5 md:grid-cols-[1fr_auto]">
        <div className="min-w-0 space-y-4">
          {lastError && <Alert>{t('printer.lastError', { error: printerErrorText(t, lastError) })}</Alert>}
          <Field label={t('printer.kind')}>
            <div className="grid gap-2 sm:grid-cols-2">
              {KINDS.map((kind) => {
                const ok = available.includes(kind);
                return (
                  <button
                    key={kind}
                    type="button"
                    disabled={!ok}
                    onClick={() => patch({ kind })}
                    className={cx(
                      'rounded-xl border px-3 py-2 text-left',
                      cfg.kind === kind ? 'border-brand-600 bg-brand-50 ring-2 ring-brand-200' : 'border-slate-200 bg-white',
                      !ok && 'cursor-not-allowed opacity-45',
                    )}
                  >
                    <div className="font-semibold">{t(`printer.kind.${kind}` as MessageKey)}</div>
                    <div className="text-xs text-slate-500">{t(`printer.kindHint.${kind}` as MessageKey)}</div>
                  </button>
                );
              })}
            </div>
          </Field>

          {cfg.kind === 'usb' && (
            <Field label={t('printer.device')} hint={t('printer.usbHint')}>
              <div className="flex items-center gap-2">
                <span className="flex-1 truncate font-mono text-sm">
                  {cfg.usb ? (cfg.usb.name ?? `${cfg.usb.vendorId.toString(16)}:${cfg.usb.productId.toString(16)}`) : '—'}
                </span>
                <Button size="sm" onClick={() => void run(async () => patch({ usb: await pairUsb() }))}>
                  {t('printer.choose')}
                </Button>
              </div>
            </Field>
          )}
          {cfg.kind === 'serial' && (
            <Field label={t('printer.device')}>
              <div className="flex items-center gap-2">
                <span className="flex-1 font-mono text-sm">{cfg.serial ? `${cfg.serial.usbVendorId?.toString(16) ?? 'COM'} · ${cfg.serial.baudRate}` : '—'}</span>
                <Select
                  value={cfg.serial?.baudRate ?? 9600}
                  aria-label="baud"
                  onChange={(e) => cfg.serial && patch({ serial: { ...cfg.serial, baudRate: Number(e.target.value) } })}
                >
                  {BAUD_RATES.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </Select>
                <Button size="sm" onClick={() => void run(async () => patch({ serial: await pairSerial(cfg.serial?.baudRate ?? 9600) }))}>
                  {t('printer.choose')}
                </Button>
              </div>
            </Field>
          )}
          {cfg.kind === 'system' && (
            <Field label={t('printer.device')} hint={t('printer.systemHint')}>
              <Select value={cfg.system?.name ?? ''} onChange={(e) => patch({ system: { name: e.target.value } })} aria-label={t('printer.device')}>
                <option value="">—</option>
                {systemPrinters.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                    {p.isDefault ? ` (${t('printer.systemDefault')})` : ''}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {cfg.kind === 'network' && (
            <div className="grid grid-cols-[1fr_8rem] gap-3">
              <Field label={t('printer.host')}>
                <TextInput
                  value={cfg.network?.host ?? ''}
                  placeholder="192.168.1.50"
                  onChange={(e) => patch({ network: { host: e.target.value.trim(), port: cfg.network?.port ?? 9100 } })}
                />
              </Field>
              <Field label={t('printer.port')}>
                <TextInput
                  inputMode="numeric"
                  value={String(cfg.network?.port ?? 9100)}
                  onChange={(e) => patch({ network: { host: cfg.network?.host ?? '', port: Number(e.target.value.replace(/\D/g, '')) || 9100 } })}
                />
              </Field>
            </div>
          )}
          {cfg.kind === 'bluetooth' && (
            <Field label={t('printer.device')} hint={t('printer.bluetoothHint')}>
              <div className="flex gap-2">
                <Select
                  className="flex-1"
                  value={cfg.bluetooth?.address ?? ''}
                  onChange={(e) => patch({ bluetooth: { address: e.target.value, name: btPrinters.find((p) => p.address === e.target.value)?.name } })}
                  aria-label={t('printer.device')}
                >
                  <option value="">—</option>
                  {cfg.bluetooth?.address && !btPrinters.some((p) => p.address === cfg.bluetooth?.address) && (
                    <option value={cfg.bluetooth.address}>
                      {cfg.bluetooth.name ?? cfg.bluetooth.address} ({cfg.bluetooth.address})
                    </option>
                  )}
                  {btPrinters.map((p) => (
                    <option key={p.address} value={p.address}>
                      {p.name} ({p.address})
                    </option>
                  ))}
                </Select>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => void loadBluetooth()}>
                  {t('printer.refreshList')}
                </Button>
              </div>
            </Field>
          )}

          {isThermal(cfg) && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('printer.paper')}>
                <div className="flex gap-2">
                  {([80, 58] as const).map((p) => (
                    <Button key={p} size="sm" variant={cfg.paper === p ? 'primary' : 'secondary'} onClick={() => patch({ paper: p })}>
                      {p} mm · {columnsFor(p)}
                    </Button>
                  ))}
                </div>
              </Field>
              <Field label={t('printer.codePage')} hint={t('printer.codePageHint')}>
                <Select value={cfg.codePage} onChange={(e) => patch({ codePage: e.target.value as CodePage })} aria-label={t('printer.codePage')}>
                  {CODE_PAGES.map((c) => (
                    <option key={c} value={c}>
                      {t(`printer.codePage.${c}` as MessageKey)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Checkbox checked={cfg.cut} onChange={(cut) => patch({ cut })} label={t('printer.cut')} />
              <Checkbox checked={cfg.drawer} onChange={(drawer) => patch({ drawer })} label={t('printer.drawer')} />
              <Checkbox checked={cfg.logo !== false} onChange={(logo) => patch({ logo })} label={t('printer.logo')} />
            </div>
          )}
          {cfg.kind === 'browser' && <Alert tone="info">{t('printer.browserInfo')}</Alert>}
          {message && <Alert tone={message.tone === 'ok' ? 'info' : undefined}>{message.text}</Alert>}
        </div>

        {isThermal(cfg) && (
          <div>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{t('printer.preview')}</div>
            <pre className="max-h-[55vh] overflow-auto rounded-lg border border-slate-200 bg-white p-2 font-mono text-[10px] leading-tight text-black">
              {layoutTicket(test, columnsFor(cfg.paper), cfg.codePage).map((l, i) => (
                // Double size: one character takes two columns on paper, shown here with a space after it.
                <div key={i} className={cx(l.bold && 'font-bold', l.size === 2 && 'text-[1.25em]')}>
                  {(l.size === 2 ? l.text.split('').join(' ') : l.text) || ' '}
                </div>
              ))}
            </pre>
          </div>
        )}
      </div>
    </Modal>
  );
}
