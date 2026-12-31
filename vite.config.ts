import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          // Copy local PDF.js worker + CJK cmaps + standard_fonts for reliable same-origin rendering
          const pdfjsSrc = path.resolve(__dirname, 'node_modules/pdfjs-dist');
          const pdfjsDst = path.resolve(distDir, 'pdfjs');
          if (fs.existsSync(distDir) && fs.existsSync(pdfjsSrc)) {
            fs.mkdirSync(pdfjsDst, {recursive: true});
            const workerFile = path.join(pdfjsSrc, 'build/pdf.worker.min.mjs');
            if (fs.existsSync(workerFile)) {
              fs.copyFileSync(workerFile, path.join(pdfjsDst, 'pdf.worker.min.mjs'));
            }
            for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
              const from = path.join(pdfjsSrc, dir);
              if (fs.existsSync(from)) {
                fs.cpSync(from, path.join(pdfjsDst, dir), {recursive: true, force: true});
              }
            }
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
