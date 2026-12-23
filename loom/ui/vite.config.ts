import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': import.meta.dirname } },
  // Files of their own instead of data: addresses, which the page is not allowed to load.
  build: { emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 1500 },
  server: { host: '127.0.0.1', port: 4300, proxy: { '/api': 'http://127.0.0.1:4100' } },
});
