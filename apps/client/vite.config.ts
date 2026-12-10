import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Relative asset paths so the same build works from file:// (Electron) and Capacitor.
  base: './',
  // One bundle on purpose: the register loads it once and then runs offline.
  // Targets: 2022 browsers (cascade layers, the oldest Tailwind 4 can do with). Newer syntax, oklch colours
  // and range media queries are rewritten, so older phones and tablets get the layout and the colours.
  build: { chunkSizeWarningLimit: 800, target: ['chrome99', 'edge99', 'firefox97', 'safari15.4', 'ios15.4'] },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/health': 'http://localhost:3000',
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    maxWorkers: 2,
  },
});
