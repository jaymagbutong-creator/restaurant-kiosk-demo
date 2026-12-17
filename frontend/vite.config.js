
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const frontendRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  server: {
    host: '0.0.0.0',
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
      '/backend': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
  build: {
    rolldownOptions: {
      input: {
        kiosk: resolve(frontendRoot, 'index.html'),
        pos: resolve(frontendRoot, 'pos.html'),
        kds: resolve(frontendRoot, 'kds.html'),
        inventory: resolve(frontendRoot, 'inventory.html'),
        display: resolve(frontendRoot, 'display.html'),
        reports: resolve(frontendRoot, 'reports.html'),
      },
    },
  },
});
