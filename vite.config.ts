import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { base, buildId, pwaOptions } from './pwa.config.ts';

export default defineConfig({
  plugins: [react(), VitePWA(pwaOptions)],
  base,
  define: { __APP_BUILD__: JSON.stringify(buildId) },
  build: { outDir: process.env.JERKLOG_OUT_DIR ?? 'dist' },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    environment: 'node',
    env: { TZ: 'America/New_York' },
  },
});
