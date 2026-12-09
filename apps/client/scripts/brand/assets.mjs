// Builds every logo file the apps use from the SVGs in ./svg (made by logo.py):
//   client  src/assets/brand/*.svg, logo-pdf.png · public/ favicon, icons, manifest icons
//           src/lib/receipt-logo.ts (1-bit bitmap for ESC/POS printers, halftone gray M)
//   desktop apps/desktop/build/icon.png · build/icons/*.png (Linux menu)
//   android mipmap-*/ic_launcher*.png, drawable*/splash.png
// SVGs are drawn on a canvas in Firefox (playwright-core), so every size is rendered sharp, not scaled
// from one PNG, and keeps its transparency.
//
//   node apps/client/scripts/brand/assets.mjs   (PLAYWRIGHT_FROM=/path/to/node_modules/ if not installed here)
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const client = join(here, '../..');
const apps = join(client, '..');
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url);
const { firefox } = require('playwright-core');

const svgText = (name) => readFileSync(join(here, 'svg', name), 'utf8');
const dataUrl = (name) => `data:image/svg+xml;base64,${Buffer.from(svgText(name)).toString('base64')}`;
const out = (path) => {
  mkdirSync(dirname(path), { recursive: true });
  return path;
};

const browser = await firefox.launch();
const page = await browser.newPage();

/** Draws `svg` scaled to `scale` of the smaller side, centered on a w x h PNG (transparent unless bg). */
async function render(path, w, h, svg, { bg = null, scale = 1, circle = false } = {}) {
  const png = await page.evaluate(
    async ({ src, w, h, side, bg, circle }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (bg) {
        ctx.fillStyle = bg;
        if (circle) {
          ctx.beginPath();
          ctx.arc(w / 2, h / 2, Math.min(w, h) / 2, 0, Math.PI * 2);
          ctx.fill();
        } else ctx.fillRect(0, 0, w, h);
      }
      ctx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side);
      return canvas.toDataURL('image/png').split(',')[1];
    },
    { src: dataUrl(svg), w, h, side: Math.round(Math.min(w, h) * scale), bg, circle },
  );
  writeFileSync(out(path), Buffer.from(png, 'base64'));
}

/** Writes every file; returns the receipt bitmap size. */
async function build() {
  // ---------------------------------------------------------------- client
  const brand = join(client, 'src/assets/brand');
  for (const name of ['logo.svg', 'logo-mark.svg', 'logo-receipt.svg']) copyFileSync(join(here, 'svg', name), out(join(brand, name)));
  await render(join(brand, 'logo-pdf.png'), 480, 480, 'logo.svg');

  const pub = join(client, 'public');
  copyFileSync(join(here, 'svg/favicon.svg'), out(join(pub, 'favicon.svg')));
  await render(join(pub, 'favicon-32.png'), 32, 32, 'favicon.svg');
  await render(join(pub, 'apple-touch-icon.png'), 180, 180, 'logo-mark.svg', { bg: '#ffffff', scale: 0.92 });
  await render(join(pub, 'icon-192.png'), 192, 192, 'logo-icon.svg');
  await render(join(pub, 'icon-512.png'), 512, 512, 'logo-icon.svg');
  await render(join(pub, 'icon-maskable-512.png'), 512, 512, 'logo-mark.svg', { bg: '#ffffff', scale: 0.78 });

  // Receipt bitmap: 256 dots (32 mm at 203 dpi) fits 58 mm and 80 mm paper. Blank rows at the top and
  // bottom are trimmed.
  const raster = await page.evaluate(async (src) => {
    const W = 256;
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = W;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, W);
    ctx.drawImage(img, 0, 0, W, W);
    const px = ctx.getImageData(0, 0, W, W).data;
    const lum = new Float32Array(W * W);
    for (let i = 0; i < W * W; i++) lum[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    // Ordered (Bayer 4 x 4) dithering: black stays black, white stays white, the gray M becomes an
    // even halftone that thermal heads print cleanly.
    const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    const black = new Uint8Array(W * W);
    for (let y = 0; y < W; y++) {
      for (let x = 0; x < W; x++) {
        const threshold = ((bayer[(y & 3) * 4 + (x & 3)] + 0.5) / 16) * 255;
        black[y * W + x] = lum[y * W + x] < threshold ? 1 : 0;
      }
    }
    const rowHasInk = (y) => black.subarray(y * W, (y + 1) * W).some((b) => b);
    let top = 0;
    while (top < W && !rowHasInk(top)) top++;
    let bottom = W - 1;
    while (bottom > top && !rowHasInk(bottom)) bottom--;
    const height = bottom - top + 1;
    const bytesPerRow = W / 8;
    const bytes = new Uint8Array(bytesPerRow * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < W; x++) {
        if (black[(y + top) * W + x]) bytes[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return { width: W, height, data: btoa(bin) };
  }, dataUrl('logo-receipt.svg'));

  const lines = raster.data.match(/.{1,100}/g).map((l) => `  '${l}'`).join(' +\n');
  writeFileSync(
    out(join(client, 'src/lib/receipt-logo.ts')),
    `// Generated by scripts/brand/assets.mjs from scripts/brand/svg/logo-receipt.svg: do not edit.
// Store logo for thermal printers, 1 bit per dot (1 = black), rows of ${raster.width / 8} bytes, most significant bit first.
export const RECEIPT_LOGO = {
  width: ${raster.width},
  height: ${raster.height},
  data:
${lines},
};
`,
  );

  // ---------------------------------------------------------------- desktop (Electron)
  await render(join(apps, 'desktop/build/icon.png'), 1024, 1024, 'logo-icon.svg');
  // Linux menus only look up the standard hicolor sizes (no 1024). The full mark is unreadable when tiny.
  for (const n of [16, 24, 32, 48, 64, 128, 256, 512]) {
    await render(join(apps, `desktop/build/icons/${n}x${n}.png`), n, n, n <= 32 ? 'favicon.svg' : 'logo-icon.svg');
  }

  // ---------------------------------------------------------------- android
  const res = join(apps, 'mobile/android/app/src/main/res');
  const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  for (const [d, k] of Object.entries(densities)) {
    await render(join(res, `mipmap-${d}/ic_launcher.png`), 48 * k, 48 * k, 'logo-icon.svg');
    await render(join(res, `mipmap-${d}/ic_launcher_round.png`), 48 * k, 48 * k, 'logo-mark.svg', { bg: '#ffffff', scale: 0.96, circle: true });
    // Adaptive icon: 108 dp layer, the launcher shows the middle 72 dp; keep the logo inside 66 dp.
    await render(join(res, `mipmap-${d}/ic_launcher_foreground.png`), 108 * k, 108 * k, 'logo-mark.svg', { scale: 0.6 });
  }
  const splash = { mdpi: [480, 320], hdpi: [800, 480], xhdpi: [1280, 720], xxhdpi: [1600, 960], xxxhdpi: [1920, 1280] };
  await render(join(res, 'drawable/splash.png'), 480, 320, 'logo.svg', { bg: '#ffffff', scale: 0.62 });
  for (const [d, [w, h]] of Object.entries(splash)) {
    await render(join(res, `drawable-land-${d}/splash.png`), w, h, 'logo.svg', { bg: '#ffffff', scale: 0.62 });
    await render(join(res, `drawable-port-${d}/splash.png`), h, w, 'logo.svg', { bg: '#ffffff', scale: 0.62 });
  }
  return raster;
}

try {
  await page.setContent('<html><body></body></html>');
  const raster = await build();
  console.log(`receipt logo ${raster.width} x ${raster.height}; icons, splash screens and client assets written`);
} finally {
  await browser.close();
}
