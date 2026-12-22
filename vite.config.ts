import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      onwarn(warning, warn) {
        // @noble ships a `@__PURE__` annotation Rollup cannot interpret; it is a
        // dependency comment, not a problem in SonaWave's own modules.
        if (warning.code === 'INVALID_ANNOTATION' && String(warning.id ?? '').includes('@noble')) {
          return;
        }
        warn(warning);
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    css: true,
    testTimeout: 15000,
    // The DSP suites are CPU-bound and some assert timing budgets; two workers
    // keeps the suite deterministic instead of racing every core.
    maxWorkers: 2,
    setupFiles: './src/test/setup.ts',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
