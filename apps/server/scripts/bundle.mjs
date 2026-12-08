/**
 * Bundles the server into one ES module, `dist/index.mjs`, that plain Node (or the Node
 * inside Electron) runs without the workspace and without tsx: the Windows installer ships
 * it. Node's built-ins stay imports; everything else, the workspace packages and the Claude
 * Agent SDK included, goes into the file. The SDK's native Claude Code binary cannot be
 * bundled: the SDK looks it up from the bundle's folder, in
 * `node_modules/@anthropic-ai/claude-agent-sdk-<platform>-<arch>/`, which the desktop
 * packaging (apps/desktop/scripts/stage.mjs) puts next to it.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outfile = resolve(root, 'dist/index.mjs');

await build({
  entryPoints: [resolve(root, 'src/index.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // ws loads these optional native speed-ups inside try/catch and works without them.
  external: ['bufferutil', 'utf-8-validate'],
  // Bundled CommonJS dependencies call require() for Node's built-ins, which an ES module lacks.
  banner: {
    js: "import { createRequire as __bundleRequire } from 'node:module'; const require = __bundleRequire(import.meta.url);",
  },
  legalComments: 'eof',
  logLevel: 'warning',
});
console.log(`Bundled the server into ${outfile}`);
