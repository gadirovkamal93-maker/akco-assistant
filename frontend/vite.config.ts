import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/ws': {
        target: 'http://127.0.0.1:8000',
        ws: true,
      },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    proxy: {
      '/ws': {
        target: 'http://127.0.0.1:8000',
        ws: true,
      },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    // Three.js alone is ~600 kB minified; one chunk is fine for a local-first app.
    chunkSizeWarningLimit: 900,
  },
});
