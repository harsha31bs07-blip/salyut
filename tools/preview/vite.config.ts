import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  root: __dirname,
  plugins: [react()],
  server: { port: 5199, fs: { allow: [path.resolve(__dirname, '../..')] } },
  resolve: { alias: { '@devvit/web/client': path.resolve(__dirname, 'devvit-stub.ts') } },
});
