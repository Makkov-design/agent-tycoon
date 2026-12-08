import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  FakeAgentRunner,
  FakeAssistant,
  SdkAgentRunner,
  SdkAssistant,
  isGitRepo,
  repoName,
  toolVersion,
} from '@agent-tycoon/core';
import { buildApp } from './app';
import { readConfig } from './config';
import { shellFolderPicker } from './desktop';
import { GameHub } from './hub';
import { ReadinessService } from './readiness';
import { FileSecrets } from './secrets';
import { SqliteWorldStore } from './store';
import { DEFAULT_AGENT_SETTINGS } from '@agent-tycoon/shared';
import type { AgentSettings } from '@agent-tycoon/shared';
import type { HubOptions } from './hub';

const config = readConfig();
const store = new SqliteWorldStore(resolve(config.dataDir, 'agent-tycoon.sqlite'));
// The API key pasted in the settings, kept apart from the world; the environment's wins.
const secrets = new FileSecrets(config.dataDir);
/** The key for each run, so a key pasted in the settings reaches the next run. */
const keyEnv = (): Record<string, string> => {
  const key = secrets.apiKey();
  return key ? { ANTHROPIC_API_KEY: key } : {};
};

// The repository and agent settings saved from the settings dialog, unless the environment says otherwise.
const savedWorld = store.loadWorld();
const saved = savedWorld?.settings;
const repoPath = config.mode === 'sim' ? null : (config.repoPath ?? saved?.repoPath ?? null);
// Git installed while it was not on the PATH this server got is looked for where its installer
// puts it (milestone 23), before the saved repository is judged by it.
if (!(await toolVersion('git')))
  console.error('Git was not found: real agents need it (https://git-scm.com).');
const repoOk = repoPath ? await isGitRepo(repoPath) : false;
if (repoPath && !repoOk) console.error(`Not a git repository: ${repoPath}`);
if (config.mode === 'real' && !repoOk) {
  console.error(
    'Real mode needs AGENT_TYCOON_REPO pointing at a git repository; falling back to the simulation.',
  );
}
const mode = repoOk ? 'real' : 'sim';
const runner = config.runnerFromEnv ? config.runner : (saved?.runner ?? config.runner);
const agents: AgentSettings = {
  ...DEFAULT_AGENT_SETTINGS,
  ...saved?.agents,
  ...config.agentOverrides,
};

const options: HubOptions = {
  store,
  secrets,
  saved: savedWorld,
  settings: {
    mode,
    repoPath: mode === 'real' ? repoPath : null,
    repoName: mode === 'real' && repoPath ? repoName(repoPath) : null,
    runner,
    agents,
  },
  agentFactory: (settings) => {
    const a = settings.agents;
    if (settings.runner !== 'fake') {
      if (a.auth === 'apiKey' && !secrets.apiKey())
        console.error(
          'No API key: real agents will fail to start. Paste one in the settings or set ANTHROPIC_API_KEY, sign in with your Claude subscription instead, or use the fake runner.',
        );
      if (a.auth === 'subscription')
        console.info(
          'Agents use your Claude subscription (the Claude Code login on this machine). If they are not signed in, run `claude` once and log in.' +
            (secrets.apiKey() ? ' The API key is kept but not passed to agents.' : ''),
        );
    }
    return {
      repoPath: settings.repoPath!,
      dataDir: config.dataDir,
      runner:
        settings.runner === 'fake'
          ? new FakeAgentRunner({ stepMs: 1500 })
          : new SdkAgentRunner({
              auth: a.auth,
              model: a.model,
              effort: a.effort,
              maxBudgetUsd: a.maxBudgetUsd,
              tools: a.tools,
              envProvider: keyEnv,
              privateFiles: [secrets.file],
              debug: config.debug,
            }),
      maxParallel: a.maxParallel,
      push: a.push,
      openPr: a.openPr,
      onError: (error) => console.error('[agents]', error),
    };
  },
  // The founder's brain: a light Claude session on the agents' sign-in, in a folder of its own.
  founderFactory: (settings) => {
    if (settings.runner === 'fake') return new FakeAssistant();
    const cwd = resolve(config.dataDir, 'founder');
    mkdirSync(cwd, { recursive: true });
    return new SdkAssistant({ auth: settings.agents.auth, cwd, envProvider: keyEnv, debug: config.debug });
  },
};

// A stray rejection is a bug to log, not a reason to kill the agents mid-commit.
process.on('unhandledRejection', (reason) => console.error('[unhandled rejection]', reason));

const hub = new GameHub({ ...options, onError: (error) => console.error('[hub]', error) });
// The «Readiness» screen (milestone 23); the folder picker comes from the desktop shell, if one started us.
const pickFolder = shellFolderPicker();
const readiness = new ReadinessService({
  hub,
  dataDir: config.dataDir,
  apiKey: () => secrets.apiKey(),
  lostRepo: repoPath && !repoOk ? repoPath : null,
  ...(pickFolder ? { pickFolder } : {}),
});
// Every client needs the token (milestone 20), so no other program on this computer, an agent's
// command included, can drive the agents: the desktop app gives a fresh one on every start, a
// server started by hand keeps its own in the data folder.
const token = config.token ?? secrets.serverToken();
let app: Awaited<ReturnType<typeof buildApp>>;
try {
  app = await buildApp(hub, {
    logger: true,
    webDir: config.webDir,
    host: config.host,
    token,
    allowedOrigins: config.allowedOrigins,
    readiness,
  });
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

await app.listen({ port: config.port, host: config.host });
hub.start();
if (config.webDir) app.log.info(`Serving the web app from ${config.webDir}`);
// The desktop app hands the token to its own window; started by hand, the person is told the
// address that signs their browser in (the request log itself never shows a token).
if (!config.token) {
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  // Listening everywhere (0.0.0.0, ::) includes this computer's own address.
  const host = /^(0\.0\.0\.0|::|\[::\])$/.test(config.host) ? '127.0.0.1' : config.host;
  const named = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  // Under `pnpm dev` the office is the Vite dev server's page (`--office-url`, package.json).
  const given = process.argv.find((arg) => arg.startsWith('--office-url='))?.slice('--office-url='.length);
  const office = given?.replace(/\/+$/, '') || `http://${named}:${port}`;
  console.info(`Open the office: ${office}/?token=${token}`);
} else {
  app.log.info('Open the office once with ?token=<AGENT_TYCOON_TOKEN> to sign this browser in.');
}
app.log.info(
  mode === 'real'
    ? `Agent Tycoon: real mode on ${repoPath} (${runner} runner, ${agents.model})`
    : 'Agent Tycoon: simulation mode (pick a repository in the settings or set AGENT_TYCOON_REPO)',
);

const SHUTDOWN_TIMEOUT_MS = 10_000;
let shuttingDown = false;

/** Stops the agents (waiting for their commits), saves, and exits; runs once whatever asks first. */
async function shutdown(reason: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info(`Shutting down (${reason})`);
  let code = 0;
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('agents did not stop in time')), SHUTDOWN_TIMEOUT_MS);
    });
    readiness.close();
    await Promise.race([hub.shutdown(), timeout]);
    await app.close();
  } catch (err) {
    console.error('[shutdown]', err);
    code = 1;
  } finally {
    clearTimeout(timer);
    try {
      store.close();
    } catch {
      /* already closed */
    }
    process.exit(code);
  }
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void shutdown(signal));
// Spawned by the desktop shell with an IPC channel: when the shell goes away, so do we.
if (process.send) process.on('disconnect', () => void shutdown('parent disconnected'));
