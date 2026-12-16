import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { ocrAssets, pdfCharacterMaps } from '../../scripts/ocr-assets.ts';

const maps = pdfCharacterMaps(import.meta.url);
const ocrFiles = ocrAssets(import.meta.url);

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'local-ocr-engines',
      generateBundle() {
        for (const { name, read } of maps)
          this.emitFile({ type: 'asset', fileName: 'cmaps/' + name, source: read() });
        for (const { name, read } of ocrFiles)
          this.emitFile({
            type: 'asset',
            fileName: 'ocr/' + name,
            source: read(),
          });
      },
      configureServer(server) {
        server.middlewares.use('/cmaps/', (req, res, next) => {
          const file = maps.find(({ name }) => req.url === '/' + name);
          if (!file) return next();
          res.setHeader(
            'Content-Type',
            file.name === 'LICENSE' ? 'text/plain' : 'application/octet-stream',
          );
          res.end(file.read());
        });
        server.middlewares.use('/ocr/', (req, res, next) => {
          const file = ocrFiles.find(({ name }) => req.url === '/' + name);
          if (!file) return next();
          res.setHeader(
            'Content-Type',
            file.name.endsWith('.gz')
              ? 'application/gzip'
              : file.name === 'LICENSE'
                ? 'text/plain'
                : 'text/javascript',
          );
          res.end(file.read());
        });
      },
    },
    tailwindcss(),
    VitePWA({
      selfDestroying: true,
      registerType: 'autoUpdate',
      manifest: {
        name: '智阅织程 · ScholarWeave AI4S 科研智能体',
        short_name: '智阅织程',
        description: '从多模态文献解析、因果免疫抗幻觉精读到出版级可视化的一体化科研智能体工作台',
        theme_color: '#ffffff',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        icons: [
          {
            src: '/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8788',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
