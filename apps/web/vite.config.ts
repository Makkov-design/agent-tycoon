import { defineConfig } from 'vitest/config';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

/**
 * Ships the third-party notices (Tabler Icons' MIT notice) with the built office: the bundle
 * drops the libraries' license comments, and `dist/` is what the desktop installer carries.
 */
function thirdPartyNotices(): Plugin {
  return {
    name: 'third-party-notices',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'THIRD_PARTY_NOTICES.md',
        source: readFileSync(new URL('../../THIRD_PARTY_NOTICES.md', import.meta.url), 'utf8'),
      });
    },
  };
}

/** The game's version, shown in the interface and compared for «What's new» (state/whatsNew.ts). */
const appVersion = (
  JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }
).version;

export default defineConfig({
  plugins: [react(), thirdPartyNotices()],
  define: { __APP_VERSION__: JSON.stringify(appVersion) },
  server: {
    port: 5173,
    // The game's server prints this page's address with its password (`--office-url`): when
    // another program holds the port, stop rather than move the office to another one.
    strictPort: true,
    proxy: {
      // The browser's Host goes through, so the server sees these pages as its own origin.
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false },
      '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
      // A task's result opens in a tab of its own (decision 31).
      '/result': { target: 'http://127.0.0.1:8787', changeOrigin: false },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.{ts,tsx}'],
    setupFiles: ['test/setup.ts'],
  },
});
