/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Forces a backend: `local` runs the simulation in the browser, `server` never falls back to it. */
  readonly VITE_BACKEND?: 'local' | 'server';
  /** WebSocket URL of the game server; defaults to `/ws` on the page's host. */
  readonly VITE_WS_URL?: string;
  /** `1` exposes `window.__perf` for the performance budget (`apps/web/perf`). */
  readonly VITE_PERF_HOOKS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** The game's version from the root package.json, put in by vite.config.ts. */
declare const __APP_VERSION__: string;
