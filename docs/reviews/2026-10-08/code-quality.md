# Agent Tycoon — ревью качества кода (веха 11 «Стабилизация»)

Дата: 2026-10-08 · база: `main` @ `5014307` («M11: spec done table, known gaps and the milestone 11 plan brought up to date (#40)»)
Предыдущее ревью: `docs/reviews/2026-10-07/code-quality.md` в репозитории (база `514cb6b`).

Метод: чтение кода всех пакетов, пробы на живом приложении (Fastify `inject` и настоящий WebSocket-клиент против `buildApp`), замер `diff`/`structuredClone`/`JSON.stringify` на мире с 30 агентами, скрипт поиска неиспользуемых ключей i18n. Пробные файлы удалены, в репозитории ничего не изменено.

Проверки на этом коммите:

| Команда              | Результат                                                                   |
| -------------------- | --------------------------------------------------------------------------- |
| `pnpm lint`          | ✓ (type-aware ESLint, `--max-warnings 0`)                                   |
| `pnpm format:check`  | ✓                                                                           |
| `pnpm typecheck`     | ✓                                                                           |
| `pnpm test`          | ✓ 372 теста: shared 82, core 41, web 172, server 77 (web 39 с, server 35 с) |
| `pnpm build`         | ✓, предупреждение Vite: один чанк `index-*.js` 883 КБ (gzip 268 КБ)         |
| Electron smoke, perf | не запускались локально (это отдельные джобы CI)                            |

Владельцы: **A** — shared / server / core / docs, **B** — web UI, **C** — сцена / арт / perf.

## Итог

| Поток | critical | major | minor |
| ----- | -------- | ----- | ----- |
| A     | 1        | 9     | 19    |
| B     | 0        | 1     | 5     |
| C     | 0        | 1     | 2     |

Главное:

1. **Защита Origin/Host обходится percent-кодированием пути.** `new WebSocket('ws://127.0.0.1:8787/%77s')` с любого сайта получает снимок мира и выполняет команды; `/%61pi/*` открыт для DNS-rebinding. Это полный откат исправления S1 из прошлого ревью. Подтверждено пробой.
2. **Git на сервере исполняет код агента со всем окружением сервера** (хуки, `core.fsmonitor`): allowlist окружения агента обходится, а `git config` из worktree пишет в `.git/config` основного репозитория пользователя.
3. **Песочницы для агентов по-прежнему нет, чтение не ограничено**, веб-инструменты включены по умолчанию, хотя SDK 0.3.292 уже даёт опцию `sandbox`.
4. **`HOST`, отличный от loopback, означает управление агентами без аутентификации** для всей локальной сети.
5. **В реальном режиме задачи молча зависают**, если в команде нет роли и её замены: логика назначения в демо и в реальном режиме разошлась.
6. **Диффы задач хранятся внутри `World`**: при 60 готовых задачах по 200 КБ мир весит 12,8 МБ, `structuredClone` на каждый tick занимает 70 мс, сохранение — 90 мс блокировки event loop.

---

## Critical

### C1. Origin/Host guard обходится percent-кодированным путём · A

`apps/server/src/app.ts:65-68`

```ts
app.addHook('onRequest', async (request, reply) => {
  if (!request.url.startsWith('/api') && !request.url.startsWith('/ws')) return;
  if (!isTrustedRequest(request, options.host)) return reply.code(403).send({ error: 'forbidden origin' });
});
```

Хук смотрит на сырой `request.url`, а роутер Fastify (find-my-way) сопоставляет уже декодированный путь. `/%61pi/world` и `/%77s` не начинаются с `/api` и `/ws`, поэтому проверка пропускается целиком (и Origin, и Host), но маршрут находится.

Проба на этом коммите (`buildApp` + `inject` и настоящий клиент `ws`, `Origin: https://evil.example`, `Host: evil.example`):

| Запрос                | Результат                                             |
| --------------------- | ----------------------------------------------------- |
| `GET /api/world`      | 403                                                   |
| `GET /%61pi/world`    | **200**, весь мир                                     |
| `POST /%61pi/tasks`   | **201**, задача создана                               |
| WS `/ws`              | 403                                                   |
| WS `/%77s`, `/%77%73` | **открыт**: пришёл `snapshot`, `create_task` выполнен |

Браузеры не нормализуют `%77` в пути, так что `new WebSocket('ws://127.0.0.1:8787/%77s')` со страницы любого сайта даёт полный протокол: `create_task` (агент выполняет задачу с `bypassPermissions` и Bash), `configure` (сменить `repoPath`, включить `push`/`openPr`), `new_game`, `fire`. Через DNS-rebinding читается `/%61pi/world` (путь к репозиторию, диффы кода, лог агентов) и пишется `/%61pi/settings`. Существующие тесты (`apps/server/test/server.test.ts:140-176`) проверяют только буквальные пути, поэтому регрессия прошла.

**Исправление:** проверять каждый запрос, а не префикс пути. Для статики это безопасно: навигация браузера приходит без Origin и с loopback-Host. Если префикс нужен, сравнивать декодированный путь (`decodeURIComponent(new URL(request.url, 'http://x').pathname)`) или проверять уже сопоставленный маршрут в `preValidation` (`request.routeOptions.url`). Для `/ws` добавить вторую проверку прямо в опциях маршрута (`preValidation`). Регрессионные тесты: матрица `/%61pi/world`, `/%2561pi`, `/%77s`, `/%77%73`, `//api`, `/api/../api` для HTTP и WS. Это блокер выпуска 0.2.

---

## Major

### M1. Серверный git исполняет код агента с полным окружением сервера · A

`packages/core/src/git.ts:15-27` (`nonInteractiveEnv()` = `{ ...process.env, … }` для каждой git-команды), `commitAll` `:205-221`, `pushBranch` `:316`, а также `status`/`diff` в `hasChanges`/`changedFiles`.

Агент может положить в свой worktree `.husky/pre-commit` или любой путь из `core.hooksPath`: файловый guard это разрешает, файл лежит внутри worktree. Через Bash он может выполнить `git config core.fsmonitor '<cmd>'`, `core.hooksPath` или фильтры в `.gitattributes` — denylist такие команды не ловит. После этого Agent Tycoon сам запускает `git commit`/`push`/`status` с полным `process.env` (`GH_TOKEN`, `AWS_*` и всё остальное, что allowlist `agentEnv` должен был скрыть). Кроме того, в связанном worktree `git config` пишет в общий `.git/config` основного репозитория, так что подложенная команда срабатывает и на обычных git-командах пользователя в его собственном checkout, уже после того как Agent Tycoon закрыт.

**Исправление:** все git-вызовы по worktree агента запускать с `-c core.hooksPath=/dev/null -c core.fsmonitor=false`, `commit --no-verify`, `push --no-verify`, и с минимальным окружением (как `agentEnv`, плюс то, что нужно credential helper для push). Запомнить хеш `.git/config` до запуска агента, сравнить после и при изменении предупреждать или откатывать. В denylist добавить `git config` и `git -c` (best-effort). Тест: hook в worktree не исполняется при commit и push.

### M2. Агенты без песочницы, чтение не ограничено, веб-инструменты включены по умолчанию · A

`packages/core/src/sdkRunner.ts:116-137` (`checkToolUse` проверяет только Write/Edit/MultiEdit/NotebookEdit), `:162` (`ENV_PREFIXES` с `GIT_` пропускают `GIT_ASKPASS`, `GIT_SSH_COMMAND`), `:283-285`, `packages/shared/src/types.ts:375` (`tools: { webSearch: true, webFetch: true }`).

Read, Glob и Grep принимают любые абсолютные пути: `~/.ssh/id_*`, `~/.config/gh/hosts.yml`, `~/.aws/credentials`, `~/.claude/.credentials.json`. Агенты работают с `bypassPermissions`, и по умолчанию у них есть WebFetch. Значит, prompt injection из прочитанной страницы, issue или файла репозитория может прочитать секрет и отправить его (WebFetch, `curl`). SPEC §9 считает песочницу отложенной, но в установленном SDK 0.3.292 уже есть `Options.sandbox` (`sdk.d.ts:2195`): `enabled`, `failIfUnavailable`, сетевые настройки.

**Исправление:** (1) `sandbox: { enabled: true, failIfUnavailable: false }`, запись только в `cwd`, по возможности allowlist сети; если песочница недоступна, показывать это в UI. (2) Распространить `checkToolUse` на Read/Glob/Grep (`file_path`, `path`, `pattern`) и запрещать пути вне worktree (для PM — вне репозитория). (3) Подумать о веб-инструментах выключенными по умолчанию для implement и review, или хотя бы предупреждать об этом в диалоге «Исследования». (4) Из `GIT_*` пропускать только `GIT_AUTHOR_*`/`GIT_COMMITTER_*`.

### M3. `HOST` не loopback — управление агентами без аутентификации · A

`apps/server/src/app.ts:45-49`, `apps/server/src/config.ts:64`.

При `HOST=0.0.0.0` проверка Host отключается, а запрос без Origin (curl, скрипт) всегда доверенный. Любая машина в сети создаёт задачи для агентов с полным доступом к инструментам и меняет `repoPath`. README описывает `HOST` как обычную настройку и не предупреждает об этом.

**Исправление:** при не-loopback `HOST` требовать `AGENT_TYCOON_TOKEN` (bearer-заголовок или cookie для `/api` и `/ws`) и без него не стартовать в реальном режиме или не стартовать вовсе; громкое предупреждение в логе; строка в README.

### M4. Реальный режим: задача молча висит, если нет роли и её замены · A

`packages/shared/src/sim/real.ts:30-38` (`pickIdleAgent`) против `packages/shared/src/sim/step.ts:245-257` (`candidatesFor`).

Демо после прошлого ревью получило ветку «никого из роли и её замены нет — берёт любой свободный, иначе софтлок». В копии для реального режима этой ветки нет. Если уволить PM и архитектора, `startPlan` (`orchestrator.ts:516-517`) больше никогда не находит исполнителя: пользовательская задача навсегда остаётся в backlog, без события, без пункта в очереди к человеку и без строки в логе. То же с подзадачей `designer`, если нет дизайнера и PM. PM планирует роли (`PLAN_SCHEMA`, `prompts.ts:38`), не зная состава команды. Это прямое следствие отложенного дублирования SH5.

**Исправление:** одна функция выбора исполнителя в shared для обоих режимов. Оркестратор помечает задачу «нет исполнителя» (`blocked` с причиной), и она попадает в очередь к человеку. В `planPrompt` передавать роли, которые есть в команде. Тест: уволить PM и архитектора, задача должна быть назначена или явно помечена.

### M5. Диффы задач внутри `World`: тяжёлые tick, сохранение и снимки · A

`packages/shared/src/types.ts:189` (`Task.diff` до 200 КБ), `packages/core/src/orchestrator.ts:854` (у родителя дифф всей ветки, то есть дубль диффов детей), `packages/shared/src/balance.ts:24` (`maxDoneTasks: 60`), `apps/server/src/hub.ts:263, 271, 278` (`diff` и `structuredClone(world)` на каждый tick, 4 раза в секунду), `apps/server/src/store.ts:195` (`JSON.stringify(world)` каждые 5 с).

Замер (30 агентов, 60 готовых задач, 400 строк agentLog, Node 22):

| Дифф на задачу | Размер мира | `diff` за tick | `structuredClone` за tick    | `JSON.stringify` (сохранение) |
| -------------- | ----------- | -------------- | ---------------------------- | ----------------------------- |
| 0              | 0,42 МБ     | ~7–9 мс        | 6 мс                         | 4 мс                          |
| 50 КБ          | 3,5 МБ      | 6,5 мс         | 11 мс                        | 67 мс                         |
| 200 КБ         | 12,8 МБ     | 7,4 мс         | **70 мс** (×4/с ≈ 28 % ядра) | **90 мс** блокировки          |

Каждое подключение и каждый `resync` отправляют клиенту весь мир (12,8 МБ), браузер его парсит и держит в памяти; будущий экспорт сохранения отдаёт его целиком.

**Исправление:** вынести `diff` из `World` в отдельную таблицу (`task_diffs(workspace_id, task_id, diff)`) с `GET /api/tasks/:id/diff`, в мире оставить `files` и размер. Для родителя не хранить дубль: собирать дифф из детей по запросу. Базу для `diff()` держать без полного `structuredClone`: иммутабельные обновления или отметки «грязных» поддеревьев. Сохранять по изменению, а не по таймеру.

### M6. Обработка команд по-прежнему продублирована в hub и LocalBackend · A (+B)

`apps/server/src/hub.ts:369-452` против `apps/web/src/state/backend.ts:261-345`. Это отложенные UI4/SH5 из прошлого ревью.

Копии уже расходятся: `new_game` переносит `nextId` только на сервере (`hub.ts:218`); `freshSeed` написан дважды (`hub.ts:477`, `backend.ts:302`); события `cancel_task` берутся через `log.at(-1)!` (`hub.ts:403`) или через `slice` (`backend.ts:276-278`); `set_budget` снимает паузу только на сервере. Каждая новая команда (`hire`, `train`, `research`, скоро импорт) пишется дважды.

**Исправление:** `applyCommand(world, message, res, hooks)` в shared, где `hooks` отвечает за действия только для сервера (`orchestrator.retry/wake/abortAgent/configure`). Оба backend становятся тонкими обёртками. Тест: одна и та же последовательность команд даёт одинаковый мир в обоих backend.

### M7. Core знает об офисе · A

`packages/core/src/orchestrator.ts:271, 519, 597-604, 942-980`, `:1` (`isDesignFile`).

SPEC §3 и решение 14 обещают, что ядро не знает офиса и может работать в хостинге. На деле `Orchestrator` сам ставит реплики в пузырях (`say.pm.split`, `say.qa.bug`, `say.think.hmm`, `agent.raw`), меняет `activity`/`tasksDone` у PM (`onPlanned` повторяет логику `real.ts` вручную), начисляет очки дизайна и техники по расширению файла. Сам файл вырос до 1052 строк: планировщик, учёт стоимости и сессий, опрос CI, финализация и зеркало офиса в одном классе.

**Исправление:** ядро выдаёт доменные события (`run_started`, `tool_used{file}`, `planned{count}`, `limit`, `run_finished{usage}`) в интерфейс `WorldMirror`, а реализация, которая превращает их в пузыри, очки и настроение, живёт в `shared/sim/real.ts`. Разделить оркестратор на `Scheduler`, `Ledger` (charge/book/sessions) и `ChecksPoller`.

### M8. Нет runtime-схемы `World`; заметки из чужого сохранения уйдут в system prompt · A

`packages/shared/src/sim/migrations.ts:260-276` (`isWorldLike` проверяет только ядро), `apps/server/src/store.ts:170`, `apps/web/src/state/backend.ts:75`, `packages/core/src/orchestrator.ts:106-115`.

Сохранение с `agents: [{}]` проходит загрузку: дальше каждый tick бросает исключение (hub его ловит и пишет в лог бесконечно), а битый мир снова сохраняется. Это отложенный SH4. В ветке импорта (`claude/project-thread-r4ka61-m11-saves`, на `main` её нет) есть `isPlayable` и пробный прогон — хорошо, но эта проверка нужна и при обычной загрузке из SQLite и localStorage. Кроме того, импорт сохраняет `profile.notes` и `knowledge` агентов, а они попадают в **system prompt** агентов с `bypassPermissions`. Сохранение, скачанное из сети («моя лучшая команда»), становится каналом prompt injection.

**Исправление:** zod-схема `WorldSchema` в shared, общая для store, LocalBackend и импорта. При импорте показывать заметки и знания на подтверждение (или сбрасывать их) и помечать как чужие. Тест на сохранение с заметкой-инъекцией.

### M9. Весь UI перерисовывается на каждый tick · B

`apps/web/src/App.tsx:116` (`useGame((s) => s.world)`), дальше `world` уходит пропсом примерно в 14 компонентов (`TopBar`, `TeamDock`, `TasksDock`, `Feed`, `Toasts`, `Guide`, `EventCards`, `LimitBanner`, `AgentCard`…). Мемоизированы только строки (`TeamDock.tsx:58`, `TasksDock.tsx:119`, `Feed.tsx:185`).

Каждые 250 мс (меняется хотя бы `clock.minutes`) перерисовывается всё дерево. Это та самая доля «UI re-rendering per tick», из-за которой не выполнена цель плана в 5 % простоя: в `apps/web/perf/budget.json` стоит 8 %, SPEC §7 называет 5,7 % при цели 5 %.

**Исправление:** каждый компонент подписывается на свой срез через селекторы (`useGame(s => s.world?.clock, shallow)`), передавать id вместо `world`, обернуть в `memo` панели верхнего уровня, часы вынести в отдельный компонент. Перемерить бюджетом perf.

### M10. `OfficeScene` вдвое вырос вместо разбиения · C

`apps/web/src/scene/OfficeScene.ts`: 1242 строки (было 606, разбиение отложено с прошлого ревью). Там же `syncLevel` (`:427-445`) вызывается из `update` (`:881`) на каждом кадре и каждый раз строит новый план через `makePlan` (массивы, `Set` строк по всей мебели). Комментарий к нему (`:423-426`) объясняет это тем, что «local backend mutates the same world object in place», но это давно не так: `LocalBackend` отдаёт копию (`backend.ts:228`).

**Исправление:** выделить `ActorController` (`ensureActor`, `updateActor`, `planWander`, `walk`, `place`, `spreadBubbles`), `CameraController` (zoom, fit, focus, drag), `EventPresenter` (`showEvents`, `boardAt`), `OfficeBuilder` (`buildOffice`, `drawNight`, `syncLevel`) и покрыть их тестами по отдельности. В `syncLevel` кешировать `(level, needed)` и вызывать `makePlan` только при их изменении; комментарий исправить.

### M11. Нет тестов на критичную обвязку безопасности · A

`apps/server/test/server.test.ts:140-176` проверяет guard только на буквальных путях (поэтому C1 и прошёл). `packages/core/test/sdkRunnerLimits.test.ts` проверяет модель, effort и инструменты, но ни один тест не утверждает, что `SdkAgentRunner` передаёт `hooks.PreToolUse`, что `plan` запускается в `permissionMode: 'default'` только с инструментами чтения, а `bypassPermissions` бывает только у implement и review, что `env` построен через `agentEnv`.

Если опция случайно пропадёт при обновлении SDK, агент тихо потеряет файловый guard.

**Исправление:** добавить матрицу кодированных путей (см. C1) и тест опций `query()` для каждого вида задачи (уже есть мок в `sdkRunnerLimits.test.ts:9-19`). После M1 — тест, что git-хуки worktree не исполняются.

---

## Minor

### A — shared, server, core, docs

- `apps/server/src/app.ts:57-58` — принимается Origin любого loopback-порта: любая локальная страница (чужой dev-сервер, страница другого приложения) управляет агентами. **Исправление:** разрешать только свой origin и явный список dev-портов (`5173`) из конфига.
- `packages/core/src/orchestrator.ts:1045` — `parseVerdict` по умолчанию одобряет: `approve = s.verdict !== 'rework'`, так что ответ без структурированного вывода засчитывается как принятый. **Исправление:** одобрять только при `verdict === 'approve'`, иначе `failReview`.
- `packages/core/src/git.ts:184` — `removeBranchWorktree` ищет ветку подстрокой (`includes`): `agent-tycoon/t5-fix` находит `agent-tycoon/t5-fix-2`, суффикс, который `createWorktree` сам ставит при конфликте имён. В `openWorktree` это уже исправлено. **Исправление:** `listWorktrees()` и точное сравнение.
- `packages/core/src/orchestrator.ts:383-406` — опрос CI не заканчивается: в репозитории без CI `ci` остаётся `null`, и `gh pr checks` запускается для каждого PR (до 60 задач) раз в 2 минуты бесконечно. **Исправление:** экспоненциальная пауза между опросами и остановка через сутки или после merge/close PR.
- `packages/core/src/orchestrator.ts:192` — когда все слоты заняты, `return` прерывает обход, и финализация (push, PR) других готовых родителей ждёт освобождения слота, хотя слот ей не нужен. **Исправление:** проверять лимит только перед стартом агента.
- `packages/shared/src/sim/step.ts:433-437` — `trim` удаляет самые старые готовые задачи, в том числе готовых детей ещё открытого родителя. Тогда родитель финализируется по неполному списку: в `files`, `summary` и описании PR не хватает работы. **Исправление:** удалять родителя вместе с детьми и только готового.
- `apps/server/src/hub.ts:148, 202` — `configure` и `new_game` ждут `orchestrator.stop()` без дедлайна (push и `gh` до 120 с каждый, плюс зависший SDK), всё это время любая команда получает `busy`. **Исправление:** `Promise.race` с таймаутом, как в `index.ts:340-343`.
- `apps/server/src/hub.ts:196-228` — `new_game` перезаписывает сохранение без резервной копии, восстановить прежнюю компанию нельзя. **Исправление:** перед заменой писать текущий мир в `world_backup` (в ветке импорта это уже сделано для импорта).
- `apps/server/src/index.ts:15` и `hub.ts:85` — мир загружается и мигрируется дважды при старте. **Исправление:** загружать один раз и передавать в hub.
- `packages/core/src/prompts.ts:7` — промпт требует сводку «in Russian»: из сводок собираются сообщения коммитов и тело PR, и англоязычный пользователь получает их по-русски. **Исправление:** язык интерфейса (настройка) или язык задачи.
- `apps/web/src/i18n/index.ts:42-74` и `orchestrator.ts:704, 724, 746` — ядро пишет английские фразы, web узнаёт их по строкам. `no new changes`, `no changes were made` и `gave up after 2 failed attempts` не переводятся, а ключ `agentLog.noChanges` (`'no changes'`) мёртвый. **Исправление:** `AgentLogEntry.code` + `params` вместо текста; тест, что у каждого кода есть перевод.
- `orchestrator.ts:724` и `apps/web/src/state/notify.ts:116-122` — сводка агента пишется в лог как `result`, а уведомление ищет там строки `PR: <url>`. Агент, начавший сводку с `PR: https://…`, вызывает поддельный тост «PR открыт» со своей ссылкой. **Исправление:** отдельный вид записи `pr` или брать ссылку из `task.prUrl`.
- `apps/web/src/state/store.ts:73-76` — шторм resync: клиент шлёт `resync` на каждый несовпавший tick, пока не придёт снимок. При мире 12 МБ каждый resync стоит серверу около 90 мс `JSON.stringify`. **Исправление:** флаг `resyncPending` на клиенте и дедупликация на сокете (владелец B для клиентской части).
- `apps/server/src/app.ts:113-115` — WebSocket без backpressure: медленный клиент копит буфер. **Исправление:** при `bufferedAmount` выше порога пропускать tick и потом отправлять снимок.
- `packages/shared/src/patch.ts:72, 98, 134` — `diff` создаёт новый массив пути для каждого посещённого ключа, даже совпадающего: 6–9 мс на tick при 30 агентах. **Исправление:** общий стек пути (push/pop), копировать его только при записи операции.
- Мёртвый код: параметр `costUsd` у `submitRealTask` (`real.ts:107-118`) и `RealVerdict.costUsd` (`real.ts:136, 146`) всегда 0 (`orchestrator.ts:727, 829`); `averageSkill` (`step.ts:477`) нигде не используется; устаревший алиас `Store` (`store.ts:235-238`) живёт только ради тестов.
- `packages/shared/src/sim/migrations.ts:77` против `:273` — миграция v1→v2 обрабатывает сохранение без `settings`, но `isWorldLike` такое сохранение отбрасывает как битое. **Исправление:** убрать требование из `isWorldLike` или ветку из миграции; добавить фикстуру v1 (это и так план PR 3).
- Тесты: `orchestrator.test.ts` и `limitPause.test.ts` лежат в `apps/server/test`, хотя проверяют `packages/core`; помощник `until` скопирован трижды (`orchestrator.test.ts:39`, `limitPause.test.ts:46`, `core/test/workspace.test.ts:105`) и опрашивает wall-clock с таймаутом 10 с, что даёт флаки под нагрузкой. Сам `apps/desktop/src/main.ts` (464 строки) без юнит-тестов. **Исправление:** перенести в `core/test`, общий helper поверх `orc.idle()` или fake timers.
- Документация: SPEC §6 говорит о туре из 7 шагов, в `apps/web/src/ui/Tour.tsx:7` их 8; строка PR 2 вехи 6 в SPEC §10 до сих пор описывает «event cards for random events … that pause the office».

### B — web UI

- `apps/web/src/main.tsx` — нет ErrorBoundary: ошибка рендера в любой панели гасит всё приложение, хотя агенты на сервере продолжают работать и тратить бюджет. **Исправление:** граница вокруг доков и модалок с кнопкой «перезагрузить панель».
- `apps/web/src/state/notify.ts:22-27, 73` и `apps/web/src/ui/EventCard.tsx:24, 40` — остаток случайных событий: поле `EventCard.resume` всегда `false`, ветка «resume on Continue» никогда не срабатывает, а комментарий «A big card that pauses the office» противоречит соседнему «the card never pauses it». **Исправление:** удалить поле, ветку и комментарий.
- Неиспользуемые ключи i18n (в `ru.ts` и `en.ts`): `app.title`, `hud.office`, `hud.stats`, `tasks.effort`, `tasks.subtasks`, `tasks.branch`, `tasks.agentLog`, `tasks.blockedTag`, `stats.week`, `agent.select`, `agentLog.noChanges`. **Исправление:** удалить; тест, что каждый ключ где-то используется (статический поиск с allow-list динамических префиксов `ev.*`, `say.*`, `role.*`, `tour.*`, `limit.*`, `error.*`, `guide.*`, `agentLog.*`).
- `apps/web/src/state/backend.ts:258` — `LocalBackend` отвечает на каждую команду полным снимком: ссылки на неизменённые части мира теряются, и все мемоизированные строки перерисовываются. **Исправление:** тот же путь `diff`/`tick`, что и в `tick()`.
- `apps/web/test/client-ui-regressions.test.tsx:38` — фикстура с удалённым полем `revenue` выглядит так, будто выручка ещё существует. **Исправление:** убрать поле.

### C — сцена, арт, perf

- Сборка: один чанк 883 КБ (на прошлом ревью было 752 КБ), Pixi не выделен. **Исправление:** `manualChunks` для `pixi.js` или динамический импорт `OfficeCanvas`; заодно начальный экран загрузится быстрее.
- `OfficeScene.ts:427-445` — пересборка плана на каждом кадре (см. M10): небольшая, но постоянная работа и мусор для GC на 60 fps.

---

## Что улучшилось с 2026-10-07

- **Все critical и почти все major прошлого ревью закрыты** в PR #7, #6, #5 и вехах 5–10; из отложенного списка выполнен п. 1 (дельта-протокол), частично п. 3 (версии схемы стора и мира).
- **Дельта-протокол** (SH2): `snapshot`/`tick` с `rev`/`base`, `diff`/`applyPatch` со структурным разделением и выравниванием массивов по `id`, `resync` при пропуске. Патч в типичном tick — около 5 операций; при паузе ничего не отправляется.
- **Модель хранения:** `WORLD_VERSION = 10` с упорядоченным `WORLD_MIGRATIONS`, `WorldVersionError`, резервная копия сохранения из будущей версии (`world_backup`, `agent-tycoon.world.newer`), `SqliteWorldStore` за интерфейсом `WorldStore` с `SCHEMA_VERSION` и миграциями схемы в транзакции, `workspaceId`/`ownerId`.
- **`@agent-tycoon/core`** выделен из сервера: `AgentRunner` + `WorkspaceProvider` = `AgentExecutor`; сервер только размещает ядро.
- **Надёжность оркестратора:** `track()` ловит всё, слоты резервируются синхронно, worktree открывается один раз, подзадача после двух неудач становится `blocked` с кнопкой Retry, `scrub` после неудачи и после ревью, базовый коммит для QA, учёт стоимости неудачных и прерванных запусков, пауза по лимитам и бюджету с продолжением сессии, `unhandledRejection` в `index.ts`, корректный shutdown с таймаутом.
- **Удалённые механики вычищены:** в коде нет денег, зарплат, энергии, кандидатов, репутации и случайных событий; миграции v5–v8 убирают их из старых сохранений и из лога. Остаток один — `EventCard.resume`.
- **Сцена:** утечки Pixi исправлены, атлас, рендер по требованию, culling, пул эффектов, уровни качества; perf-бюджет в CI (30 агентов: draw calls 67 → 3, простой ~15 % → 5,7 %).
- **UI:** общий `Modal` с фокусом и Escape, локализация ошибок, мемоизированные строки доков, валидация команд одним и тем же zod в обоих backend.
- **Инструменты:** type-aware ESLint с `--max-warnings 0`, Prettier в CI, Electron smoke. Тестов стало 372 вместо 55 (shared 26 → 82, web 12 → 172, server 17 → 77, core 41 новых).

## Что осталось из отложенного списка 2026-10-07

| Пункт                                           | Статус                                                 |
| ----------------------------------------------- | ------------------------------------------------------ |
| 1. Дельта-протокол (SH2)                        | ✓ сделано                                              |
| 2. Дублирование демо/реального и `applyCommand` | открыт, уже даёт баг (M4, M6)                          |
| 3. Runtime-схема `World`, версии стора          | версии ✓; схема открыта (M8), частично в ветке импорта |
| 4. Песочница для Bash агентов                   | открыт, теперь есть `Options.sandbox` в SDK (M2)       |
| 5. Установщики Electron                         | открыт (план M11 PR 9)                                 |
| 6. Разбиение `OfficeScene`                      | открыт, файл вырос вдвое (M10)                         |
