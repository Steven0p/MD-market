import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Each test file runs its own in-memory PGlite (~300-500 MB); keep RAM use modest.
    maxWorkers: 2,
  },
});
