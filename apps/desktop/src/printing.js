// Raw ESC/POS to a receipt printer (the web app encodes the bytes, see apps/client/src/lib/escpos.ts).
//   network: TCP port 9100 (most Ethernet/Wi-Fi printers)
//   system:  an installed printer queue, data type RAW — Windows: winspool (rawprint.ps1), Linux: CUPS lp -o raw
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const MAX_BYTES = 1024 * 1024;

function checkTarget(target) {
  if (!target || typeof target !== 'object') throw new Error('BAD_TARGET');
  if (target.kind === 'network') {
    const port = Number(target.port);
    if (typeof target.host !== 'string' || !/^[A-Za-z0-9.:-]{1,253}$/.test(target.host)) throw new Error('BAD_HOST');
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('BAD_PORT');
    return { kind: 'network', host: target.host, port };
  }
  if (target.kind === 'system') {
    if (typeof target.name !== 'string' || !target.name || target.name.length > 256 || /[\0\r\n"]/.test(target.name)) throw new Error('BAD_PRINTER');
    return { kind: 'system', name: target.name };
  }
  throw new Error('BAD_TARGET');
}

function checkData(data) {
  if (!(data instanceof Uint8Array) || data.length === 0 || data.length > MAX_BYTES) throw new Error('BAD_DATA');
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
}

function sendTcp(host, port, data, timeoutMs = 7000) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error(`TIMEOUT ${host}:${port}`)));
    socket.once('error', reject);
    socket.once('connect', () => socket.end(data));
    socket.once('close', (hadError) => {
      if (!hadError) resolve();
    });
  });
}

function run(cmd, args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, args, { windowsHide: true, timeout: 30_000 }, (err, _stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).toString().trim().split('\n').pop()));
      else resolve();
    });
    if (input) child.stdin.end(input);
  });
}

function scriptPath() {
  // Packaged: resources/rawprint.ps1 (outside the asar archive, PowerShell must read it).
  const packaged = process.resourcesPath && path.join(process.resourcesPath, 'rawprint.ps1');
  return packaged && fs.existsSync(packaged) ? packaged : path.join(__dirname, 'rawprint.ps1');
}

async function spoolWindows(name, data) {
  const { app } = require('electron');
  const file = path.join(os.tmpdir(), `mdmarket-${crypto.randomUUID()}.bin`);
  fs.writeFileSync(file, data);
  try {
    // The C# helper is compiled once into the user's folder, later prints load it directly.
    const dll = path.join(app.getPath('userData'), 'MdRawPrinter.dll');
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath(), '-Printer', name, '-Path', file, '-Dll', dll]);
  } finally {
    fs.rmSync(file, { force: true });
  }
}

function spoolCups(name, data) {
  return run('lp', ['-d', name, '-o', 'raw', '-t', 'MD Market'], data);
}

async function printRaw(target, data) {
  if (target.kind === 'network') return sendTcp(target.host, target.port, data);
  if (process.platform === 'win32') return spoolWindows(target.name, data);
  return spoolCups(target.name, data);
}

module.exports = { checkTarget, checkData, printRaw, sendTcp };
