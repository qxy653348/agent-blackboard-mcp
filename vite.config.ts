import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function renameIndexToApp(): Plugin {
  return {
    name: 'rename-index-to-app',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const htmlAsset = bundle['index.html'];
      if (htmlAsset) {
        htmlAsset.fileName = 'app.html';
      }
    },
  };
}

export default defineConfig({
  root: path.resolve(__dirname, 'src/ui'),
  plugins: [react(), viteSingleFile(), renameIndexToApp()],
  build: {
    outDir: path.resolve(__dirname, 'dist/ui'),
    emptyOutDir: true,
    target: 'es2022',
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    minify: true,
  },
});
