/**
 * Proves the bundled server runs on its own: starts it on a free port with a throwaway data
 * folder, waits for `/api/health`, then asks it to stop the way the desktop shell does
 * (closing the IPC channel) and expects a clean exit.
 *
 *   node scripts/smoke-bundle.mjs [--entry <index.mjs>] [--runtime <node or Electron binary>]
 *                                 [--web <dir>] [--claude]
 *
 * `--runtime` runs the bundle on another binary (an Electron app runs as Node through
 * ELECTRON_RUN_AS_NODE). `--web` also checks that the office's page is served from that
 * folder. `--claude` also checks that the Claude Code binary the Agent SDK needs is where the
 * SDK looks for it from the bundle, and that it starts.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({
  options: {
    entry: { type: 'string', default: join(root, 'dist', 'index.mjs') },
    runtime: { type: 'string', default: process.execPath },
    web: { type: 'string' },
    claude: { type: 'boolean', default: false },
  },
});
const entry = resolve(values.entry);
const START_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 15_000;

function fail(message) {
  console.error(`bundle smoke failed: ${message}`);
  process.exit(1);
}

/** The SDK's own lookup: `@anthropic-ai/claude-agent-sdk-<platform>-<arch>/claude[.exe]` from the bundle. */
function checkClaude() {
  const name = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude${process.platform === 'win32' ? '.exe' : ''}`;
  let binary;
  try {
    binary = createRequire(entry).resolve(name);
  } catch {
    fail(`${name} is not next to ${entry}; the agents could not start`);
  }
  const run = spawnSync(binary, ['--version'], { encoding: 'utf8', timeout: 60_000 });
  if (run.status !== 0) fail(`${binary} --version exited with ${run.status ?? run.error}: ${run.stderr}`);
  console.log(`Claude Code binary ok: ${binary} (${run.stdout.trim()})`);
}

function freePort() {
  return new Promise((done, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });
}

/** The server's password for this run, as the desktop shell gives it (milestone 20). */
const token = randomBytes(24).toString('base64url');

async function get(url, signed = true) {
  try {
    const headers = signed ? { authorization: `Bearer ${token}` } : {};
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(2000) });
    return { ok: res.ok, text: await res.text() };
  } catch {
    return null;
  }
}

if (values.claude) checkClaude();

const port = await freePort();
const dataDir = mkdtempSync(join(tmpdir(), 'agent-tycoon-smoke-'));
const child = spawn(resolve(values.runtime), [entry], {
  cwd: dirname(entry),
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    PORT: String(port),
    HOST: '127.0.0.1',
    DATA_DIR: dataDir,
    WEB_DIR: values.web ? resolve(values.web) : '',
    AGENT_TYCOON_MODE: 'sim',
    AGENT_TYCOON_RUNNER: 'fake',
    AGENT_TYCOON_TOKEN: token,
  },
  stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
});
const exited = new Promise((done) => {
  child.once('exit', (code, signal) => done({ code, signal }));
  child.once('error', (error) => done({ code: null, signal: error.message }));
});
let exit = null;
void exited.then((result) => (exit = result));

/** What went wrong while the server ran, if anything; it is stopped either way. */
async function check() {
  const origin = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + START_TIMEOUT_MS;
  let health = null;
  while (!exit && !health && Date.now() < deadline) {
    const res = await get(`${origin}/api/health`);
    if (res?.ok) health = res.text;
    else await new Promise((r) => setTimeout(r, 250));
  }
  if (!health) return exit ? `the server exited (${exit.code ?? exit.signal})` : 'no answer from /api/health';
  console.log(`/api/health: ${health}`);
  // Without the password nothing is answered.
  const stranger = await get(`${origin}/api/health`, false);
  if (stranger?.ok) return 'the server answered a request without its password';
  if (values.web) {
    const page = await get(`${origin}/`);
    if (!page?.ok || !page.text.includes('<div id="root">'))
      return `the office's page is not served from ${values.web}`;
    console.log('The office page is served.');
  }
  return null;
}

const problem = await check();
if (!exit) {
  // The desktop shell's graceful stop, which also works on Windows.
  const timer = setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT_MS);
  if (child.connected) child.disconnect();
  exit = await exited;
  clearTimeout(timer);
}
rmSync(dataDir, { recursive: true, force: true });
if (problem) fail(problem);
if (exit.code !== 0) fail(`the server did not stop cleanly (${exit.code ?? exit.signal})`);
console.log('bundle smoke ok');
