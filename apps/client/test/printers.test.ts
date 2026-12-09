import { DEFAULT_SETTINGS } from '@mdmarket/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { DRAWER_KICK } from '../src/lib/escpos.ts';
import { type NativeBridge, type NativePrinterTarget, resetNativeBridge, toBase64 } from '../src/lib/native.ts';
import {
  availableKinds,
  DEFAULT_PRINTER,
  listBluetoothPrinters,
  openDrawer,
  type PrinterConfig,
  PrinterError,
  printOnThermal,
  sendBytes,
  testTicket,
  ticketBytes,
} from '../src/lib/printers.ts';
import { applyPrinter, autoPrintTicket, usePrinterStatus } from '../src/ui/printing.ts';
import { TicketBuilder } from '../src/ui/ticket.tsx';

const g = globalThis as { mdmarketNative?: NativeBridge; Capacitor?: unknown };
const nav = globalThis.navigator as Navigator & { usb?: unknown };

function fakeBridge(platform: 'electron' | 'android', fail = false) {
  const jobs: { target: NativePrinterTarget; data: Uint8Array }[] = [];
  g.mdmarketNative = {
    platform,
    printRaw: async (target, data) => {
      await new Promise((r) => setTimeout(r, 5));
      if (fail) throw new Error('ECONNREFUSED 192.168.1.50:9100');
      jobs.push({ target, data });
    },
  };
  resetNativeBridge();
  return jobs;
}

afterEach(() => {
  delete g.mdmarketNative;
  delete g.Capacitor;
  delete nav.usb;
  resetNativeBridge();
  applyPrinter(DEFAULT_PRINTER);
});

const cash = new TicketBuilder().text('Mèsi').build(true);

describe('printer kinds', () => {
  it('offers what the platform can do', () => {
    expect(availableKinds()).toEqual(['browser']);
    fakeBridge('electron');
    expect(availableKinds()).toEqual(['browser', 'system', 'network']);
    fakeBridge('android');
    expect(availableKinds()).toEqual(['browser', 'bluetooth', 'network']);
  });

  it('talks to the Android plugin through window.Capacitor', async () => {
    const calls: unknown[] = [];
    g.Capacitor = {
      isNativePlatform: () => true,
      nativePromise: async (plugin: string, method: string, options: unknown) => {
        calls.push([plugin, method, options]);
        return method === 'listBluetooth' ? { devices: [{ name: 'MTP-II', address: '00:11:22:33:44:55' }] } : {};
      },
    };
    resetNativeBridge();
    const cfg: PrinterConfig = { ...DEFAULT_PRINTER, kind: 'bluetooth', bluetooth: { address: '00:11:22:33:44:55' } };
    await sendBytes(cfg, Uint8Array.from([1, 2, 3]));
    expect(calls).toEqual([['MdPrinter', 'printRaw', { kind: 'bluetooth', address: '00:11:22:33:44:55', data: toBase64(Uint8Array.from([1, 2, 3])) }]]);
    expect(availableKinds()).toEqual(['browser', 'bluetooth', 'network']);
  });

  it('turns the Android plugin error codes into PrinterErrors', async () => {
    const reject = (code: string, message: string) => Object.assign(new Error(message), { code });
    g.Capacitor = {
      isNativePlatform: () => true,
      nativePromise: async (_plugin: string, method: string) => {
        throw method === 'listBluetooth' ? reject('PERMISSION_DENIED', 'no') : reject('BLUETOOTH_OFF', 'Bluetooth fèmen');
      },
    };
    resetNativeBridge();
    const cfg: PrinterConfig = { ...DEFAULT_PRINTER, kind: 'bluetooth', bluetooth: { address: '00:11:22:33:44:55' } };
    await expect(sendBytes(cfg, Uint8Array.from([1]))).rejects.toMatchObject({ name: 'PrinterError', code: 'BLUETOOTH_OFF' });
    await expect(listBluetoothPrinters()).rejects.toMatchObject({ name: 'PrinterError', code: 'PERMISSION_DENIED' });
    // An error without a known code keeps its own message.
    g.Capacitor = { isNativePlatform: () => true, nativePromise: async () => Promise.reject(reject('BAD_DATA', 'Tikè a twò gwo')) };
    resetNativeBridge();
    await expect(sendBytes(cfg, Uint8Array.from([1]))).rejects.toThrow('Tikè a twò gwo');
  });
});

describe('store logo on tickets', () => {
  const RASTER = Buffer.from([0x1d, 0x76, 0x30, 0]); // GS v 0
  it('prints by default (also for printers saved before the setting existed) and can be turned off', () => {
    const cfg: PrinterConfig = { ...DEFAULT_PRINTER, kind: 'network', network: { host: '192.168.1.50', port: 9100 } };
    const test = testTicket(cfg, DEFAULT_SETTINGS, { title: 'Tès', kind: 'Rezo' });
    expect(Buffer.from(ticketBytes(cfg, test)).includes(RASTER)).toBe(true);
    expect(Buffer.from(ticketBytes({ ...cfg, logo: true }, test)).includes(RASTER)).toBe(true);
    expect(Buffer.from(ticketBytes({ ...cfg, logo: false }, test)).includes(RASTER)).toBe(false);
  });
});

describe('sending', () => {
  it('sends ESC/POS to a network printer through the native shell, one job after the other', async () => {
    const jobs = fakeBridge('electron');
    const cfg: PrinterConfig = { ...DEFAULT_PRINTER, kind: 'network', network: { host: '192.168.1.50', port: 9100 } };
    await Promise.all([printOnThermal(cfg, cash), openDrawer(cfg), printOnThermal(cfg, testTicket(cfg, DEFAULT_SETTINGS, { title: 'Tès', kind: 'Rezo' }))]);
    expect(jobs.map((j) => j.target)).toEqual(Array(3).fill({ kind: 'network', host: '192.168.1.50', port: 9100 }));
    const first = Buffer.from(jobs[0]!.data);
    expect(first.includes(Buffer.from('M\x8Asi', 'latin1'))).toBe(true); // è in PC850
    expect(first.includes(Buffer.from(DRAWER_KICK))).toBe(true);
    expect([...jobs[1]!.data]).toEqual([0x1b, 0x40, ...DRAWER_KICK]);
  });

  it('refuses a printer that is not chosen yet or not available here', async () => {
    fakeBridge('electron');
    await expect(sendBytes({ ...DEFAULT_PRINTER, kind: 'system' }, new Uint8Array(1))).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    await expect(sendBytes({ ...DEFAULT_PRINTER, kind: 'usb' }, new Uint8Array(1))).rejects.toBeInstanceOf(PrinterError);
    resetNativeBridge();
    delete g.mdmarketNative;
    await expect(sendBytes({ ...DEFAULT_PRINTER, kind: 'network', network: { host: 'x', port: 9100 } }, new Uint8Array(1))).rejects.toMatchObject({
      code: 'NOT_SUPPORTED',
    });
  });

  it('writes to the bulk OUT endpoint of the remembered WebUSB printer, in chunks', async () => {
    const sent: number[] = [];
    const claimed: number[] = [];
    const device = {
      vendorId: 0x0416,
      productId: 0x5011,
      opened: false,
      configuration: null as unknown,
      open: async () => {
        device.opened = true;
      },
      selectConfiguration: async () => {
        device.configuration = {
          interfaces: [
            { interfaceNumber: 0, claimed: false, alternates: [{ interfaceClass: 3, endpoints: [{ endpointNumber: 1, direction: 'in', type: 'interrupt' }] }] },
            { interfaceNumber: 1, claimed: false, alternates: [{ interfaceClass: 7, endpoints: [{ endpointNumber: 3, direction: 'out', type: 'bulk' }] }] },
          ],
        };
      },
      claimInterface: async (n: number) => {
        claimed.push(n);
      },
      transferOut: async (ep: number, data: Uint8Array) => {
        expect(ep).toBe(3);
        sent.push(data.length);
        return { status: 'ok' };
      },
    };
    Object.defineProperty(nav, 'usb', { value: { getDevices: async () => [device], requestDevice: async () => device }, configurable: true });
    const cfg: PrinterConfig = { ...DEFAULT_PRINTER, kind: 'usb', usb: { vendorId: 0x0416, productId: 0x5011 } };
    await sendBytes(cfg, new Uint8Array(40_000));
    expect(claimed).toEqual([1]);
    expect(sent).toEqual([16_384, 16_384, 7_232]);
    await expect(sendBytes({ ...cfg, usb: { vendorId: 1, productId: 2 } }, new Uint8Array(1))).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('automatic printing', () => {
  it('prints by itself on a thermal printer and reports a failure without opening a dialog', async () => {
    const jobs = fakeBridge('electron');
    applyPrinter({ ...DEFAULT_PRINTER, kind: 'system', system: { name: 'POS-80' } });
    await autoPrintTicket(cash);
    expect(jobs).toHaveLength(1);
    expect(usePrinterStatus.getState().error).toBeNull();

    fakeBridge('electron', true);
    await autoPrintTicket(cash);
    expect(usePrinterStatus.getState().error).toBe('ECONNREFUSED 192.168.1.50:9100');
  });

  it('does nothing by itself with the print dialog', async () => {
    const jobs = fakeBridge('electron');
    applyPrinter(DEFAULT_PRINTER);
    await autoPrintTicket(cash);
    expect(jobs).toHaveLength(0);
  });
});
