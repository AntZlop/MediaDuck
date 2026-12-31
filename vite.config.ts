import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import electron from 'vite-plugin-electron';
import renderer from 'vite-plugin-electron-renderer';
import { build as esbuild } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

function jassubAssetsPlugin(): Plugin {
  const jassubDistDir = path.resolve(__dirname, 'node_modules/jassub/dist');
  const outDir = path.resolve(__dirname, 'dist/jassub');

  async function emitJassubAssets() {
    if (!fs.existsSync(jassubDistDir)) return;
    fs.mkdirSync(outDir, { recursive: true });

    const staticFiles: Array<[string, string]> = [
      ['wasm/jassub-worker-modern.wasm', 'jassub-worker-modern.wasm'],
      ['wasm/jassub-worker-modern.js', 'jassub-worker-modern.js'],
      ['wasm/jassub-worker.wasm', 'jassub-worker.wasm'],
      ['wasm/jassub-worker.js', 'jassub-worker.js'],
      ['default.woff2', 'default.woff2'],
    ];
    for (const [srcRel, destName] of staticFiles) {
      const srcPath = path.join(jassubDistDir, srcRel);
      const destPath = path.join(outDir, destName);
      if (fs.existsSync(srcPath)) {
        fs.copyFileSync(srcPath, destPath);
      }
    }

    // Bundle JASSUB's worker + its internal dependencies (abslink, lfa-ponyfill, renderers)
    // into a single self-contained ES module so it runs reliably from Blob URLs in dev and packaged Electron.
    await esbuild({
      entryPoints: [path.join(jassubDistDir, 'worker/worker.js')],
      outfile: path.join(outDir, 'worker.js'),
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      minify: true,
    });
  }

  return {
    name: 'mediaduck-jassub-assets',
    async buildStart() {
      await emitJassubAssets();
    },
    async closeBundle() {
      await emitJassubAssets();
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    jassubAssetsPlugin(),
    electron([
      {
        entry: 'electron/main.ts',
        vite: {
          build: {
            outDir: 'dist-electron',
            sourcemap: false,
            rollupOptions: {
              external: [
                'electron',
                'electron-updater',
                '@ghostery/adblocker-electron',
                'cross-fetch',
              ],
            },
          },
        },
      },
      {
        onstart(args) {
          args.reload();
        },
        vite: {
          build: {
            outDir: 'dist-electron',
            sourcemap: false,
            rollupOptions: {
              input: 'electron/preload.ts',
              external: ['electron'],
              output: {
                format: 'cjs',
                inlineDynamicImports: true,
                entryFileNames: 'preload.cjs',
              },
            },
          },
        },
      },
    ]),
    renderer(),
  ],
  worker: {
    format: 'es',
  },
  build: {
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (
            id.includes('/node_modules/react/') ||
            id.includes('/node_modules/react-dom/') ||
            id.includes('/node_modules/scheduler/')
          ) {
            return 'vendor-react';
          }
          if (id.includes('/node_modules/framer-motion/') || id.includes('/node_modules/motion-')) {
            return 'vendor-motion';
          }
          if (id.includes('/node_modules/lucide-react/')) {
            return 'vendor-icons';
          }
          return undefined;
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
