import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        // Keep the studio shell small by isolating the heavy vendors.
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'vendor-react';
          if (/[\\/]node_modules[\\/](fft\.js|ml-matrix|complex\.js|tonal|@tonaljs)[\\/]/.test(id)) {
            return 'vendor-dsp';
          }
          if (/[\\/]node_modules[\\/]@noble[\\/]/.test(id)) return 'vendor-crypto';
          return 'vendor';
        },
      },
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
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}'],
  },
});
