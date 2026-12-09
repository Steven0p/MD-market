/**
 * What the native shells add to the web app (SPEC §14, faz 4). The same build runs in a browser,
 * in Electron (Windows/Linux: apps/desktop, bridge from its preload script) and in Capacitor
 * (Android: apps/mobile, MdPrinter plugin). In a plain browser there is no bridge.
 */
export type NativePrinterTarget =
  | { kind: 'system'; name: string }
  | { kind: 'network'; host: string; port: number }
  | { kind: 'bluetooth'; address: string };

export interface NativeBridge {
  platform: 'electron' | 'android';
  /** Sends raw ESC/POS bytes: OS print queue (Electron), TCP 9100 (both), Bluetooth SPP (Android). */
  printRaw(target: NativePrinterTarget, data: Uint8Array): Promise<void>;
  /** Printers installed on the computer (Electron). */
  listSystemPrinters?(): Promise<{ name: string; isDefault: boolean }[]>;
  /** Paired Bluetooth printers (Android). */
  listBluetoothPrinters?(): Promise<{ name: string; address: string }[]>;
  /** Saves or shares a generated file where a download link cannot (Android). */
  saveFile?(name: string, data: Uint8Array, mime: string): Promise<void>;
  /** Share sheet for a text, e.g. a receipt sent by message (Android). */
  shareText?(text: string, title: string): Promise<void>;
  /** Opens a WhatsApp link in the app (Android; only https://wa.me and api.whatsapp.com). */
  openUrl?(url: string): Promise<void>;
  /**
   * Wraps the local vault key (base64) with the OS key store: Electron safeStorage, Android Keystore.
   * `store` names it (dpapi, keychain, gnome_libsecret, kwallet, basic_text, android_keystore).
   */
  protectKey?(key: string): Promise<{ wrapped: string; store: string }>;
  unprotectKey?(wrapped: string): Promise<string>;
}

export function toBase64(data: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(binary);
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  nativePromise?: <T>(plugin: string, method: string, options?: unknown) => Promise<T>;
}

/** Capacitor injects window.Capacitor; MdPrinter is the Java plugin in apps/mobile. */
function capacitorBridge(cap: CapacitorGlobal): NativeBridge | null {
  if (!cap.isNativePlatform?.() || !cap.nativePromise) return null;
  const call = <T,>(method: string, options: unknown = {}) => cap.nativePromise!<T>('MdPrinter', method, options);
  return {
    platform: 'android',
    printRaw: async (target, data) => {
      await call('printRaw', { ...target, data: toBase64(data) });
    },
    listBluetoothPrinters: async () => (await call<{ devices: { name: string; address: string }[] }>('listBluetooth')).devices,
    saveFile: async (name, data, mime) => {
      await call('shareFile', { name, mime, data: toBase64(data) });
    },
    shareText: async (text, title) => {
      await call('shareText', { text, title });
    },
    openUrl: async (url) => {
      await call('openUrl', { url });
    },
    protectKey: (key) => call<{ wrapped: string; store: string }>('protectKey', { key }),
    unprotectKey: async (wrapped) => (await call<{ key: string }>('unprotectKey', { wrapped })).key,
  };
}

let cached: NativeBridge | null | undefined;

export function nativeBridge(): NativeBridge | null {
  if (cached !== undefined) return cached;
  const g = globalThis as { mdmarketNative?: NativeBridge; Capacitor?: CapacitorGlobal };
  cached = g.mdmarketNative ?? (g.Capacitor ? capacitorBridge(g.Capacitor) : null);
  return cached;
}

/** Tests only. */
export function resetNativeBridge(): void {
  cached = undefined;
}
