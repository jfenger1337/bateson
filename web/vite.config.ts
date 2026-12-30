import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  root: path.resolve(import.meta.dirname),
  plugins: [react()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src'), '@lib': path.resolve(import.meta.dirname, '..', 'lib') } },
  // changeOrigin off (a plain address turns it on): the server refuses a post whose Origin is not its Host, so it must
  // see the Host the page was opened on.
  server: { port: 5848, proxy: { '/api': { target: `http://localhost:${process.env.BATESON_PORT || 4848}`, changeOrigin: false } } },
  build: { outDir: path.resolve(import.meta.dirname, 'dist'), emptyOutDir: true },
});
