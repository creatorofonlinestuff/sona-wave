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
    // The DSP and full-studio jsdom suites are CPU-bound on slow machines; 15 s
    // flaked under load even though every test passes in isolation.
    testTimeout: 45000,
    // Two workers keeps the suite deterministic instead of racing every core.
    maxWorkers: 2,
    setupFiles: './src/test/setup.ts',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
