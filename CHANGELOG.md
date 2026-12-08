# Changelog

All notable changes to Agent Tycoon are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). Unreleased changes collect at the top and move
under a version when it is released.

## [Unreleased]

### Added

- The project's mark, a pixel isometric office block with lit windows: the Windows app and its
  installer carry it as their icon (`apps/desktop/build/icon.ico`), and the office's browser tab
  shows it instead of the «AT» square.
- The website in `site/`, published to GitHub Pages by the new «Website» workflow together with
  the in-browser demo; the README opens with the banner, a recording of the office and an
  install section, and the repository gets `SECURITY.md` and `CODE_OF_CONDUCT.md`.

## [0.3.23] — 2026-10-23

Live screens and nothing lost: the desk monitors face the people at them and light their faces in
the colour of the real work, a run stopped by a crash or a closed app goes on in the same
conversation after the start, review rounds end in a dispute for the owner, and a long-silent
agent shows as quiet or asleep. Arrives inside the game for 0.3.3 and later (on start or from
Help → Check for updates…). The Windows installer `Agent-Tycoon-Setup-0.3.23-x64.exe` is attached
for a first install or for 0.3.2 and older, keeping the office and the settings.

### Added

- Live screens (after Claw3D's desk monitors): what an agent is really doing, read from the
  agent log of its current task. The monitors now face the people at the desks, so the office
  shows their backs, and the screen's light falls on the person's face in the colour of the
  work: the theme's code colours while editing code, white while reading or on the web, dim
  green in a terminal, green with a red flash now and then for tests or the office's check,
  amber for a review, a slow pulse while thinking, blinking amber while the agent waits for
  the owner. The demo's people show their role's kind of work. The agent card gets «Экран» / «Screen»: the current
  action in plain words («Правит src/App.tsx») and the four before it; the team list says the
  current action instead of «Работает». Nothing new is stored: it is all derived from the
  agent log (`apps/web/src/state/screen.ts`, `apps/web/src/scene/screens.ts`). (#172, #174)
- Nothing is lost (decision 53, from Paperclip's durable runs): a task carries its last agent
  run, the agent's conversation kept for its next run, the attempts spent on it and the commit
  its work builds on (`Task.run`, `Task.session`, `Task.attempts`, `Task.submitted`, `Task.base`; save version
  21, `migrateV20ToV21`). The SDK runner names the session as soon as the first message carries
  it (`AgentEvent` `session`), so a stop or a crash in the middle of a run no longer loses it:
  after the app starts again the same agent goes on in that conversation («Agent Tycoon was
  stopped while you worked and has started again…»), with the half-done edits still in the
  worktree. `recoverRuns` (shared, run when a saved world is loaded) settles a run still
  running in the save: it ends as `lost`, the feed says so (`run_lost`, also in the away
  summary's errors and the founder's reports), and after two lost runs the task waits for the
  retry button with its own reason (`attention.blocked_lost`, the task card's notice). Attempts
  survive a restart (they used to be forgotten) and the task card shows them; `retryTask` and
  `rejectPlan` reset them in the shared package, `Orchestrator.retry` is gone. A top-level
  task's diff after a restart covers the whole branch again, from its kept base. Work committed
  before the app stopped under its check is checked and submitted by the next run (judged against
  the last submission, `Task.submitted`) instead of failing as «no changes were made». (#173)
- Review rounds have an end (decision 55, after Paperclip's bounded review loops): QA may send
  a subtask back twice (`MAX_REVIEW_ROUNDS`); when it still objects after that, the work is no
  longer accepted in silence. The subtask waits in review with a dispute (`Task.dispute`, save
  version 22, `migrateV21ToV22`), the needs-you list carries it (`dispute`, urgency `answer`;
  the founder announces it, the feed says `dispute_opened`), and the owner settles it from the
  queue, the task card or the founder's card (`settle_dispute`, protocol 18, `shared/sim/
dispute.ts`): «Accept as it is» finishes the subtask with QA's objections kept on it, «Another
  round» sends it back to its author with QA's notes and the owner's own word; the next
  rejection comes back the same way. Every needs-you item now also says what takes it off the
  list (`AttentionItem.until`, «Leaves the list when…», under the reason in the queue). The
  fake runner gets `reworkAlways` for the tests. (#176)
- Quiet runs are seen (decision 57, after Paperclip's heartbeats): a run with no tool call and
  no line of text for three minutes is quiet, for ten asleep (`QUIET_AFTER_MS`,
  `ASLEEP_AFTER_MS`, read from `Task.run.lastEventAt` by `runSilence` and `silenceKind` in
  `shared/sim/status.ts`). The agent's status says so (`status.quiet`, warn; `status.asleep`,
  bad) in the team list and on the agent card, and in the office the agent thinks at the desk,
  then naps (`poseFor` takes the silence; the scene reads the statuses again every five
  seconds, since silence grows while the world stands still). A signal only: the office does
  not stop or restart the run for it. (#177)

## [0.3.22] — 2026-10-14

Text stays inside: long answers, titles and paths wrap instead of running past their window's
edge. Arrives inside the game for 0.3.3 and later (on start or from Help → Check for updates…).
The Windows installer `Agent-Tycoon-Setup-0.3.22-x64.exe` is attached for a first install or for
0.3.2 and older, keeping the office and the settings.

### Fixed

- An agent's suggested answers ran past the right edge of the queue («Ждёт вашего решения»),
  the task card, the agent card and the founder's conversation, cut off mid-word: buttons never
  wrap (`.btn` is `nowrap`). The answers are now `.btn--wrap` buttons that wrap to the width
  they have. Long words (file paths) break instead of widening their window (`overflow-wrap` on
  the body, `anywhere` on task titles, links and the question box), and the top bar's mode pill
  shortens a long repository name with an ellipsis in the Classic look too, so the buttons on
  the right stay on screen. Checked on long texts in both looks and themes at 1440 and 1024 px. (#170)

## [0.3.21] — 2026-10-13

The founder in the office: its figure sits at a desk of its own on every level and walks to the
agent whose work waits for the owner. Arrives inside the game for 0.3.3 and later (on start or
from Help → Check for updates…). The Windows installer `Agent-Tycoon-Setup-0.3.21-x64.exe` is
attached for a first install or for 0.3.2 and older, keeping the office and the settings.

### Added

- The founder in the office (milestone 27, the scene's part): its figure, dressed from
  `world.founder.look` and named by `world.founder.name` (or the default name), sits at a desk of
  its own on every level (`OfficePlan.founder`, not one of the agents' desks: the garage's front
  corner by the sofa, the office's back wall by the door, the studio's open space under the
  shelves). By `founderFocus` it types at the desk, thinks there while its brain answers, and
  walks to the agent whose work waits for the owner to stand behind their chair (`besideOf`),
  then back. A new name or look dresses it anew where it stands; on a move it comes in first. A
  click on it opens «Dress up» (`SceneCallbacks.onFounder`) instead of an employee card. Its
  name tag has a gold dot. No World or protocol change. (#168)

### Changed

- When the office is rebuilt in place (a desk row added, another world), the room is painted in
  the paint worker while the people get ready, as on a cold start and a move, instead of on the
  main thread. The CI check «Office performance budget» judges the page's start as measured
  (≤ 2.5 s) and the studio itself at reference speed (≤ 0.6 s), the better of two cold loads
  (#166).

## [0.3.20] — 2026-10-13

Create yourself: the founder gets a look of its own, the start screen comes in three steps and
a «Dress up» window changes the look at any time. Arrives inside the game for 0.3.3 and later
(on start or from Help → Check for updates…). The Windows installer
`Agent-Tycoon-Setup-0.3.20-x64.exe` is attached for a first install or for 0.3.2 and older,
keeping the office and the settings.

### Added

- «Create yourself» (milestone 27, decision 49): the founder has a look from the wardrobe
  (`World.founder.look`, an `Outfit` of decision 46). A new office draws it from the seed
  (`startingOutfit`, a die of its own, so the office's own randomness is untouched); save
  version 20 dresses an old save's founder the same way and adds one line to the conversation
  offering to dress up (`founder.dress_up`, said «before the clock», so a migration runs the same
  way every time); protocol 17: `set_founder` {look?} takes a whole outfit checked by `isOutfit`.
  The start screen is three steps of the kit's `Steps`: «You» (the names, a living mannequin with
  a die, the mode, the language and the style), «Look» (the wardrobe) and «Character» (the
  manner, the address and the habits); the office opens from any step and the choices go in one
  `set_founder`. The «Dress up» dialog (`WardrobeDialog`, from the conversation's head, the
  «Character» dialog, the palette and the line above) holds a big mannequin standing, at the desk
  or waving, the ready-made outfits (garage, corporate, cyberpunk), a die, «as is», and the
  wardrobe's four sections (`WardrobeEditor`: body, hair, clothes, extras) with every variant
  shown on the person as dressed and any colour from a picker. The windows paint the person with
  the scene's own parts (`paintPerson`) into a PNG written in plain code (`ui/png.ts`, shared
  with the pixel cursors), so a mannequin or a portrait needs no canvas and renders in the tests.
  The founder's portrait replaces the icon in the conversation's head and the top bar. (#165)

## [0.3.19] — 2026-10-12

Office themes: the player picks how the office looks, with a neon one first. Arrives inside the
game for 0.3.3 and later (on start or from Help → Check for updates…). The Windows installer
`Agent-Tycoon-Setup-0.3.19-x64.exe` is attached for a first install or for 0.3.2 and older,
keeping the office and the settings.

### Added

- Office themes (decision 48): Settings → Look → «Office theme» with «Classic», the office as
  it was and pixel-identical, and «Neon», a night-city office (dark panels, floors with glowing
  seams, neon tubes along the walls and the desks' edges, a neon sign and a digital clock, lit
  keys, a violet tint over the room's light and a city of towers and signs outside). A theme is
  data (`scene/themes.ts`, names in `scene/themeIds.ts`); the painters, the paint worker and
  the light map take it, and drawings carry the theme in their names. The choice is a client
  setting kept on this computer (`officeTheme` in `state/ui.ts`), like the interface style
  (#161).

## [0.3.18] — 2026-10-12

Detailed staff: the people in the office are painted at twice the detail, like the room. Arrives
inside the game for 0.3.3 and later (on start or from Help → Check for updates…). The Windows
installer `Agent-Tycoon-Setup-0.3.18-x64.exe` is attached for a first install or for 0.3.2 and
older, keeping the office and the settings.

### Changed

- The people are painted at twice the detail (decision 46): one art pixel per scene unit, like
  the room, from one set of wardrobe slots shared with the founder of release 0.5 (skin, hair
  style and colour, top, bottom, shoes, glasses, headwear, accessory;
  `packages/shared/src/wardrobe.ts`). An employee's look and role map onto the slots, so saves
  do not change. Faces with light and shadow, moods on the brows and mouth, clothes by role, a
  four-step walk with the arms in time (`scene/art/figure.ts`, `scene/art/people.ts`). Parts
  bake once per look, and the atlas batches its uploads (`Atlas.flush`) (#154).

## [0.3.17] — 2026-10-12

The founder speaks: the assistant becomes the owner's own character in the office, with
decision buttons under its lines, quick questions and a «Character» window. Arrives inside the
game for 0.3.3 and later (on start or from Help → Check for updates…). The Windows installer
`Agent-Tycoon-Setup-0.3.17-x64.exe` is attached for a first install or for 0.3.2 and older,
keeping the office and the settings.

### Added

- The founder (milestone 26 «The founder speaks», decision 47): the owner's own character in
  the office, which took over from the assistant of milestone 18. `World.founder` {name,
  persona {manner `business` / `friendly` / `bold` / `mentor` / `custom` with its text ≤300,
  address `informal` / `formal`, reportAll, remind, brain `haiku` / `sonnet`}, conversation
  {messages, busy}} and `stats.founder`; save version 19 with a migration from the assistant
  (its name, its lines with their template keys and the spend in its budget lines, its
  spending); protocol 16: `founder_say`
  {text} and `set_founder` {name?, persona?} replace `assistant_say` and `name_assistant`
  (`packages/shared/src/sim/founder.ts`). The founder reminds once of an item that has waited
  for the owner a quarter of an hour (`FOUNDER_REMIND_MS`) and, when asked to report
  everything, tells of the owner's finished tasks, failed checks and agents' errors
  (`founder_report.*`; the browser without the server reports its demo's finished tasks the
  same way). An announcement of an agent's question quotes the question itself, since the
  answers are offered as buttons under it. Its brain is told who it is (the name, the manner,
  «ты» or «вы») and runs on the persona's model. (#157)
- The conversation window (`FounderPanel`, key A) replaces the assistant panel: who the
  founder is and where it stands (answering, by the agent whose work waits, at its desk);
  action cards under its line about what waits (approve the plan, accept the work, answer
  with one of the agent's options, retry, open the PR, seen, check now); quick chips over the
  box; the «Character» dialog (`FounderPersonaDialog`, built of the kit) with the name, the
  manner, the address, the habits and the brain; a founder name field on the start screen.
  Template lines come in the manner's wording (`founder_manner.<manner>.*`), falling back to
  the informal pack (`founder_address.informal.*`) and the plain line (`tFounderLine`). (#157)

### Changed

- The i18n keys `assistant.*` are `founder.*`; `chat.*`, `persona.*`, `founder_manner.*`,
  `founder_address.*` and `founder_report.*` are new; `topbar.costFounder` and
  `stats.founderCost` name the founder's line of spending. The palette's last group is «Сказать
  фаундеру» / «Tell the founder». (#157)
- The events a command produced in the same tick (an accepted work, an approved plan) reach
  the founder's reports along with the agents' own. (#157)

## [0.3.16] — 2026-10-12

The office is lit by the real time of day. Arrives inside the game for 0.3.3 and later (on
start or from Help → Check for updates…). The Windows installer
`Agent-Tycoon-Setup-0.3.16-x64.exe` is attached for a first install or for 0.3.2 and older,
keeping the office and the settings.

### Changed

- The office's light follows the computer's clock instead of the game clock (decision 44): a
  light map over the room holds the light of the hour (ambient colour, the sky's glow before
  the windows, lamps and screens at night), and the sun's patches fall from each pane to the
  floor, in through the left wall in the morning and the right wall in the evening, long and
  golden when low. The view out of each window is painted for the hour: sky, clouds, stars,
  and trees, a street or a city whose windows light up after dark. The old night tint, lamp
  ellipses and sky tint are gone (#149).

## [0.3.15] — 2026-10-12

A steadier assistant and an office painted at twice the detail. Arrives inside the game for
0.3.3 and later (on start or from Help → Check for updates…). The Windows installer
`Agent-Tycoon-Setup-0.3.15-x64.exe` is attached for a first install or for 0.3.2 and older,
keeping the office and the settings.

### Changed

- The office room and furniture are painted at twice the detail (decision 43): one art pixel
  per scene unit instead of two, painted in code with shaded materials, soft contact shadows,
  walls with thickness, windows and the door in their openings, and planks, tiles or concrete
  on the floor; the people come in a later step (#147).

### Fixed

- The assistant answered «Не смог ответить» / «I could not answer that» after it had already
  done what the owner asked (a task given to the agents), inviting the owner to ask again and
  do it twice. When its model finds no words after acting, it now says it already did some of
  what was asked and to check the feed and the queue before asking again (`assistant.did_silent`); when Claude declines (stop reason `refusal`) it says so
  (`assistant.declined`). The server logs why an answer failed (no words, a refusal and its
  category, or the API error), which it did not before (#148).
- The assistant failed often with «Не смог ответить», and nobody could tell why: the desktop
  game's server log is not visible. An answer that failed and changed nothing is now asked
  once more; the model also sees the assistant's own template lines (an announced plan, a
  status), so a «да» to its question has its context; and the failed line says what went
  wrong (`assistant.failed_why`, `assistant.failed_detail`: an empty answer, too many steps,
  a service error, or Claude Code not starting, with the error itself and the end of Claude
  Code's stderr) (#151).
- A bare «задача …» / «task …» no longer creates a task: «задача в бэклоге, бери в работу»
  went in as a new task by that title. A new task takes «новая задача: …» or «задача: …» (#151).

## [0.3.14] — 2026-10-12

The game's server obeys only its own window, the daily limit on the subscription counts
tokens, and a planned task's summary is plain words again. Arrives inside the game for 0.3.3
and later (on start or from Help → Check for updates…). The Windows installer
`Agent-Tycoon-Setup-0.3.14-x64.exe` is attached for a first install or for 0.3.2 and older,
keeping the office and the settings.

### Security

- The game's server answers only clients that carry its access token, on this computer too, so
  no other program, an agent's command included, can hand the agents work or change the
  settings (milestone 20 «Lock», decision 38). The desktop app makes a new token on every start
  and opens its window with it; a server started by hand keeps one in `DATA_DIR/secrets.json`
  and prints the address that signs a browser in (`pnpm dev`: the Vite page's). The page keeps
  the token in its own origin's `localStorage` and sends it as `Authorization: Bearer` (the
  WebSocket as `?token=`); the server no longer sets a cookie, which would reach every port on
  the host, also when listening beyond this computer. The page's files and a task's result
  (`/result/…`) open without it. The desktop and bundle smoke tests check that the window is
  signed in and that a request without the token is refused (#142).

### Fixed

- On the Claude subscription the daily dollar limit held nothing: no money is charged there, so
  today's spend stays at zero (decision 40). Now only the token limit counts on the subscription
  (`usdLimitApplies`): Settings → «Бюджет» / «Budget» shows only «Дневной лимит токенов» /
  «Daily token limit» with a line saying why, the top bar and the statistics' «Расходы» /
  «Spending» count today's tokens against it (no dollar limit line), and
  the assistant's «бюджет» / «budget» answers in tokens and sets no dollar limit, by quick
  command or through its model. A dollar limit already set is kept and holds again with an API
  key; a pause it caused under the old rules ends by itself (#136).
- A planned task's «Итог» / «Summary» and its plan card showed the PM's raw JSON answer
  (`{"subtasks":[…]}`): under an output schema the run's result text is that JSON, and it was
  taken as the PM's summary. The plan schema now asks the PM for a one- or two-sentence
  `summary`, which becomes the plan's and then the task's summary; the SDK runner no longer
  takes a structured run's result text as its summary (#144).

## [0.3.13] — 2026-10-11

Connecting real agents without a terminal: the «Готовность» / «Readiness» screen (milestone
23 of 0.4). Arrives inside the game for 0.3.3 and later (on start or from Help → Check for
updates…). The Windows installer `Agent-Tycoon-Setup-0.3.13-x64.exe` is attached for a first
install or for 0.3.2 and older, keeping the office and the settings.

### Added

- The «Готовность» / «Readiness» screen (milestone 23, decision 41) connects real agents
  without a terminal: Git, the Claude sign-in, the project folder and, optionally, GitHub, each
  with what is wrong and the fix beside it. «Создать песочницу» makes a sandbox repository with
  a first commit in the data folder; a folder from the desktop's system picker (or a typed
  path) is prepared with Git and a first commit after the owner's yes; «Войти в Claude» runs
  the bundled Claude Code's browser sign-in and «Войти в GitHub» the GitHub CLI's device code.
  It opens from the start screen, by itself when something broke, from the limit banner, from
  Settings → Agents and from the desktop's Agents → Choose project folder. Server:
  `GET /api/readiness` and its `POST` actions; no World or protocol change (#140).

## [0.3.12] — 2026-10-11

Major releases and their updates in the version history, and a roadmap. Arrives inside the
game for 0.3.3 and later (on start or from Help → Check for updates…). The Windows installer
`Agent-Tycoon-Setup-0.3.12-x64.exe` is attached for a first install or for 0.3.2 and older,
keeping the office and the settings.

### Changed

- «История версий» / «Version history» groups the versions by major release (decision 39):
  each major release («0.3 · Начальник» / «0.3 · Boss», 0.2, 0.1) heads its group with its
  updates under it; a release's page is marked «Крупный релиз» / «Major release» and lists its
  updates, and an update's page names its release. «Что нового» / «What's new» says whether a
  major release or an update arrived (#138).

### Added

- `docs/roadmap.ru.md`: the major releases 0.1–0.6 with their goals, milestones and state, and
  the versioning rule; linked from SPEC section 10 (#138).

## [0.3.11] — 2026-10-11

New statistics with interactive charts, the game's own drop-downs and windows that keep their
height. Arrives inside the game for 0.3.3 and later (on start or from Help → Check for
updates…). The Windows installer `Agent-Tycoon-Setup-0.3.11-x64.exe` is attached for a first
install or for 0.3.2 and older, keeping the office and the settings.

### Changed

- Every drop-down is the game's own (decision 36): language, role, effort, sign-in and the
  rest open a list drawn in the game's style that reads well in both themes and works with the
  mouse or the keyboard, typeahead included. The kit gains `Select`; a test fails on a new
  native `<select>` (#133).
- Windows keep their height instead of growing with their content: «История версий» /
  «Version history» lists the versions on the left and one version's notes on the right; «Пока
  вас не было» / «While you were away» moves onto the kit `Dialog`; «Что нового» / «What's
  new», the popover and the sound menu are capped at the window's height and scroll. The kit
  `Dialog` gains `height="fixed"` and `split` (#133).
- The statistics dialog is split into tabs (decision 37): «Обзор» / «Overview», «Работа» /
  «Work», «Расходы» / «Spending» on a repository or «Релизы» / «Releases» in the demo, and
  «Команда» / «Team». Every chart shows a point's numbers on hover, on focus and with the
  arrow keys, and a button turns it into a table; each kind of data has its icon and colour
  (`--viz-1` … `--viz-4`). New on a repository: runs and money by calendar day against the
  daily limit (7, 30 or 90 days), the token mix, the money by role with the assistant and
  «Прочее» / «Other», the costliest tasks, the code changed, the checks passed and failed,
  each agent's numbers folded in hire order. The kit gains `StatTile`, `ChartCard`,
  `ColumnChart`, `BarList`, `ShareBar` and `Segmented` (#134).

## [0.3.10] — 2026-10-11

Switches for every on/off setting, and the graphics quality in Settings → Look. Arrives inside
the game for 0.3.3 and later (on start or from Help → Check for updates…). The Windows
installer `Agent-Tycoon-Setup-0.3.10-x64.exe` is attached for a first install or for 0.3.2 and
older, keeping the office and the settings.

### Changed

- Every on/off setting is a switch instead of a checkbox (decision 35): the name and what it
  does on the left, the switch on the right, the whole row clickable. That covers the
  settings' «Код и ревью» / «Code and review», «Инструменты» / «Tools» and «Вид» / «Look»
  tabs and the sound menu («Звук включён» / «Sound on», the away notifications). The kit gains
  `Switch` (a native checkbox with `role="switch"`) (#131).
- The graphics quality moved from the sound menu to Settings → «Вид» / «Look» as «Качество
  графики» / «Graphics quality» (Auto, Low, Medium, High; with Auto it says which level is in
  effect). The sound menu now holds only the sound and the notifications (#131).

## [0.3.9] — 2026-10-11

Settings in tabs. Arrives inside the game for 0.3.3 and later (on start or from Help → Check
for updates…). The Windows installer `Agent-Tycoon-Setup-0.3.9-x64.exe` is attached for a
first install or for 0.3.2 and older, keeping the office and the settings.

### Changed

- The settings dialog is split into tabs down its side (decision 34): «Агенты» / «Agents»,
  «Бюджет» / «Budget», «Код и ревью» / «Code and review», «Инструменты» / «Tools», «Вид» /
  «Look» and «Игра» / «Game», one subject on screen, each saying what it holds and whether it
  applies at once. The runner and agents at a time are folded under «Дополнительно» / «More
  settings»; each switch says what it does under it. With nothing changed there is one
  «Готово» / «Done» button; a change marks its tab and brings «Сохранить» / «Save», closing
  with changes asks first, and «Новая игра» / «New game» asks in the app's own dialog. «Change
  the budget» opens the «Budget» tab, the mode pill «Agents», the palette's «New game» «Game».
  The kit gains `Tabs` (#129).

## [0.3.8] — 2026-10-11

Hiring, the office and the team each get their own place. Arrives inside the game for 0.3.3
and later (on start or from Help → Check for updates…). The Windows installer
`Agent-Tycoon-Setup-0.3.8-x64.exe` is attached for a first install or for 0.3.2 and older,
keeping the office and the settings.

### Changed

- The «Офис и команда» / «Office and team» dialog is split by job (decision 33). Hiring is its
  own dialog in two steps, role then profile, with model, effort and notes folded; it opens
  from «+ Нанять» / «+ Hire» in the team panel and the command palette, and shows the new
  agent's card once they arrive. The office level in the top bar (and `O`) opens a small panel
  about the office alone: the room, the desks and the progress to the next room. Letting an
  agent go moved to the agent's card and asks first in the app's own dialog. Screens are now
  assembled from a shared kit in `apps/web/src/ui/kit` (dialog, steps, choice cards, folded
  settings, popover, confirmation) (#127).

## [0.3.7] — 2026-10-11

«Что нового» and the version history, and the agents' web page opened in the browser. Arrives
inside the game for 0.3.3 and later (on start or from Help → Check for updates…), and is the
first version to show its notes after the update. The Windows installer
`Agent-Tycoon-Setup-0.3.7-x64.exe` is attached for a first install or for 0.3.2 and older,
keeping the office and the settings.

### Added

- «Открыть результат» / «Open the result» on the review card (and on the branch row of a
  finished task): when the agents' work made or changed a web page, it opens in the browser as
  they committed it, with its styles and pictures, instead of only as code in «Изменения». The
  page runs sandboxed, apart from the office (#124).
- «Что нового» / «What's new»: after an update the game shows once what the new version
  brings, under a narrow banner with the version in big digits; versions skipped since the
  last one seen follow under it. «История версий» / «Version history» lists every version with
  what it brought, each one expandable; it opens from the version at the bottom of the left
  rail, Settings → «О программе» / «About», the command palette and Help → Version history in
  the desktop app. The notes are written for players in `apps/web/src/releaseNotes.ts`, and
  every release adds its entry there (decision 32, #125).

## [0.3.6] — 2026-10-11

Resizable panels, a pixel-art cursor and one icon set. Arrives inside the game for 0.3.3 and
later (on start or from Help → Check for updates…). The Windows installer
`Agent-Tycoon-Setup-0.3.6-x64.exe` is attached for a first install or for 0.3.2 and older,
keeping the office and the settings.

### Added

- The «Команда» / «Team» and «Задачи» / «Tasks» panels get wider or narrower by dragging their
  edge next to the office, and the open «Лента» / «Feed» taller or shorter by its top edge. A
  double click on the edge brings the default size back; the sizes are remembered on this
  computer, and the office always keeps room (#120).
- The mouse cursor is drawn in the office's pixel style: an arrow, a hand over buttons and
  over people in the office, a help mark, a no sign and resize arrows, sharp on high-DPI
  screens, in both looks and themes. Text fields keep the usual text cursor. Settings →
  Look → «Pixel cursor» turns it off for the system cursors (#121).

### Changed

- Every icon of the interface now comes from one open-source set,
  [Tabler Icons](https://tabler.io/icons): the buttons and icon buttons, the arrows on them
  («Открыть офис», «Дальше», «Открыть PR», back in the task card, the feed's expand arrow),
  the marks in the feed, notices, the queue, the task card and the command palette. They are
  the same thin-line icons in «Koala» and «Классический», in both themes; no emoji or text
  arrow is left in the interface. The office scene keeps its pixel art (#122).

## [0.3.5] — 2026-10-11

A fix for the «Очередь» / «Queue» drop-down. Arrives inside the game for 0.3.3 and 0.3.4 (on
start or from Help → Check for updates…). The Windows installer
`Agent-Tycoon-Setup-0.3.5-x64.exe` is attached for a first install or for 0.3.2 and older,
keeping the office and the settings.

### Fixed

- Each item of the queue drop-down reads in one column, as on the review card: what waits, why
  and for how long, then the buttons under the text. A review item's title and reason no
  longer squeeze into a narrow column beside the button. A long list scrolls inside the
  drop-down with its heading kept in view, and in the Koala light theme the heading and the
  pause's title are no longer white on the white menu (#118).

## [0.3.4] — 2026-10-10

A new look, «Koala». The first version that arrives inside the game: 0.3.3 offers it on start
or from Help → Check for updates…. The Windows installer `Agent-Tycoon-Setup-0.3.4-x64.exe`
is attached for a first install or for 0.3.2 and older, keeping the office and the settings.

### Added

- A new look for the whole interface, «Koala», after the free tier of the
  [Koala UI](https://www.koalaui.com) design system: a near-black frame holding the top bar
  and the rail, the docks and the office set into it as one rounded sheet, calm greys with one
  orange accent, pill buttons, segmented tabs, Inter and DM Sans, and Phosphor icons instead of
  the emoji on the buttons. It is the new default; the previous look stays as «Классический» /
  «Classic». Switch on the start screen, in Settings → «Вид интерфейса» / «Look» (next to the
  theme) or from the command palette; the choice is remembered on this computer. Both looks
  work in the dark and the light theme (#115).

### Fixed

- Publishing a release to the updates repository no longer stops at "tag exists locally but
  has not been pushed": the new tag is made on that repository's own branch. A manual run of
  the Windows installer workflow takes a release tag, to publish a release again after such a
  fix (#116).

## [0.3.3] — 2026-10-10

The game now updates itself. The Windows installer `Agent-Tycoon-Setup-0.3.3-x64.exe` is
attached to this release; install it by hand once over 0.3.2 or older, keeping the office and
the settings. Later versions arrive inside the game.

### Added

- The installed game updates itself: on start, and from Help → Check for updates…, it looks
  for a newer version, offers it («Доступна версия X», «Обновить» / «Позже»), downloads it and
  restarts into it, keeping the office and the settings. Help also shows the installed
  version. The version that brings this is still installed by hand once (#113).

## [0.3.2] — 2026-10-10

Fixes found while testing on a real repository. The Windows installer
`Agent-Tycoon-Setup-0.3.2-x64.exe` is attached to this release and installs over 0.3.1 or
0.3.0, keeping the office and the settings.

### Changed

- When agents pause because the Claude sign-in expired or is missing, the pause banner now
  shows what Claude said about it (e.g. "Failed to authenticate: OAuth session expired and
  could not be refreshed"), with keys and tokens cut out, and the hint says exactly what to do:
  run `claude` in a terminal, type `/login`, sign in, then press «Check now». Saves move to
  version 18 (a pause in an older save has no words from Claude) (#110).

### Fixed

- A tester's subtask that only checks the team's work no longer fails with «no changes were
  made» and gets stuck after two tries: a check that found nothing to fix is done when the
  tester says so (a tester who finds defects fixes them, and the fix is reviewed), and the
  tester's report goes into the task's summary for the owner's review. The tester is also told
  which commit the team's work starts from, so it no longer guesses a `main` branch the
  repository may not have (#111).

## [0.3.1] — 2026-10-10

A fix for the owner's review card. The Windows installer `Agent-Tycoon-Setup-0.3.1-x64.exe`
is attached to this release and installs over 0.3.0, keeping the office and the settings.

### Fixed

- The owner's review card in the task panel no longer squeezes its texts and buttons into one
  row (they wrapped word by word and the buttons ran past the edge): it is one column at any
  panel width, with «Accept» and «Send back» side by side, stacked when narrow (#108).
- A passed check line in the review card is green, and the task report keeps a gap between
  each label and its number (#108).
- The Russian testing guide now has separate steps for the installer and for running from the
  code, a sandbox step with nothing to substitute, and the new repository address (#105–#107).

## [0.3.0] — 2026-10-10

«Boss»: the office now waits for your decisions instead of guessing. Plans wait for your
approval, finished work waits for your review, agents ask when they cannot decide, and a
summary greets you when you come back. You can talk to the office in plain words, and sign
in with an API key pasted in the settings. The assistant is called «Помощник» («Assistant»)
until you give it a name in its conversation panel. The Windows installer
`Agent-Tycoon-Setup-0.3.0-x64.exe` is attached to this release.

### Added

- The interface for all of the above (stream B): the needs-you queue with questions, plans
  and reviews; the plan card; the review card with comments on diff lines and the check's
  result; the agent's question with answer buttons; «While you were away» and the task's
  «Report» tab; the conversation with the assistant (Ctrl+K or the A key); the API key field
  in the settings.

- Needs-you list (milestone 12): `attentionItems` in the shared package is the one list of what
  waits for the owner (a pause, stuck work, a pull request to look at), with since when, whose
  work and why, in the order to handle it. Tasks record `waiting`; the new command
  `dismiss_attention` takes a seen pull request off the list. Save version 11, protocol
  version 10. The desktop app may now show system notifications.
- Track record and status (milestone 16): on a repository each agent keeps `record` (tasks
  accepted and accepted the first time, reworks with QA's last notes, failures, reviews) and
  `agentStatus` says what holds its work up (waiting for you, stuck, redoing work), in place of
  levels and mood. Save version 12; older saves start every record at zero.
- Plan approval (milestone 13): on a repository the PM's plan waits for you before any work
  starts, with each subtask's role and a cost estimate from this office's past work. The new
  commands `approve_plan` (as it is or edited) and `reject_plan` (with a reason the PM plans
  again with); the setting `autoApprovePlans` starts plans at once. Save version 13, protocol
  version 11.
- Checks and the owner's review (milestone 14): on a repository every attempt is checked with
  the repository's own command (found in `package.json` and the like, or set in the settings);
  red work goes back to the agent who wrote it with the output, and nothing reaches QA or you
  while it is red. Finished work then waits for your review: `accept_work` ships it,
  `request_changes` sends comments on lines of the diff back to the agents who wrote those
  files. The setting `autoAccept` ships without asking. Save version 14, protocol version 12.
- The agent asks (milestone 15): agents get an `ask_owner` tool and ask instead of guessing
  when they cannot go on without your decision. The run stops there, the question (with
  suggested answers) goes on the needs-you list, and the task waits for as long as it takes;
  `answer_question` sends the agent back to work with your answer, in the same session when it
  can. Save version 15, protocol version 13.
- The assistant (milestone 18): talk to the office in plain words with `assistant_say`.
  Frequent requests (pause, status, a task's state, what waits, the budget, approve the only
  plan, accept the only finished work, a new task) are answered at once with no model; the
  rest goes to a light Claude session that may use the office's commands and nothing else.
  It announces what starts waiting for you, and its spend is a separate line in the budget.
  `name_assistant` names it. Save version 16, protocol version 14.
- Signing in with an API key (milestone 19, decision 25): in `apiKey` mode the key can now be
  pasted in the settings (`set_api_key`) instead of set in the server's environment, which
  still wins. It is kept in `secrets.json` in the data folder, readable by you only (on
  Windows, through your profile folder), and never goes into the world, saves, exports or the
  clients, and agents may not open it; `settings.apiKeySource` says where the key comes from.
  A pasted key reaches the next run at once and ends a sign-in pause. Save version 17,
  protocol version 15.
- While you were away (milestone 17): `awaySummary` says what happened since your last visit
  (what finished, what went wrong or came back, what waits for you, what it cost) and
  `taskReport` tells one task's story (subtasks and their authors, reworks and why, checks,
  cost, time, links), both read from the office's own logs with no model call.

### Changed

- On a repository agents no longer earn XP or levels, their mood does not move (not even when a
  colleague is fired), and their actions no longer turn into design / tech / bug points
  (decision 22). The demo keeps all of them.
- Specification: decisions 21–25 from the market research of 2026-10-09: version 0.3
  «Boss» (the management loop) before voice, honest indicators instead of levels and mood on a
  repository, the voice assistant's own name, a local free voice by default, and asking
  Anthropic about subscription sign-in before a wide public release.

### Fixed

- On a repository the `speed` command is refused (`real_time`): it also unpaused the office,
  so a speed change could restart paid agent work the owner had paused.
  A repository's clock runs at ×1 even when a demo or an imported save left it at ×2 or ×4.
- The owner's answer to an agent is kept when the resumed run fails partway, so the next
  attempt is told it again instead of guessing or asking once more.
- Finished work waiting for review no longer says «the check is green» when no check ran.
- Turning on «start plans without my approval» also starts the plans already waiting.
- After a restart, a PM or QA whose question waits for the owner still shows as waiting.
- A finished task's cost is no longer counted twice on its card and in the task list; review
  comments land on the right diff line; task numbers show on rows and cards; the review card
  no longer says the check passed when none ran; a subtask stops saying it waits for you once
  you answered (stream B).
- The demo's needs-you note and the pull-request item say what really happens.

## [0.2.1] — 2026-10-08

The first release with a Windows installer: `Agent-Tycoon-Setup-0.2.1-x64.exe` is attached
to this release.

### Added

- Release tags from CI: once a new version reaches `main`, the `Release` workflow tags
  `v<version>` on the commit that set it and opens a GitHub release with its CHANGELOG
  section. The tag `v0.2.0` is created this way.
- Windows installer (milestone 11, decision 19): an unsigned NSIS installer for 64-bit
  Windows, built by the new `windows-installer` workflow on demand, for packaging pull
  requests and for every release (`Release` calls it and attaches the `.exe` to the GitHub
  release), and uploaded as a workflow artifact. It installs per user into
  `%LOCALAPPDATA%\Programs\agent-tycoon` with desktop and Start menu shortcuts; the installed
  app keeps its data in `%APPDATA%\Agent Tycoon`. SmartScreen warns about an unknown
  publisher: "More info" → "Run anyway". The installed shell runs a server bundle (the root build
  now makes `apps/server/dist/index.mjs` with esbuild) and the office from its
  `resources` folder, with the Agent SDK's Claude Code binary next to the bundle; a clone's
  `pnpm desktop` is unchanged. CI's check job now starts the bundle and checks `/api/health`.
  The Russian testing guide gains an installer route.

### Changed

- Settings: a refused new game is explained under its button, and the dialog's controls are
  disabled while a new game is pending
  ([#71](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/71)).
- Loading a save into an office on a repository: the confirmation says that a demo save
  starts fresh there
  ([#76](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/76)).
- Contributing: Codex is asked for another review round only after a P0 or P1 finding, and
  each round's fixes go in one commit (decision 20,
  [#74](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/74)).

## [0.2.0] — 2026-10-08

Version 0.2 (milestones 5 to 11). The orchestration has its own package behind a delta
protocol and versioned saves. The interface is new: the office in the centre with docked
panels. Only honest mechanics remain, with no game economy. The office scene is faster and
has new art. Stabilization added save export and import, a pass on robustness and a testing
guide. Saves from 0.1.0 are migrated on load.

### Added

- A step-by-step testing guide in Russian for non-programmers
  ([docs/testing-guide.ru.md](docs/testing-guide.ru.md)): installing, the demo, the test mode
  with the fake runner, real agents on the Claude subscription, saves, the desktop app and what
  to send when something breaks.
- Save files of every version (milestone 11): a world written by a build of each save
  version from 1 to 10 in `packages/shared/test/fixtures/saves/`, each migrated to the
  current version and run in a test.
- Russian and English throughout (milestone 11): the Electron menu and dialogs follow the
  office's language; a test fails on interface text that bypasses the translations and on
  Russian strings left in English.

- Delta protocol ([#11](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/11)):
  `tick` carries a patch from the previous revision instead of the whole world, `resync`
  recovers a missed revision, `PROTOCOL_VERSION` on `/api/health`.
- Workspace ids and versioned saves
  ([#12](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/12)):
  `World.workspaceId`/`ownerId`, `WORLD_VERSION` with ordered migrations, the `WorldStore`
  interface with a SQLite implementation that upgrades its schema; newer saves are set aside,
  never overwritten.
- `@agent-tycoon/core` ([#14](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/14)):
  the orchestration moved out of the server into its own package behind the
  `WorkspaceProvider` / `AgentExecutor` contract.
- Usage accounting ([#16](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/16)):
  tokens, price estimate, turns and run counts per task, per agent, for the company and per
  calendar day (`World.stats.usage`, `World.stats.daily`); save version 3.
- Task details for the UI ([#18](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/18)):
  the files a task's runs changed, the unified diff of its commits (cut at 200 KB) and the
  status of its pull request's checks (`Task.files`, `Task.diff`, `Task.ci`); save version 4.
- Milestone 8 «Performance and scene»
  ([#15](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/15)): a
  runtime sprite atlas (the office is drawn in 2–3 draw calls), render-on-demand with an
  idle frame rate, quality tiers (auto by hardware, or chosen in the 🔊 menu), culling and
  pooled effects, and a performance budget checked in CI.
- Milestone 9 «Office life and studio»
  ([#24](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/24)): three
  offices (garage, office, studio with a meeting room, a lab and a kitchen) laid out from the
  office level and the team size, with a door new hires walk in through and leavers walk out
  of, a fade-out move when the office changes; idle pastimes (cooler, shelf, window, lounge,
  phone, stretch, chat, nap), game events shown over the agent or the whiteboard, speech
  bubbles kept apart, the sky in the windows, a door sound.
- Milestone 10 «Art», pixel art
  ([#31](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/31),
  [#32](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/32)): the
  atlas bakes the office at one texel per art pixel with hard edges, and the cast is
  redrawn as pixel-art paper dolls with frame poses, role badges and hats, four hair
  styles and mood faces; textures held halve. Furniture gets one-pixel outlines and every
  line is one art pixel wide. Effects and speech bubbles are pixel art too, and everything
  moves on the art-pixel grid.

- Daily budget (milestone 7, honest mechanics): `World.budget` with a cap per UTC day in money
  at API rates and/or in tokens, the `set_budget` command, and a `budget` limit pause until
  midnight UTC once today's usage reaches a cap; save version 5.

- `new_game` command: a fresh company in the same workspace with the same settings; the
  server stops the agents and removes their worktrees first. `PROTOCOL_VERSION` 3.

- Save files (milestone 11): `GET /api/save` downloads the world as a file and
  `POST /api/save` loads one of any earlier version in its place, keeping this
  installation's settings, budget, today's spend and repository; the replaced world is
  backed up first (the latest 10 per workspace; SQLite schema version 3). A file is checked
  part by part and run on a copy before anything stops, and a failure after the agents stop
  keeps the old office running. The browser office does the same locally.
  `exportSave`/`importSave` on both web backends and in the store, for the settings dialog's
  buttons.

### Removed

- Random office events and their modifiers, salaries and payday, agent energy (milestone 7,
  decision 16): coffee breaks stay as idle office life and never take anyone off a task; the
  signing bonus now depends only on the candidate's level; save version 6 drops the old fields
  and their entries in the event log; `PROTOCOL_VERSION` 4.
- The game economy (milestone 7, decision 16): money, research points, reputation, release
  revenue, signing bonuses, buying office levels (`upgrade_office`) and buying skills
  (`train`). Releases are scored from what the project produced, with no luck; the office
  grows by itself with the team and finished tasks; hiring is free. The office card no longer
  pauses the office, so real agents keep working when it grows; the weekly chart shows the
  tasks finished in each week. Save version 7, `PROTOCOL_VERSION` 5.

### Fixed

- gh never waits on a prompt or checks for its own updates (`GH_PROMPT_DISABLED`,
  `GH_NO_UPDATE_NOTIFIER`); a server test no longer runs the real gh.
- A new game keeps the company it replaces in the server's backups, as loading a save does,
  and is refused with its own message (`backup_failed`) when that copy cannot be written.
- Changing the repository or the runner, a new game and loading a save no longer keep every
  command refused as busy for minutes while a push or `gh` finishes: the agents get 15
  seconds to stop.
- The checks of a pull request are looked at less and less often while nothing is reported,
  and not at all after a day, instead of every two minutes for good in a repository without
  CI. Finishing a task no longer waits for a free agent slot.
- An agent's summary that starts with `PR: ` no longer shows a "PR opened" toast with its own
  link: only the link the server opened counts.
- The earliest saves, which had no settings, load again.
- Browser office (milestone 11): once it has gone local it keeps looking for the server and
  moves to it when it answers; a stale tick asks for one snapshot, not one per tick; a
  command is answered with a patch instead of a copy of the whole world; a full or blocked
  browser storage is reported once (`storage_full`), and a save is not loaded when the office
  it replaces cannot be kept (`save_no_room`).
- `AGENT_TYCOON_MAX_BUDGET_USD` and `AGENT_TYCOON_MAX_PARALLEL` are brought into the same
  bounds the settings dialog accepts ($0.5–1000, 1–8); `0` no longer turns silently into the
  default, and a value above the bound no longer blocks saving the dialog. `configure` refuses
  the same values outside these bounds; `PROTOCOL_VERSION` 9.
- Real tasks no longer hang when their role and its stand-ins were fired: anyone free takes
  them, as in the demo (M11 review).
- Cancelling every subtask removes the task they were split from instead of leaving it in
  progress for good; cancelling takes the earned points out of the project.
- A world saved in a repository and started without one gets demo work again.
- Trimming old finished tasks keeps the finished subtasks of a task still open, and removes a
  task with its subtasks.
- The task card shows the files of each finished subtask while the rest still run.
- A server test that counted ticks instead of waiting for the work was flaky under load.
- Real mode no longer releases every finished task: the release dialog with a game score
  (about 3/10 for a correct task) no longer appears; the repository's project waits for the
  next task instead (M11 review P0-1).
- Agents write their summaries, and so the commit messages and PR descriptions, in the
  language of the task instead of always in Russian. The scripted test runner does the same
  and says nothing more once its job is stopped.
- Agents can no longer get code run by the server or by the person's own git: every git and
  gh process the server starts turns hooks, fsmonitor, signing and external diff drivers
  off, and commits and pushes skip hooks. Risky git settings and hooks an agent changed are
  put back after its run and again before the server commits or pushes, including those hidden
  in per-worktree `config.worktree` files; the person's own other `.git/config` edits stay.
  The server refuses to commit or push in a worktree whose link to the repository an agent
  rewrote, and runs its own git there on the git directories pinned when the worktree opened.
- Removing a task's branch removes the worktree of exactly that branch, not of one whose name
  starts the same. Agents get only the commit identity of git's environment
  variables.
- Listening beyond loopback (`HOST`) requires `AGENT_TYCOON_TOKEN`; without it anyone on the
  network could hand the agents work. Opening `/?token=` signs in with a cookie and drops the
  token from the address and the log. Pages on other loopback ports can no longer use the
  server unless listed in `AGENT_TYCOON_ALLOWED_ORIGINS`.
- A QA review that ends without a verdict no longer counts as approval: it is a failed review,
  retried like one, and a task accepted after repeated failures says so in its notes.
- The server's check of a request's `Origin` and `Host` can no longer be walked around with
  an encoded path: `/%61pi/tasks` and `/%77s` reached the API and the WebSocket unchecked,
  so any web page could hand the agents a task. Every request is checked now.
- A new game no longer lifts the daily budget for the rest of the day: today's spend and an
  agent pause in force carry over to the new company (`carryLimits`).
- `new_game` always gives the new world a different seed: the check now compares the 32-bit
  form the world stores, so a replacement within the same millisecond is still detected.
- `new_game` keeps the office's daily budget, as the protocol promises; before, starting over
  lifted the limits and left real agents uncapped.

### Changed

- A demo office that has never had a real run starts fresh whenever it moves onto a repository
  (decision 18), including a demo save loaded into an office on a repository: finished
  demo tasks, the counters, the releases and the agents' levels, XP, mood and skills are reset,
  and the office goes back to the size the team needs; names, profiles, knowledge, open user
  tasks and real spending stay. An office that has had real runs keeps everything.
- Research is tools (milestone 7, decision 16): `research` switches web search and web fetch
  for the agents (`settings.agents.tools`, both on by default); a tool switched off is left
  out of every run. `SPEC.md` section 4 now describes the game around the four honest
  mechanics. Save version 10, `PROTOCOL_VERSION` 8.
- Training is knowledge (milestone 7, decision 16): `train` teaches an agent a titled note and
  `forget` removes one (up to 10 per agent); in real mode the notes go into every run of that
  agent. Skill numbers grow only with experience. Save version 9, `PROTOCOL_VERSION` 7.
- Hiring is an agent profile (milestone 7, decision 16): `hire` takes a role and an optional
  name, model, effort and notes instead of a candidate; the new `set_profile` command changes
  an agent's model, effort and notes; in real mode each agent runs with its own model and
  effort and its notes go into its system prompt. The candidate market is gone; the team is
  capped at 30. Save version 8, `PROTOCOL_VERSION` 6.
- A team bigger than the studio's fifteen desks sits in a hall below its rooms: five desks a
  row, a window by every row, the kitchen walled off. Thirty people fit a 16×24 studio, which
  stays whole on screen (was 16×30, three desks a row).
- Repository documentation is English: `SPEC.md`, `README.md`, `CONTRIBUTING.md`,
  `docs/ARCHITECTURE.md`, this changelog and the issue and PR templates.
- `SPEC.md` records decisions 13–16 (PixiJS with performance budgets, open source → SaaS
  architecture, UI direction, honest game mechanics) and the version 0.2 plan in three
  streams.

## [0.1.0] — 2026-10-07

The first playable version: milestones 1–4 plus the review and subscription work.

### Added

- Milestone 1 ([#1](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/1)):
  pnpm monorepo, isometric office with animated agents, basic UI, deterministic simulation,
  SQLite persistence, CI.
- Milestone 2 ([#2](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/2)):
  real orchestration with the Claude Agent SDK — tasks → agents → git worktree → branches and
  PRs; agent actions mirrored in the office.
- Milestone 3 ([#3](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/3)):
  game systems — XP and levels, office upgrades, hiring, training, random events, statistics.
- Milestone 4 ([#4](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/4)):
  polish — synthesized sound, onboarding and tour, zoom and camera, day/night, the Electron
  wrapper.
- Requirements review ([#5](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/5)):
  the ⚙ settings dialog and the Electron Agents menu apply without a restart, PR link and
  branch on the task card, a "Retry" button for stuck tasks, a localized agent log.
- Specification ([#8](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/8)):
  a single `SPEC.md` as the source of truth; review reports in `docs/reviews/2026-10-07`.
- Claude subscription ([#9](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/9)):
  agents sign in through the Claude Code login by default (the API key is not passed), pause
  on the 5-hour and weekly limits and on paid extra usage, resume the interrupted session
  after the reset, a limit banner and a usage indicator in the HUD.

### Fixed

- Bug review ([#6](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/6)):
  24 reproduced bugs fixed, each with a regression test.
- Code-quality review ([#7](https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/pull/7)):
  Origin/Host checks on the API and WebSocket, agents confined to their worktree and a minimal
  environment, safe worktree removal, the orchestrator never crashes the process, PixiJS
  leaks, a single Electron instance, strict lint, an Electron smoke test in CI.

[Unreleased]: https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/compare/v0.2.1...HEAD
[0.2.1]: https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/releases/tag/v0.2.1
[0.2.0]: https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/releases/tag/v0.2.0
[0.1.0]: https://github.com/Makkov-design/AI-Harness-Game-Dev-Tycoon-Style-/commits/main
