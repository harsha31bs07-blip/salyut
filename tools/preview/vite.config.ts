import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  root: __dirname,
  plugins: [
    react(),
    {
      // the splash talks to a fake server here (?mine=swept|miss|open)
      name: 'splash-trpc-stub',
      enforce: 'pre',
      resolveId: (src, importer) => (src === './trpc' && importer?.split(path.sep).join('/').endsWith('src/client/splash.tsx') ? path.resolve(__dirname, 'splash-trpc-stub.ts') : null),
    },
  ],
  server: { port: 5199, fs: { allow: [path.resolve(__dirname, '../..')] } },
  resolve: { alias: { '@devvit/web/client': path.resolve(__dirname, 'devvit-stub.ts') } },
});
