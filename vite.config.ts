import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const apiPort = process.env.PORT ?? '4000';

/**
 * Files of web/public keep their names, and a cache in front of the server (Cloudflare) may keep handing out an old
 * one. The page asks for them with a version from what is in them, so a change is a new address.
 */
const versioned = (files: string[]): Plugin => ({
  name: 'versioned-public-files',
  transformIndexHtml: (html) =>
    files.reduce((page, file) => {
      const version = createHash('sha256').update(readFileSync(`web/public/${file}`)).digest('hex').slice(0, 10);
      return page.replaceAll(`"/${file}"`, `"/${file}?v=${version}"`);
    }, html),
});

/** The math of the editor draws with KaTeX, which is large: it gets one that loads KaTeX with the first formula. */
const katexLater = (): Plugin => ({
  name: 'katex-later',
  enforce: 'pre',
  resolveId: (source, importer) =>
    source === 'katex' && importer?.includes('@tiptap/extension-mathematics') ? fileURLToPath(new URL('web/src/katexLater.ts', import.meta.url)) : null,
});

export default defineConfig({
  root: 'web',
  plugins: [katexLater(), react(), versioned(['theme.js', 'favicon.png'])],
  build: { outDir: '../dist', emptyOutDir: true },
  server: { port: 5173, proxy: { '/api': `http://127.0.0.1:${apiPort}` } },
});
