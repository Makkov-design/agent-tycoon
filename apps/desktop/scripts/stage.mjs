/**
 * Gathers what the packaged app runs outside its asar archive into `stage/`, which
 * electron-builder copies into the app's `resources` folder (see electron-builder.yml):
 *
 *   stage/server/index.mjs     the bundled server (`pnpm build` makes it in apps/server/dist)
 *   stage/server/node_modules/@anthropic-ai/claude-agent-sdk-<platform>-<arch>/
 *                              the Claude Code binary the Agent SDK starts for every agent run
 *   stage/web/                 the built office (apps/web/dist)
 *
 * They stay real files because the server runs in a child process (Electron's binary as
 * Node) and the SDK spawns the Claude Code binary, neither of which can read from inside asar.
 * Run `pnpm build` at the repository root first.
 */
import { cpSync, existsSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = resolve(desktop, '..', '..');
const stage = join(desktop, 'stage');
const serverBundle = join(workspace, 'apps/server/dist/index.mjs');
const webDist = join(workspace, 'apps/web/dist');

function fail(message) {
  console.error(`stage: ${message}`);
  process.exit(1);
}

if (!existsSync(serverBundle)) fail(`${serverBundle} is missing; run \`pnpm build\` first`);
if (!existsSync(join(webDist, 'index.html'))) fail(`${webDist} is missing; run \`pnpm build\` first`);

// The SDK finds its binary as an optional dependency of its own package; pnpm installs only
// the one for the platform it runs on, so the installer is built on the platform it targets.
const platformPackage = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`;
const fromCore = createRequire(join(workspace, 'packages/core/package.json'));
const sdkEntry = realpathSync(fromCore.resolve('@anthropic-ai/claude-agent-sdk'));
let binaryPackage;
try {
  binaryPackage = dirname(realpathSync(createRequire(sdkEntry).resolve(`${platformPackage}/package.json`)));
} catch {
  fail(
    `${platformPackage} is not installed; build on ${process.platform}-${process.arch} after \`pnpm install\``,
  );
}

rmSync(stage, { recursive: true, force: true });
mkdirSync(join(stage, 'server'), { recursive: true });
cpSync(serverBundle, join(stage, 'server', 'index.mjs'));
cpSync(binaryPackage, join(stage, 'server', 'node_modules', ...platformPackage.split('/')), {
  recursive: true,
  dereference: true,
});
cpSync(webDist, join(stage, 'web'), { recursive: true });
console.log(`Staged the server, ${platformPackage} and the office in ${stage}`);
