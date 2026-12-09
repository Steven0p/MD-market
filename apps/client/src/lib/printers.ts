import type { Settings } from '@mdmarket/shared';
import { type Ticket, TicketBuilder } from '../ui/ticket.tsx';
import { type CodePage, columnsFor, drawerKickBytes, encodeTicket } from './escpos.ts';
import { type NativePrinterTarget, nativeBridge } from './native.ts';

/**
 * Receipt printer of this register (SPEC §6.10). Stored on the device (meta "printer"), not on the
 * server: each register has its own hardware.
 *   browser   print dialog (any printer with a driver; no automatic print, no drawer)
 *   usb       WebUSB, Chrome/Edge (on Windows the printer needs the WinUSB driver, see docs)
 *   serial    Web Serial, Chrome/Edge (USB-serial printers, Bluetooth paired as a COM port)
 *   system    a printer installed on the computer, raw ESC/POS through its queue (Windows/Linux app)
 *   network   Ethernet/Wi-Fi printer, TCP port 9100 (Windows/Linux app, Android app)
 *   bluetooth paired Bluetooth printer (Android app)
 */
export type PrinterKind = 'browser' | 'usb' | 'serial' | 'system' | 'network' | 'bluetooth';

export interface PrinterConfig {
  kind: PrinterKind;
  paper: 58 | 80;
  codePage: CodePage;
  cut: boolean;
  /** Kick the drawer (plugged into the printer) on cash tickets. */
  drawer: boolean;
  /** Store logo at the top of tickets (GS v 0 raster). Missing = on; turn off for printers that print garbage. */
  logo?: boolean;
  usb?: { vendorId: number; productId: number; serialNumber?: string; name?: string };
  serial?: { usbVendorId?: number; usbProductId?: number; baudRate: number };
  system?: { name: string };
  network?: { host: string; port: number };
  bluetooth?: { address: string; name?: string };
}

export const DEFAULT_PRINTER: PrinterConfig = { kind: 'browser', paper: 80, codePage: 'cp850', cut: true, drawer: true };

export const PRINTER_ERROR_CODES = [
  'NOT_SUPPORTED',
  'NOT_CONFIGURED',
  'NOT_FOUND',
  'NO_ENDPOINT',
  'SEND_FAILED',
  'BLUETOOTH_OFF',
  'PERMISSION_DENIED',
] as const;
export type PrinterErrorCode = (typeof PRINTER_ERROR_CODES)[number];

export class PrinterError extends Error {
  constructor(
    readonly code: PrinterErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'PrinterError';
  }
}

/** The Android plugin rejects with { code, message } using the same codes: make them PrinterErrors. */
export function toPrinterError(err: unknown): unknown {
  if (err instanceof PrinterError) return err;
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && (PRINTER_ERROR_CODES as readonly string[]).includes(code)
    ? new PrinterError(code as PrinterErrorCode, err instanceof Error ? err.message : undefined)
    : err;
}

// ---------------------------------------------------------------- what this platform can do
interface UsbEndpoint {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
}
interface UsbInterface {
  interfaceNumber: number;
  claimed: boolean;
  alternates: { interfaceClass: number; endpoints: UsbEndpoint[] }[];
}
interface UsbDevice {
  vendorId: number;
  productId: number;
  serialNumber?: string;
  productName?: string;
  opened: boolean;
  configuration: { interfaces: UsbInterface[] } | null;
  open(): Promise<void>;
  selectConfiguration(n: number): Promise<void>;
  claimInterface(n: number): Promise<void>;
  transferOut(endpoint: number, data: Uint8Array): Promise<{ status: string }>;
}
interface WebUsb {
  getDevices(): Promise<UsbDevice[]>;
  requestDevice(options: { filters: { classCode?: number; vendorId?: number }[] }): Promise<UsbDevice>;
}
interface SerialPortLike {
  getInfo(): { usbVendorId?: number; usbProductId?: number };
  open(options: { baudRate: number }): Promise<void>;
  writable: WritableStream<Uint8Array> | null;
}
interface WebSerial {
  getPorts(): Promise<SerialPortLike[]>;
  requestPort(options?: { filters?: unknown[] }): Promise<SerialPortLike>;
}

const nav = () => (typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { usb?: WebUsb; serial?: WebSerial }));

export function availableKinds(): PrinterKind[] {
  const kinds: PrinterKind[] = ['browser'];
  const native = nativeBridge();
  if (native?.platform === 'electron') kinds.push('system', 'network');
  if (native?.platform === 'android') kinds.push('bluetooth', 'network');
  // WebUSB / Web Serial: Chrome and Edge. The apps use their own, simpler paths above.
  if (!native && nav()?.usb) kinds.push('usb');
  if (!native && nav()?.serial) kinds.push('serial');
  return kinds;
}

// ---------------------------------------------------------------- pairing (needs a click: browser rule)
/** Asks the browser to pick a USB printer (class 7) and remembers which one. */
export async function pairUsb(): Promise<NonNullable<PrinterConfig['usb']>> {
  const usb = nav()?.usb;
  if (!usb) throw new PrinterError('NOT_SUPPORTED');
  // Class 7 = printer; many cheap ESC/POS printers declare vendor class 0xFF, so allow all devices.
  const device = await usb.requestDevice({ filters: [] });
  return { vendorId: device.vendorId, productId: device.productId, serialNumber: device.serialNumber, name: device.productName };
}

export async function pairSerial(baudRate = 9600): Promise<NonNullable<PrinterConfig['serial']>> {
  const serial = nav()?.serial;
  if (!serial) throw new PrinterError('NOT_SUPPORTED');
  const port = await serial.requestPort();
  const info = port.getInfo();
  return { usbVendorId: info.usbVendorId, usbProductId: info.usbProductId, baudRate };
}

// ---------------------------------------------------------------- sending bytes
function bulkOut(device: UsbDevice): { iface: UsbInterface; endpoint: number } {
  const interfaces = device.configuration?.interfaces ?? [];
  // Prefer the printer-class interface, then any interface with a bulk OUT endpoint.
  const ordered = [...interfaces].sort((a, b) => Number(b.alternates[0]?.interfaceClass === 7) - Number(a.alternates[0]?.interfaceClass === 7));
  for (const iface of ordered) {
    for (const alt of iface.alternates) {
      const ep = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
      if (ep) return { iface, endpoint: ep.endpointNumber };
    }
  }
  throw new PrinterError('NO_ENDPOINT');
}

async function sendUsb(sel: NonNullable<PrinterConfig['usb']>, data: Uint8Array): Promise<void> {
  const usb = nav()?.usb;
  if (!usb) throw new PrinterError('NOT_SUPPORTED');
  const device = (await usb.getDevices()).find(
    (d) => d.vendorId === sel.vendorId && d.productId === sel.productId && (!sel.serialNumber || d.serialNumber === sel.serialNumber),
  );
  if (!device) throw new PrinterError('NOT_FOUND');
  if (!device.opened) await device.open();
  if (!device.configuration) await device.selectConfiguration(1);
  const { iface, endpoint } = bulkOut(device);
  if (!iface.claimed) await device.claimInterface(iface.interfaceNumber);
  for (let i = 0; i < data.length; i += 16_384) {
    const res = await device.transferOut(endpoint, data.subarray(i, i + 16_384));
    if (res.status !== 'ok') throw new PrinterError('SEND_FAILED', `USB ${res.status}`);
  }
}

async function sendSerial(sel: NonNullable<PrinterConfig['serial']>, data: Uint8Array): Promise<void> {
  const serial = nav()?.serial;
  if (!serial) throw new PrinterError('NOT_SUPPORTED');
  const ports = await serial.getPorts();
  const port =
    ports.find((p) => {
      const info = p.getInfo();
      return sel.usbVendorId === undefined || (info.usbVendorId === sel.usbVendorId && info.usbProductId === sel.usbProductId);
    }) ?? null;
  if (!port) throw new PrinterError('NOT_FOUND');
  if (!port.writable) await port.open({ baudRate: sel.baudRate });
  const writer = port.writable!.getWriter();
  try {
    await writer.write(data);
  } finally {
    writer.releaseLock();
  }
}

function nativeTarget(cfg: PrinterConfig): NativePrinterTarget {
  if (cfg.kind === 'system' && cfg.system?.name) return { kind: 'system', name: cfg.system.name };
  if (cfg.kind === 'network' && cfg.network?.host) return { kind: 'network', host: cfg.network.host, port: cfg.network.port || 9100 };
  if (cfg.kind === 'bluetooth' && cfg.bluetooth?.address) return { kind: 'bluetooth', address: cfg.bluetooth.address };
  throw new PrinterError('NOT_CONFIGURED');
}

// One print at a time: two tickets must not interleave on the wire.
let queue: Promise<unknown> = Promise.resolve();

export function sendBytes(cfg: PrinterConfig, data: Uint8Array): Promise<void> {
  const job = queue.then(async () => {
    switch (cfg.kind) {
      case 'usb':
        if (!cfg.usb) throw new PrinterError('NOT_CONFIGURED');
        return sendUsb(cfg.usb, data);
      case 'serial':
        if (!cfg.serial) throw new PrinterError('NOT_CONFIGURED');
        return sendSerial(cfg.serial, data);
      case 'system':
      case 'network':
      case 'bluetooth': {
        const native = nativeBridge();
        if (!native) throw new PrinterError('NOT_SUPPORTED');
        try {
          return await native.printRaw(nativeTarget(cfg), data);
        } catch (err) {
          throw toPrinterError(err);
        }
      }
      default:
        throw new PrinterError('NOT_SUPPORTED');
    }
  });
  queue = job.catch(() => undefined);
  return job;
}

/** Paired Bluetooth devices, printers first (Android app). */
export async function listBluetoothPrinters(): Promise<{ name: string; address: string }[]> {
  const native = nativeBridge();
  if (!native?.listBluetoothPrinters) throw new PrinterError('NOT_SUPPORTED');
  try {
    return await native.listBluetoothPrinters();
  } catch (err) {
    throw toPrinterError(err);
  }
}

export function isThermal(cfg: PrinterConfig | null | undefined): cfg is PrinterConfig {
  return !!cfg && cfg.kind !== 'browser';
}

export function ticketBytes(cfg: PrinterConfig, ticket: Ticket): Uint8Array {
  return encodeTicket(ticket, {
    columns: columnsFor(cfg.paper),
    codePage: cfg.codePage,
    cut: cfg.cut,
    drawer: cfg.drawer,
    logo: cfg.logo !== false,
  });
}

export const printOnThermal = (cfg: PrinterConfig, ticket: Ticket) => sendBytes(cfg, ticketBytes(cfg, ticket));

export const openDrawer = (cfg: PrinterConfig) => sendBytes(cfg, drawerKickBytes());

/** A page to check the setup: width ruler, accents of Kreyòl and French, sizes, cut. */
export function testTicket(cfg: PrinterConfig, settings: Settings, labels: { title: string; kind: string }): Ticket {
  const columns = columnsFor(cfg.paper);
  return new TicketBuilder()
    .logo()
    .center(settings.storeName, { bold: true, size: 2 })
    .center(labels.title, { bold: true })
    .rule()
    .row(labels.kind, `${cfg.paper} mm · ${columns}`)
    .row('Code page', cfg.codePage.toUpperCase())
    .text('1234567890'.repeat(Math.ceil(columns / 10)).slice(0, columns))
    .text('Kreyòl: Mèsi, n ap tann ou demen!')
    .text('Français: Reçu, déjà payé, à bientôt')
    .row('Total', '1,725.00 HTG', { bold: true, size: 2 })
    .rule()
    .build(false);
}
