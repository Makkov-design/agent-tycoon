/**
 * The desktop shell: starts the game server as a child process (using the
 * Node that ships inside Electron) and opens the office in a window. The Agents
 * menu reads and changes the server's own settings, the same ones the in-app
 * settings dialog shows. The installed app updates itself from the Help menu and on start
 * (updates.ts).
 */
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, Menu, app, dialog, session, shell } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';
import { langOf, translate } from './strings.js';
import type { Lang, StringKey } from './strings.js';
import { checkForUpdates, initUpdates } from './updates.js';

/** What the Agents menu shows: a copy of the server's settings, refreshed whenever it may have changed. */
interface MenuState {
  runner: 'sdk' | 'fake';
  auth: 'subscription' | 'apiKey';
  push: boolean;
  openPr: boolean;
}

/** The part of the server's settings the menu needs (see WorldSettings in @agent-tycoon/shared). */
interface ServerSettings {
  runner: 'sdk' | 'fake' | null;
  agents: { auth?: 'subscription' | 'apiKey'; push: boolean; openPr: boolean };
}

let menuState: MenuState = { runner: 'sdk', auth: 'subscription', push: false, openPr: false };
const here = dirname(fileURLToPath(import.meta.url));
const workspace = resolve(here, '..', '..', '..');
/**
 * Where the server and the office come from. Installed, both sit in the app's resources
 * folder outside asar (apps/desktop/scripts/stage.mjs): the bundled server and the built web
 * app. From a clone of the repository, the server's TypeScript sources run through tsx.
 */
const serverEntry = app.isPackaged
  ? join(process.resourcesPath, 'server', 'index.mjs')
  : resolve(workspace, 'apps/server/src/index.ts');
const serverArgs = app.isPackaged ? [serverEntry] : ['--import', 'tsx', serverEntry];
const serverCwd = app.isPackaged ? dirname(serverEntry) : resolve(workspace, 'apps/server');
const webDir = app.isPackaged ? join(process.resourcesPath, 'web') : resolve(workspace, 'apps/web/dist');
const smoke = process.argv.includes('--smoke');
/** How long a stopping server gets to save the world before it is killed hard. */
const STOP_TIMEOUT_MS = 10_000;

/**
 * The office's language (its `<html lang>`), read when the page loads, on focus and while the
 * window is in front; the system's language before the office is there (startup errors).
 */
let lang: Lang = 'ru';
/** How often the focused office is asked for its language, so the menu follows a switch made in it. */
const LANG_POLL_MS = 1500;
const t = (key: StringKey, params?: Record<string, string | number>) => translate(lang, key, params);

let server: ChildProcess | null = null;
let win: BrowserWindow | null = null;
let port = 8787;
/**
 * The game server's password for this run of the app (milestone 20): every request must carry
 * it, so no other program on this computer, an agent's command included, can drive the office.
 * Only the server (in its environment) and this window (in its page's own storage) get it.
 */
const serverToken = randomBytes(24).toString('base64url');
/** The restart in flight, if any; further requests are folded into it. */
let restarting: Promise<void> | null = null;
let restartQueued = false;
/** Set once the app starts quitting; no server is (re)started after that. */
let shutdownPromise: Promise<void> | null = null;
let shutdownDone = false;

function appOrigin(): string {
  return `http://127.0.0.1:${port}`;
}

/** A request to the game server, signed with this run's token. */
function api(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${serverToken}`);
  return fetch(`${appOrigin()}${path}`, { ...init, headers });
}

function sameOrigin(url: string, origin: string): boolean {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

/** Opens a link in the user's browser, but only for web URLs. */
function openExternalSafe(url: string): void {
  try {
    const { protocol } = new URL(url);
    if (protocol === 'http:' || protocol === 'https:') void shell.openExternal(url);
  } catch {
    /* not a URL */
  }
}

function toMenuState(settings: ServerSettings): MenuState {
  return {
    runner: settings.runner ?? 'sdk',
    auth: settings.agents.auth ?? 'subscription',
    push: settings.agents.push,
    openPr: settings.agents.openPr,
  };
}

/** The server's current settings; the settings dialog may have changed them since the menu was built. */
async function fetchSettings(): Promise<MenuState | null> {
  try {
    const res = await api('/api/settings', { signal: AbortSignal.timeout(2000) });
    return res.ok ? toMenuState((await res.json()) as ServerSettings) : null;
  } catch {
    return null;
  }
}

/** Rebuilds the menu from the server's settings (kept as they are if the server does not answer). */
async function refreshMenu(): Promise<void> {
  menuState = (await fetchSettings()) ?? menuState;
  lang = await officeLang();
  buildMenu();
}

/** The language the office shows (it sets `<html lang>`); the current one while the page is not there. */
async function officeLang(): Promise<Lang> {
  if (!win || win.isDestroyed() || win.webContents.isLoading()) return lang;
  try {
    return langOf((await win.webContents.executeJavaScript('document.documentElement.lang')) as string);
  } catch {
    return lang;
  }
}

/** Rebuilds the menu when the office's language changed since it was built. */
async function followOfficeLang(): Promise<void> {
  const next = await officeLang();
  if (next === lang) return;
  lang = next;
  buildMenu();
}

/** Finds a free TCP port so a second copy of the app does not collide with the first. */
function freePort(preferred: number): Promise<number> {
  return new Promise((done) => {
    const probe = createServer();
    probe.once('error', () => done(freePort(0)));
    probe.listen(preferred, '127.0.0.1', () => {
      const address = probe.address();
      const found = typeof address === 'object' && address ? address.port : preferred;
      probe.close(() => done(found));
    });
  });
}

function startServer(): ChildProcess {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    PORT: String(port),
    HOST: '127.0.0.1',
    DATA_DIR: join(app.getPath('userData'), 'data'),
    WEB_DIR: webDir,
    AGENT_TYCOON_TOKEN: serverToken,
    // The repository and agent options live in the server's own saved settings: the menu
    // changes them through /api/settings, the same way the in-app settings dialog does.
  };
  // Electron's own binary doubles as Node; from a clone tsx loads the server's TypeScript sources.
  // The IPC channel lets the server notice when the shell goes away and shut down cleanly,
  // which is the only graceful stop on Windows, where kill() terminates outright.
  const child = spawn(process.execPath, serverArgs, {
    env,
    cwd: serverCwd,
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  child.on('error', (error) => console.error('Could not start the game server:', error));
  child.on('message', (message) => void answerServer(child, message));
  child.on('exit', (code) => {
    if (server === child) server = null;
    if (code && code !== 0 && win && !win.isDestroyed()) {
      void dialog.showMessageBox(win, {
        type: 'error',
        message: t('serverStopped', { code }),
      });
    }
  });
  return child;
}

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

/**
 * Asks the child to shut down gracefully (SIGTERM on POSIX, closing the IPC
 * channel on Windows) and waits for it to let go of the port and the database;
 * a stuck process is killed hard.
 */
function stopServer(child: ChildProcess): Promise<void> {
  return new Promise((done) => {
    if (hasExited(child)) return done();
    const timer = setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT_MS);
    child.once('exit', () => {
      clearTimeout(timer);
      done();
    });
    if (process.platform === 'win32') {
      if (child.connected) child.disconnect();
      else child.kill();
    } else {
      child.kill('SIGTERM');
    }
  });
}

async function restartOnce(): Promise<void> {
  const old = server;
  if (old) {
    old.removeAllListeners('exit');
    server = null;
    await stopServer(old);
  }
  if (shutdownPromise) return;
  const child = startServer();
  server = child;
  const ok = await waitForServer(child);
  if (ok) {
    win?.reload();
  } else if (!hasExited(child) && win && !win.isDestroyed()) {
    // A crash is reported by the exit handler; a hang is reported here.
    await dialog.showMessageBox(win, {
      type: 'error',
      message: t('serverSlow'),
    });
  }
}

/** Restarts the server; requests made while one is in flight run once, after it. */
function restartServer(): Promise<void> {
  if (restarting) {
    restartQueued = true;
    return restarting;
  }
  restarting = (async () => {
    try {
      do {
        restartQueued = false;
        await restartOnce();
      } while (restartQueued && !shutdownPromise);
    } finally {
      restarting = null;
    }
  })();
  return restarting;
}

/** Waits until the server answers its health check; false if it exits or never comes up. */
async function waitForServer(child: ChildProcess): Promise<boolean> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && !hasExited(child)) {
    try {
      const res = await api('/api/health', { signal: AbortSignal.timeout(2000) });
      if (res.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

/** Stops the server once, after any restart in flight; safe to call repeatedly. */
function shutdown(): Promise<void> {
  shutdownPromise ??= (async () => {
    await restarting?.catch(() => undefined);
    const child = server;
    server = null;
    if (child) {
      child.removeAllListeners('exit');
      await stopServer(child);
    }
    shutdownDone = true;
  })();
  return shutdownPromise;
}

/**
 * Stops the server for the update installer, after any restart in flight. Unlike shutdown(),
 * the server can still be started again (restartServer) if the installer does not start.
 */
async function stopServerForUpdate(): Promise<void> {
  await restarting?.catch(() => undefined);
  const child = server;
  server = null;
  if (child) {
    child.removeAllListeners('exit');
    await stopServer(child);
  }
}

/** The event the office opens its «Readiness» screen on, picking a folder (CHOOSE_PROJECT_EVENT in apps/web/src/state/readiness.ts). */
const CHOOSE_PROJECT_EVENT = 'agent-tycoon:choose-project';

/**
 * Agents → Choose project folder: the office's «Readiness» screen opens and shows the folder
 * picker, so a folder without Git is made a project there, with the owner's yes (milestone 23).
 */
async function chooseRepository(): Promise<void> {
  await dispatchToOffice(CHOOSE_PROJECT_EVENT);
}

/**
 * The server asks the shell for what only a desktop app has (apps/server/src/desktop.ts): the
 * system's folder picker, shown over the office's window. The answer goes back on the same channel.
 */
async function answerServer(child: ChildProcess, message: unknown): Promise<void> {
  const request = message as { type?: unknown; id?: unknown } | null;
  if (request?.type !== 'pick-folder' || typeof request.id !== 'number') return;
  let path: string | null = null;
  try {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
      const result = await dialog.showOpenDialog(win, {
        title: t('chooseRepositoryTitle'),
        properties: ['openDirectory', 'createDirectory'],
      });
      path = result.canceled ? null : (result.filePaths[0] ?? null);
    }
  } finally {
    if (child.connected) child.send({ type: 'picked-folder', id: request.id, path });
  }
}

/**
 * Applies a menu choice on the running server (no restart: agents keep their work, and
 * leaving a repository cleans up its worktrees); the menu then shows what the server kept.
 */
async function configure(patch: {
  repoPath?: string | null;
  runner?: 'sdk' | 'fake';
  auth?: 'subscription' | 'apiKey';
  push?: boolean;
  openPr?: boolean;
}): Promise<void> {
  const res = await api('/api/settings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  }).catch(() => null);
  if (!res?.ok) {
    if (win) {
      const detail = res ? await res.text().catch(() => '') : t('serverNotRunning');
      await dialog.showMessageBox(win, {
        type: 'warning',
        message: t('settingFailed', { detail }),
      });
    }
    // Electron already flipped the clicked checkbox or radio item: put back what the server has.
    await refreshMenu();
    return;
  }
  menuState = toMenuState((await res.json()) as ServerSettings);
  buildMenu();
}

async function useSimulation(): Promise<void> {
  await configure({ repoPath: null });
}

/** Flips what the server has now, not what the menu last showed. */
function toggle(key: 'push' | 'openPr'): () => Promise<void> {
  return async () => {
    const current = (await fetchSettings()) ?? menuState;
    await configure({ [key]: !current[key] });
  };
}

function buildMenu(): void {
  const settings = menuState;
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    {
      label: t('agents'),
      submenu: [
        { label: t('chooseRepository'), accelerator: 'CmdOrCtrl+O', click: () => void chooseRepository() },
        { label: t('simulation'), click: () => void useSimulation() },
        { type: 'separator' },
        {
          label: t('runnerSdk'),
          type: 'radio',
          checked: settings.runner === 'sdk',
          click: () => void configure({ runner: 'sdk' }),
        },
        {
          label: t('runnerFake'),
          type: 'radio',
          checked: settings.runner === 'fake',
          click: () => void configure({ runner: 'fake' }),
        },
        { type: 'separator' },
        {
          label: t('authSubscription'),
          type: 'radio',
          checked: settings.auth === 'subscription',
          click: () => void configure({ auth: 'subscription' }),
        },
        {
          label: t('authApiKey'),
          type: 'radio',
          checked: settings.auth === 'apiKey',
          click: () => void configure({ auth: 'apiKey' }),
        },
        { type: 'separator' },
        {
          label: t('push'),
          type: 'checkbox',
          checked: settings.push,
          click: () => void toggle('push')(),
        },
        {
          label: t('openPr'),
          type: 'checkbox',
          checked: settings.openPr,
          click: () => void toggle('openPr')(),
        },
        { type: 'separator' },
        { label: t('restart'), accelerator: 'CmdOrCtrl+Alt+R', click: () => void restartServer() },
        { label: t('dataFolder'), click: () => void shell.openPath(app.getPath('userData')) },
      ],
    },
    // The standard menus spelled out: Electron's own labels are English only.
    {
      label: t('edit'),
      submenu: [
        { role: 'undo', label: t('undo') },
        { role: 'redo', label: t('redo') },
        { type: 'separator' },
        { role: 'cut', label: t('cut') },
        { role: 'copy', label: t('copy') },
        { role: 'paste', label: t('paste') },
        { role: 'selectAll', label: t('selectAll') },
      ],
    },
    {
      label: t('view'),
      submenu: [
        { role: 'reload', label: t('reload') },
        { role: 'forceReload', label: t('forceReload') },
        { role: 'toggleDevTools', label: t('devTools') },
        { type: 'separator' },
        { role: 'resetZoom', label: t('resetZoom') },
        { role: 'zoomIn', label: t('zoomIn') },
        { role: 'zoomOut', label: t('zoomOut') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: t('fullScreen') },
      ],
    },
    {
      label: t('window'),
      role: 'window',
      submenu: [
        { role: 'minimize', label: t('minimize') },
        { role: 'close', label: t('close') },
      ],
    },
    {
      label: t('help'),
      role: 'help',
      submenu: [
        { label: t('checkUpdates'), click: () => void checkForUpdates(true) },
        { label: t('versionHistory'), click: () => void showVersionHistory() },
        { type: 'separator' },
        { label: t('version', { version: app.getVersion() }), enabled: false },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** The event the office opens its version history on (OPEN_HISTORY_EVENT in apps/web/src/state/whatsNew.ts). */
const OPEN_HISTORY_EVENT = 'agent-tycoon:version-history';

/** Help → Version history: the office shows the history of versions in its own window. */
async function showVersionHistory(): Promise<void> {
  await dispatchToOffice(OPEN_HISTORY_EVENT);
}

/** Brings the office's window to the front and fires `event` in its page (the office listens for it). */
async function dispatchToOffice(event: string): Promise<void> {
  if (!win || win.isDestroyed() || win.webContents.isLoading()) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  try {
    await win.webContents.executeJavaScript(`window.dispatchEvent(new Event(${JSON.stringify(event)}))`);
  } catch {
    /* the page is reloading; the menu can be used again */
  }
}

async function createWindow(): Promise<void> {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    title: 'Agent Tycoon',
    backgroundColor: '#15141c',
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  win.once('ready-to-show', () => win?.show());
  // The settings dialog lives in the window: coming back to it is when the menu may be stale,
  // and the office's language may have changed.
  win.on('focus', () => void refreshMenu());
  // The language can also be switched inside the window without it losing focus.
  const langPoll = setInterval(() => {
    if (win && !win.isDestroyed() && win.isFocused()) void followOfficeLang();
  }, LANG_POLL_MS);
  win.on('closed', () => clearInterval(langPoll));
  win.webContents.on('did-finish-load', () => void refreshMenu());
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: 'deny' };
  });
  // The window only ever shows the local office; other links go to the browser.
  win.webContents.on('will-navigate', (event, url) => {
    let origin = '';
    try {
      origin = new URL(url).origin;
    } catch {
      /* not a URL */
    }
    if (origin === appOrigin()) return;
    event.preventDefault();
    openExternalSafe(url);
  });
  // The page keeps the token for its own origin and takes it out of the address (signInFromAddress
  // in apps/web/src/state/backend.ts).
  await win.loadURL(`${appOrigin()}/?token=${encodeURIComponent(serverToken)}`);
  if (smoke) await smokeTest(win);
}

/** `electron . --smoke`: proves the shell, the server and the web app fit together, then quits. */
async function smokeTest(window: BrowserWindow): Promise<void> {
  const deadline = Date.now() + 15_000;
  let company = '';
  while (!company && Date.now() < deadline) {
    company = (await window.webContents.executeJavaScript(
      'document.querySelector(\'[data-testid="company-name"]\')?.textContent ?? ""',
    )) as string;
    if (!company) await new Promise((r) => setTimeout(r, 250));
  }
  // The office alone could be the browser's own demo: the window must be signed in to the server.
  const status = company
    ? ((await window.webContents.executeJavaScript(
        "fetch('/api/health', { headers: { authorization: 'Bearer ' + localStorage.getItem('agent-tycoon.token') } }).then((r) => r.status, () => 0)",
      )) as number)
    : 0;
  const ok = Boolean(company) && status === 200;
  console.log(
    ok
      ? `smoke ok: office of "${company}" on port ${port}, signed in to the server`
      : company
        ? `smoke failed: the window is not signed in to the server (HTTP ${status})`
        : 'smoke failed: the office did not render',
  );
  await shutdown();
  app.exit(ok ? 0 : 1);
}

/** Reports a failed start and quits; in smoke mode there is nobody to read a dialog. */
async function failStartup(message: string): Promise<void> {
  if (smoke) {
    console.log(`smoke failed: ${message}`);
    await shutdown();
    app.exit(1);
    return;
  }
  await dialog.showMessageBox({ type: 'error', message });
  app.quit();
}

async function boot(): Promise<void> {
  lang = langOf(app.getLocale());
  if (!existsSync(join(webDir, 'index.html'))) {
    await failStartup(t('notBuilt'));
    return;
  }
  // The office may show system notifications when an agent waits for the owner (the needs-you
  // list); it never needs camera, microphone and the like, and no other page gets anything.
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) =>
    callback(permission === 'notifications' && sameOrigin(details.requestingUrl, appOrigin())),
  );
  port = await freePort(8787);
  buildMenu();
  const child = startServer();
  server = child;
  if (!(await waitForServer(child))) {
    await failStartup(
      hasExited(child)
        ? t('serverFailed', { code: child.exitCode ?? child.signalCode ?? '' })
        : t('serverSlow'),
    );
    return;
  }
  await refreshMenu();
  await createWindow();
  // From a clone or in a smoke run there is nothing to update; the Help menu says so.
  initUpdates(
    {
      window: () => win,
      t,
      stopServer: stopServerForUpdate,
      startServer: restartServer,
    },
    app.isPackaged && !smoke,
  );
}

// One copy at a time: a second one would run another server on the same data folder.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  app.on('window-all-closed', () => app.quit());

  // Give the server time to save before the app goes away.
  app.on('before-quit', (event) => {
    if (shutdownDone) return;
    event.preventDefault();
    void shutdown().then(() => app.quit());
  });

  // Windows shows a notification only for the app id its Start menu shortcut carries, the
  // installer's appId (electron-builder.yml).
  if (process.platform === 'win32') app.setAppUserModelId('io.github.makkov-design.agent-tycoon');

  void app.whenReady().then(async () => {
    try {
      await boot();
    } catch (error) {
      await failStartup(t('cannotStart', { detail: error instanceof Error ? error.message : String(error) }));
    }
  });
}
