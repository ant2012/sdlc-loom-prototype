import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: { emptyOutDir: true },
  server: { host: '127.0.0.1', port: 4300, proxy: { '/api': 'http://127.0.0.1:4100' } },
});
