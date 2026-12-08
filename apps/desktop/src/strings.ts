/**
 * The desktop shell's own words (menu and dialogs), in the game's two languages. The office
 * itself is translated by the web app; the shell follows the language the office shows.
 */
export type Lang = 'ru' | 'en';

const en = {
  agents: 'Agents',
  chooseRepository: 'Choose project folder…',
  simulation: 'Run the simulation (no repository)',
  runnerSdk: 'Runner: Claude Agent SDK',
  runnerFake: 'Runner: fake (demo, no Claude)',
  authSubscription: 'Sign in: my Claude subscription (Claude Code login)',
  authApiKey: 'Sign in: API key (pasted in the settings or ANTHROPIC_API_KEY, pay per token)',
  push: 'Push branches',
  openPr: 'Open draft pull requests (needs gh)',
  restart: 'Restart server',
  dataFolder: 'Open data folder',
  edit: 'Edit',
  undo: 'Undo',
  redo: 'Redo',
  cut: 'Cut',
  copy: 'Copy',
  paste: 'Paste',
  selectAll: 'Select All',
  view: 'View',
  reload: 'Reload',
  forceReload: 'Force Reload',
  devTools: 'Toggle Developer Tools',
  resetZoom: 'Actual Size',
  zoomIn: 'Zoom In',
  zoomOut: 'Zoom Out',
  fullScreen: 'Toggle Full Screen',
  window: 'Window',
  minimize: 'Minimize',
  close: 'Close',
  chooseRepositoryTitle: 'Choose the project folder the agents will work in',
  settingFailed: 'Could not apply the setting: {detail}',
  serverNotRunning: 'the server is not running',
  serverStopped: 'The game server stopped (exit code {code}). Check the console output.',
  serverFailed: 'The game server failed to start (exit code {code}). Check the console output.',
  serverSlow: 'The game server did not start in time. Check the console output.',
  notBuilt: 'The web app is not built yet. Run `pnpm build` in the repository first.',
  cannotStart: 'Agent Tycoon could not start: {detail}',
  help: 'Help',
  checkUpdates: 'Check for updates…',
  versionHistory: 'Version history…',
  version: 'Version {version}',
  updatesFromSource:
    'Updates come with the installed game. This copy runs from the source code: update it with git pull.',
  updateNone: 'You have the latest version ({version}).',
  updateCheckFailed: 'Could not check for updates: {detail}',
  updateAvailable: 'Version {version} is available',
  updateAvailableDetail: 'You have {current}. The office and the settings are kept.',
  updateNow: 'Update',
  updateLater: 'Later',
  updateDownloading: 'Downloading version {version}: {percent}%.',
  updateDownloadFailed: 'Could not download the update: {detail}',
  updateReady: 'Version {version} is downloaded',
  updateReadyDetail:
    'Restart the game to install it. Agents working right now start their current step over; the edits they saved stay. If you choose "When I close the game", the update installs when you close the game.',
  updateRestart: 'Restart now',
  updateOnQuit: 'When I close the game',
  updateInstallFailed: 'Could not start installing the update: {detail}',
};

export type StringKey = keyof typeof en;

const ru: Record<StringKey, string> = {
  agents: 'Агенты',
  chooseRepository: 'Выбрать папку проекта…',
  simulation: 'Запустить симуляцию (без репозитория)',
  runnerSdk: 'Исполнитель: Claude Agent SDK',
  runnerFake: 'Исполнитель: фейковый (демо, без Claude)',
  authSubscription: 'Вход: моя подписка Claude (логин Claude Code)',
  authApiKey: 'Вход: API-ключ (из настроек или ANTHROPIC_API_KEY, оплата за токены)',
  push: 'Отправлять ветки (push)',
  openPr: 'Открывать черновые pull request (нужен gh)',
  restart: 'Перезапустить сервер',
  dataFolder: 'Открыть папку с данными',
  edit: 'Правка',
  undo: 'Отменить',
  redo: 'Повторить',
  cut: 'Вырезать',
  copy: 'Копировать',
  paste: 'Вставить',
  selectAll: 'Выделить всё',
  view: 'Вид',
  reload: 'Обновить',
  forceReload: 'Обновить принудительно',
  devTools: 'Инструменты разработчика',
  resetZoom: 'Исходный размер',
  zoomIn: 'Увеличить',
  zoomOut: 'Уменьшить',
  fullScreen: 'Полный экран',
  window: 'Окно',
  minimize: 'Свернуть',
  close: 'Закрыть',
  chooseRepositoryTitle: 'Выберите папку проекта, в которой будут работать агенты',
  settingFailed: 'Не удалось применить настройку: {detail}',
  serverNotRunning: 'сервер не запущен',
  serverStopped: 'Игровой сервер остановился (код выхода {code}). Подробности в выводе консоли.',
  serverFailed: 'Игровой сервер не запустился (код выхода {code}). Подробности в выводе консоли.',
  serverSlow: 'Игровой сервер не успел запуститься. Подробности в выводе консоли.',
  notBuilt: 'Веб-приложение ещё не собрано. Сначала выполните `pnpm build` в репозитории.',
  cannotStart: 'Не удалось запустить Agent Tycoon: {detail}',
  help: 'Справка',
  checkUpdates: 'Проверить обновления…',
  versionHistory: 'История версий…',
  version: 'Версия {version}',
  updatesFromSource:
    'Обновления приходят в установленную игру. Эта копия запущена из исходников: обновляйте её через git pull.',
  updateNone: 'У вас последняя версия ({version}).',
  updateCheckFailed: 'Не удалось проверить обновления: {detail}',
  updateAvailable: 'Доступна версия {version}',
  updateAvailableDetail: 'У вас {current}. Офис и настройки сохранятся.',
  updateNow: 'Обновить',
  updateLater: 'Позже',
  updateDownloading: 'Скачивается версия {version}: {percent}%.',
  updateDownloadFailed: 'Не удалось скачать обновление: {detail}',
  updateReady: 'Версия {version} скачана',
  updateReadyDetail:
    'Перезапустите игру, чтобы установить её. Агенты, которые сейчас работают, начнут текущий шаг заново, сохранённые правки останутся. Если выбрать «Когда закрою игру», обновление установится при закрытии.',
  updateRestart: 'Перезапустить',
  updateOnQuit: 'Когда закрою игру',
  updateInstallFailed: 'Не удалось начать установку обновления: {detail}',
};

export const STRINGS: Record<Lang, Record<StringKey, string>> = { en, ru };

/** The language for a locale tag (`ru-RU`, `en`); Russian unless it is English, as in the office. */
export function langOf(locale: string | null | undefined): Lang {
  return locale?.toLowerCase().startsWith('en') ? 'en' : 'ru';
}

/** A string in `lang`, with `{name}` placeholders filled in. */
export function translate(lang: Lang, key: StringKey, params: Record<string, string | number> = {}): string {
  return STRINGS[lang][key].replace(/\{(\w+)\}/g, (all, name: string) =>
    name in params ? String(params[name]) : all,
  );
}
