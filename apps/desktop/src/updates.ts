/**
 * Updates from inside the app. The installed app asks GitHub for a newer release on start and
 * from the Help menu (electron-updater reads the `publish` block of electron-builder.yml, which
 * the build writes into resources/app-update.yml), offers it, downloads the installer on the
 * owner's yes and restarts into the new version. The office and the settings live in the data
 * folder, which installing over keeps, exactly as installing a new version by hand does.
 */
import { app, dialog } from 'electron';
import type { BrowserWindow, MessageBoxOptions } from 'electron';
import electronUpdater from 'electron-updater';
import type { UpdateInfo } from 'electron-updater';
import type { StringKey } from './strings.js';

const { autoUpdater } = electronUpdater;

/** What the updater needs from the shell. */
export interface UpdateHost {
  window(): BrowserWindow | null;
  t(key: StringKey, params?: Record<string, string | number>): string;
  /** Stops the game server so it saves the office before the installer replaces the app. */
  stopServer(): Promise<void>;
  /** Starts the server again when the installer could not be started after all. */
  startServer(): Promise<void>;
}

type State =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'downloading'; version: string; percent: number }
  | { kind: 'downloaded'; version: string }
  /** `quitting`: the installer was started and the app's quit is queued. */
  | { kind: 'installing'; quitting: boolean };

let host: UpdateHost | null = null;
let state: State = { kind: 'idle' };
/** The Help menu was used while the start-up check was running: that check answers it. */
let manualWaiting = false;

function setProgress(fraction: number): void {
  const win = host?.window();
  if (win && !win.isDestroyed()) win.setProgressBar(fraction);
}

async function ask(options: MessageBoxOptions): Promise<number> {
  const win = host?.window();
  const result =
    win && !win.isDestroyed()
      ? await dialog.showMessageBox(win, options)
      : await dialog.showMessageBox(options);
  return result.response;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Sets the updater up once, after the window exists; the start-up check runs in the background. */
export function initUpdates(shell: UpdateHost, checkNow: boolean): void {
  host = shell;
  // The owner says yes before anything is downloaded.
  autoUpdater.autoDownload = false;
  // A downloaded version the owner put off installs when the app closes, without starting it again.
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = console;
  autoUpdater.on('download-progress', (progress) => {
    if (state.kind !== 'downloading') return;
    state.percent = Math.round(progress.percent);
    setProgress(progress.percent / 100);
  });
  autoUpdater.on('error', (error) => {
    // The installer could not be started (electron-updater reports that before queueing the
    // quit): the office comes back as it was. A failure reported after the quit was queued
    // cannot stop it; the old version stays installed and offers the update again next start.
    if (state.kind !== 'installing' || state.quitting) return;
    state = { kind: 'idle' };
    void shell
      .startServer()
      .then(() =>
        ask({ type: 'error', message: shell.t('updateInstallFailed', { detail: errorText(error) }) }),
      );
  });
  if (checkNow) void checkForUpdates(false);
}

/**
 * Looks for a newer version. `manual` is the Help menu: it always answers, also when there is
 * nothing new or the check failed; the start-up check stays quiet unless there is a version to offer.
 */
export async function checkForUpdates(manual: boolean): Promise<void> {
  const shell = host;
  if (!shell) return;
  const t = shell.t.bind(shell);
  if (!app.isPackaged) {
    if (manual) await ask({ type: 'info', message: t('updatesFromSource') });
    return;
  }
  switch (state.kind) {
    case 'checking':
      if (manual) manualWaiting = true;
      return;
    case 'installing':
      return;
    case 'downloading':
      if (manual)
        await ask({
          type: 'info',
          message: t('updateDownloading', { version: state.version, percent: state.percent }),
        });
      return;
    case 'downloaded':
      await offerRestart(state.version);
      return;
  }
  state = { kind: 'checking' };
  manualWaiting = false;
  let info: UpdateInfo | null;
  try {
    const result = await autoUpdater.checkForUpdates();
    info = result?.isUpdateAvailable ? result.updateInfo : null;
  } catch (error) {
    state = { kind: 'idle' };
    console.warn('[updates] check failed:', error);
    if (manual || manualWaiting)
      await ask({ type: 'warning', message: t('updateCheckFailed', { detail: errorText(error) }) });
    return;
  }
  if (!info) {
    state = { kind: 'idle' };
    if (manual || manualWaiting)
      await ask({ type: 'info', message: t('updateNone', { version: app.getVersion() }) });
    return;
  }
  const answer = await ask({
    type: 'info',
    message: t('updateAvailable', { version: info.version }),
    detail: t('updateAvailableDetail', { current: app.getVersion() }),
    buttons: [t('updateNow'), t('updateLater')],
    defaultId: 0,
    cancelId: 1,
  });
  if (answer !== 0) {
    state = { kind: 'idle' };
    return;
  }
  await download(info.version);
}

async function download(version: string): Promise<void> {
  const shell = host;
  if (!shell) return;
  state = { kind: 'downloading', version, percent: 0 };
  setProgress(0);
  try {
    await autoUpdater.downloadUpdate();
  } catch (error) {
    state = { kind: 'idle' };
    setProgress(-1);
    await ask({ type: 'error', message: shell.t('updateDownloadFailed', { detail: errorText(error) }) });
    return;
  }
  setProgress(-1);
  state = { kind: 'downloaded', version };
  await offerRestart(version);
}

/** Asks to restart into the downloaded version now; otherwise it installs when the app closes. */
async function offerRestart(version: string): Promise<void> {
  const shell = host;
  if (!shell) return;
  const answer = await ask({
    type: 'info',
    message: shell.t('updateReady', { version }),
    detail: shell.t('updateReadyDetail'),
    buttons: [shell.t('updateRestart'), shell.t('updateOnQuit')],
    defaultId: 0,
    cancelId: 1,
  });
  if (answer !== 0 || state.kind !== 'downloaded') return;
  state = { kind: 'installing', quitting: false };
  // The installer closes whatever still runs from the app's folder after a few seconds, the
  // server included: stop it first so the office is saved.
  await shell.stopServer();
  // Silent, then the new version starts by itself.
  autoUpdater.quitAndInstall(true, true);
  // Still installing: the installer started and the quit is queued (a failure to start it
  // went through the error handler above, which put the state back to idle).
  if (state.kind === 'installing') state.quitting = true;
}
