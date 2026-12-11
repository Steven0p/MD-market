// MD Market POS — Windows/Linux shell (SPEC §14, faz 4).
// The web app (apps/client/dist) is served from app://mdmarket so it has a stable origin
// (IndexedDB stays put across updates; the API allows it in CORS_ORIGINS) and works offline.
const { app, BrowserWindow, ipcMain, Menu, net, protocol, safeStorage, screen, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const printing = require('./printing.js');

const ORIGIN = 'app://mdmarket';
const WEB_ROOT = app.isPackaged ? path.join(process.resourcesPath, 'web') : path.resolve(__dirname, '../../client/dist');
const KIOSK = process.argv.includes('--kiosk') || process.env.MDMARKET_KIOSK === '1';

// Same rules as docker/nginx/security-headers.conf, except the API, which can be any server.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  'connect-src https: http:',
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

// A separate profile (local database + printer settings), e.g. for tests or a training register.
if (process.env.MDMARKET_USER_DATA) app.setPath('userData', path.resolve(process.env.MDMARKET_USER_DATA));

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

// One window per computer: two windows would share one local database and one drawer.
if (!app.requestSingleInstanceLock()) app.quit();

let win = null;

function serveApp() {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    let file = path.normalize(path.join(WEB_ROOT, decodeURIComponent(url.pathname)));
    if (!file.startsWith(WEB_ROOT)) return new Response('Forbidden', { status: 403 });
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(WEB_ROOT, 'index.html'); // SPA
    const res = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(res.headers);
    if (file.endsWith('.html')) {
      headers.set('Content-Security-Policy', CSP);
      headers.set('Cache-Control', 'no-cache');
    }
    return new Response(res.body, { status: res.status, headers });
  });
}

function createWindow() {
  // Till screens can be small (800x480, 1024x600): never open larger than the screen.
  const area = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(1366, area.width),
    height: Math.min(820, area.height),
    minWidth: 360,
    minHeight: 400,
    show: false,
    kiosk: KIOSK,
    autoHideMenuBar: true,
    backgroundColor: '#f1f5f9',
    title: 'MD Market POS',
    icon: path.join(WEB_ROOT, 'icon-512.png'), // in resources/web: build/ is not packaged
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  // The work area counts the taskbar out, except on Wayland: a window as large as the screen would hang
  // below it. Maximised, the system fits it.
  const fills = area.width <= 1366 || area.height <= 820;
  win.once('ready-to-show', () => {
    if (fills && !KIOSK) win.maximize();
    win.show();
  });
  // Never leave the app: links to other sites open in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(ORIGIN)) event.preventDefault();
  });
  win.webContents.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && !KIOSK) win.setFullScreen(!win.isFullScreen());
  });
  void win.loadURL(`${ORIGIN}/index.html`);
}

function registerIpc() {
  ipcMain.handle('printer:list', async (event) => {
    const printers = await event.sender.getPrintersAsync();
    return printers.map((p) => ({ name: p.name, isDefault: !!p.isDefault }));
  });
  ipcMain.handle('printer:raw', async (event, target, data) => {
    if (!event.senderFrame?.url.startsWith(ORIGIN)) throw new Error('FORBIDDEN');
    await printing.printRaw(printing.checkTarget(target), printing.checkData(data));
  });
  // Local data protection (SPEC §10.1): the web app's vault key is wrapped by the OS key store,
  // so a copy of the profile on another computer (or another Windows account) cannot open it.
  // Electron 45: the async API (the sync one is deprecated and reports "unavailable" on Linux before
  // the key store answered); the sync one stays as a fallback for older runtimes.
  ipcMain.handle('vault:protect', async (event, key) => {
    if (!event.senderFrame?.url.startsWith(ORIGIN)) throw new Error('FORBIDDEN');
    if (typeof key !== 'string' || key.length === 0 || key.length > 1024) throw new Error('BAD_DATA');
    const async = typeof safeStorage.encryptStringAsync === 'function';
    const available = async ? await safeStorage.isAsyncEncryptionAvailable() : safeStorage.isEncryptionAvailable();
    if (!available) throw new Error('NO_KEY_STORE');
    const wrapped = async ? await safeStorage.encryptStringAsync(key) : safeStorage.encryptString(key);
    return { wrapped: wrapped.toString('base64'), store: keyStore(wrapped) };
  });
  ipcMain.handle('vault:unprotect', async (event, wrapped) => {
    if (!event.senderFrame?.url.startsWith(ORIGIN)) throw new Error('FORBIDDEN');
    if (typeof wrapped !== 'string' || wrapped.length === 0 || wrapped.length > 4096) throw new Error('BAD_DATA');
    const data = Buffer.from(wrapped, 'base64');
    if (typeof safeStorage.decryptStringAsync === 'function') return (await safeStorage.decryptStringAsync(data)).result;
    return safeStorage.decryptString(data);
  });
}

/** dpapi (Windows), keychain (macOS), or the Linux backend: gnome_libsecret, kwallet*, basic_text (weak). */
function keyStore(wrapped) {
  if (process.platform === 'win32') return 'dpapi';
  if (process.platform === 'darwin') return 'keychain';
  // Linux: "v10" is Chromium's fixed fallback key, used when the keyring does not answer, even while
  // getSelectedStorageBackend() names kwallet/libsecret. Only "v11"/"v12" come from the keyring.
  if (wrapped.subarray(0, 3).toString('latin1') === 'v10') return 'basic_text';
  return safeStorage.getSelectedStorageBackend?.() ?? 'unknown';
}

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  // The app asks for nothing (camera, location…): refuse every permission request.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  serveApp();
  registerIpc();
  createWindow();
});

app.on('window-all-closed', () => app.quit());
