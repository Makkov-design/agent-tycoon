<p align="center">
  <a href="https://makkov-design.github.io/agent-tycoon/"><img src=".github/assets/banner.png" alt="Agent Tycoon. Real agents. Real commits. An isometric pixel-art office full of AI agents at their desks." width="100%"></a>
</p>

<p align="center">
  <a href="https://github.com/Makkov-design/agent-tycoon/stargazers"><img src="https://img.shields.io/github/stars/Makkov-design/agent-tycoon?style=flat-square&color=f85200&label=stars" alt="GitHub stars"></a>
  <a href="https://github.com/Makkov-Office/agent-tycoon-releases/releases/latest"><img src="https://img.shields.io/github/v/release/Makkov-Office/agent-tycoon-releases?style=flat-square&color=d5e51b&label=latest" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0f0415?style=flat-square" alt="MIT license"></a>
  <a href="https://github.com/Makkov-design/agent-tycoon/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Makkov-design/agent-tycoon/ci.yml?branch=main&style=flat-square&label=checks" alt="Checks on main"></a>
  <a href="#install"><img src="https://img.shields.io/badge/Windows-installer-f85200?style=flat-square" alt="Windows installer"></a>
</p>

<p align="center">
  <b>A tycoon game whose staff are real AI agents.</b><br>
  The people at the desks are Claude Code agents and the project is your own git repository.<br>
  You put a task on the board; the office plans it, builds it, reviews it and hands you a branch and a pull request.
</p>

<p align="center">
  <a href="#install"><b>Download for Windows</b></a> &nbsp;|&nbsp;
  <a href="https://makkov-design.github.io/agent-tycoon/">Website</a> &nbsp;|&nbsp;
  <a href="https://makkov-design.github.io/agent-tycoon/demo/">Play the demo in the browser</a> &nbsp;|&nbsp;
  <a href="#how-it-works">How it works</a> &nbsp;|&nbsp;
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

---

<p align="center"><a href="https://makkov-design.github.io/agent-tycoon/demo/"><img src=".github/assets/office.gif" alt="The studio office in the evening: fifteen agents at their desks, points popping up over the ones who just finished something." width="100%"></a></p>
<p align="center"><sub>The demo studio, recorded from the game. <a href="https://makkov-design.github.io/agent-tycoon/demo/">Play it in the browser</a>, nothing to install.</sub></p>

## Why it exists

Running a team of coding agents usually means a terminal full of logs. Agent Tycoon gives the same work a place you can
look at: an office in the spirit of the tycoon games, where every speech bubble, point and bug mirrors something an
agent really did.

- **It is a real tool.** Each desk is a Claude Code agent (through the Claude Agent SDK). A task ends as commits on its
  own branch, with the diff, the cost in dollars and the full agent log on the task card, and a draft pull request if
  you turn that on.
- **It is a real game.** The office grows from a garage into a studio, people gain experience and levels, releases get
  scored, daylight in the windows follows your clock, and you play a founder you name and dress yourself.
- **It runs on your Claude plan.** Agents sign in with Claude Code and use your Pro or Max limits; when a limit runs
  out they pause and pick up after the reset. An API key works as well.
- **You stay in charge.** Agents cannot push, hard-reset or write outside their task's worktree; pushing a branch and
  opening a draft pull request are switches you turn on. Nothing ships without you.
- **It is yours.** MIT licence, runs on your machine, no account with us.

<p align="center"><img src=".github/assets/app.png" alt="The game window: the team with what each agent is doing on the left, the office with speech bubbles in the middle, the task board with tasks in progress, in review and done on the right." width="100%"></p>
<p align="center"><sub>The whole window: who is doing what, the office, and the board. This is the demo simulation, labelled as such in the top bar.</sub></p>

## How it works

```mermaid
flowchart LR
    A["You: a task in plain words"] --> B["Manager<br/>plans, splits into subtasks"]
    B --> C["Developers and designers<br/>each task in its own git worktree"]
    C --> D{"QA review"}
    D -- "rework" --> C
    D -- "third rejection" --> E["You decide"]
    D -- "approved" --> F["A branch, commits,<br/>optionally a draft PR"]
```

1. **You write the task** on the board. No template.
2. **The manager plans it** and hands the subtasks to the right roles: architect, developer, designer, QA.
3. **The team builds it.** Every task gets a git worktree and a branch `agent-tycoon/<id>-<slug>` in your repository.
4. **QA reviews it.** Rework goes back to the desk; a third rejection comes to you instead of looping.
5. **You get the result**: the branch, the diff, what it cost, and every action the agents took.

The office through one day, by your own clock:

<p align="center"><img src=".github/assets/daylight.png" alt="The same studio at eleven in the morning, a quarter to seven in the evening and eleven at night: daylight, a low sun with lamps coming on, and a dark office lit by monitors." width="100%"></p>

And as the company grows, from the garage to the studio:

<p align="center"><img src=".github/assets/offices.png" alt="Three offices: a garage with five agents, a mid-size office with ten, and a studio with thirty." width="100%"></p>

## Install

**Windows 10 or 11, 64-bit:** download the installer from the
[latest release](https://github.com/Makkov-Office/agent-tycoon-releases/releases/latest) (the `.exe` file) and run it.
It needs no administrator rights and no Node. The installer is not code-signed, so Windows SmartScreen says "Windows
protected your PC": click **More info**, then **Run anyway**. Later versions arrive inside the game.

The demo office works straight away. For real agents you also need [Git for Windows](https://git-scm.com/download/win)
and a Claude sign-in; the «Readiness» screen in the game walks you through both without a terminal
(see [Real agents](#real-agents)).

**macOS and Linux:** there is no installer yet; [run it from source](#run-from-source).

**Just looking:** [the demo runs in your browser](https://makkov-design.github.io/agent-tycoon/demo/).

## Documentation

- **Specification**: vision, decisions, game model, orchestration, known gaps and the milestone plan live in
  [SPEC.md](SPEC.md). A PR that changes behaviour updates it in the same PR.
- **Architecture**: a code-level overview is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- **Contributing**: setup, checks and PR conventions are in [CONTRIBUTING.md](CONTRIBUTING.md); security reports go
  through [SECURITY.md](SECURITY.md).
- **Changes**: [CHANGELOG.md](CHANGELOG.md).
- **Testing guide** (in Russian, for non-programmers): installing, the demo, the test mode and real agents step by
  step, in [docs/testing-guide.ru.md](docs/testing-guide.ru.md).

## Run from source

Prerequisites: **Node 22.13+** (the built-in `node:sqlite` without flags) and **pnpm 10**
(`corepack enable` picks the pinned version up from `package.json`).

```bash
pnpm install
pnpm dev          # server on :8787 and the web client on :5173
```

Open the address the server prints, `Open the office: http://localhost:5173/?token=…`: the
server answers only browsers that have its token (it keeps one in `.data/secrets.json`, so the
browser stays signed in across restarts). Without a repository configured the office runs the
demo simulation. Server data is kept in `.data/`.

Without Vite: `pnpm build && pnpm start` — the server serves the built web client itself and
prints the office's address on :8787 with the token.

### Desktop application

```bash
pnpm install
pnpm desktop        # builds the web client and the shell, then launches Electron
```

From a clone of the repository the shell starts the server from source (TypeScript through
`tsx`) on the Node bundled with Electron, serves the built web client and keeps its data in
the user's data folder. Windows also has an installer (below); there is none for macOS or
Linux yet. Only one instance of the application runs at a time. The **Agents**
menu lets you pick the repository for the agents, switch to the simulation, change the runner,
turn on pushing branches and draft PRs, and restart the server. The menu and the ⚙ settings
dialog inside the office change the same server settings, without a restart.
`pnpm --filter @agent-tycoon/desktop smoke` (after `pnpm build`) launches the app, checks that
the office rendered and quits; CI does the same in the `desktop-smoke` job under `xvfb-run`.

### Windows installer

The [Windows installer workflow](.github/workflows/windows-installer.yml) builds
`Agent-Tycoon-Setup-<version>-x64.exe` (64-bit Windows 10 or 11). Download it from the
[latest release](https://github.com/Makkov-Office/agent-tycoon-releases/releases/latest), or from the
**agent-tycoon-windows-installer** artifact of a run of the "Windows installer" workflow in
the Actions tab (a zip with the `.exe`; maintainers start a run with "Run workflow").

The installer is **not code-signed**, so Windows SmartScreen warns "Windows protected your
PC" with an unknown publisher: click **More info**, then **Run anyway**. It installs for the
current user only, without administrator rights, into `%LOCALAPPDATA%\Programs\agent-tycoon`,
and adds a desktop and a Start menu shortcut. The app carries its own server and the Claude
Code runtime the agents use, so neither Node nor this repository is needed. Real agents still
need [Git for Windows](https://git-scm.com/download/win) and a Claude sign-in (see
[Real agents](#real-agents)).

The installed app keeps its data, the office's save included (`data\agent-tycoon.sqlite`), in
`%APPDATA%\Agent Tycoon` (`C:\Users\<you>\AppData\Roaming\Agent Tycoon`); **Agents → Open
data folder** opens it. Uninstalling (Settings → Apps) leaves that folder in place; delete it
by hand to start from scratch. A clone's `pnpm desktop` uses a folder of its own,
`%APPDATA%\@agent-tycoon\desktop`.

The installed app updates itself. On start, and from **Help → Check for updates…**, it asks
GitHub for a newer release; when there is one it offers it ("Version X is available",
**Update** / **Later**), downloads the installer on **Update** and offers to restart into the
new version now or to install it when the app closes. The office and the settings are kept,
as with installing over by hand. Releases are published for the app to download in the
[Makkov-Office/agent-tycoon-releases](https://github.com/Makkov-Office/agent-tycoon-releases)
repository (the release workflow uploads them there with the `UPDATES_TOKEN` secret). A copy
run from the repository (`pnpm desktop`) is updated with `git pull` instead.

To build the installer yourself on Windows: `pnpm install`, `pnpm build`, then
`pnpm --filter @agent-tycoon/desktop dist:win`; it lands in `apps/desktop/release/`.
`dist:dir` builds an unpacked app for the current platform instead, to try the packaged
layout.

### Useful commands

```bash
pnpm check          # lint + typecheck + tests
pnpm test           # tests only
pnpm build          # build every package
pnpm format         # prettier --write
pnpm format:check   # prettier --check (CI runs this)
```

## Real agents

Agents work on a local git repository and, by default, spend the limits of your Claude
subscription (Pro or Max) rather than money per token. The office's «Readiness» screen
(Settings → Agents, or the real-agents card on the start screen) connects them without a
terminal: it checks Git, signs in to Claude in the browser with the Claude Code that ships
with the Agent SDK, makes a sandbox repository with a first commit in the data folder or
prepares a folder you choose (after your yes), and signs in to GitHub for pull requests. A
Claude Code login made in a terminal (`claude`, then `/login`) works the same.

In subscription mode `ANTHROPIC_API_KEY` and the Bedrock, Vertex and Foundry switches are not
passed to the agents even when set. When a 5-hour or weekly limit runs out, Claude reports
the reset time: the agents pause (a banner over the office, ⌛ in the HUD), fail nothing and
continue from where they stopped after the reset; the pause survives a server restart. Paid
extra usage is never used: seeing it, the agents pause as well. If the Claude Code login has
expired, the agents wait: the banner's "Sign in to Claude" opens the «Readiness» screen, and a
successful sign-in wakes them. Paying with an
API key works as well: "Claude sign-in" → "API key" in the ⚙ dialog and paste the key there
(the server keeps it in `secrets.json` in its data folder, never in saves), or
`AGENT_TYCOON_AUTH=apiKey` with `ANTHROPIC_API_KEY` in the environment, which wins.

Choose the project on the «Readiness» screen, or press ⚙ in the HUD and enter the path to the
repository. The ⚙ dialog
chooses the Claude sign-in (subscription or API key), the runner (Claude Agent SDK or the
test stand-in), the model, the effort, the spending cap per agent run, the number of
concurrent agents, pushing the branch to `origin` and opening a draft PR with `gh` (needs
`gh auth login`). Settings apply without a restart and are saved with the office; changing
the repository or the runner stops the current agents and returns their tasks to the backlog.

Create a task in the "Tasks" panel: the manager writes a plan, the team gets to work, and the
result appears on the branch `agent-tycoon/<id>-<slug>` of the repository. The task card shows
the subtasks, the branch, the PR link, the cost in dollars and the full log of the agents'
actions; a task can be cancelled at any time. If the agents fail a subtask twice, it is marked
stuck and waits for the "Retry" button.

Agents cannot push, `reset --hard`, remove worktrees or escalate privileges: such commands are
blocked by a `PreToolUse` hook, and file tools cannot write outside the worktree. While
agents run, git settings that run programs (hooks path, ssh command, filters and the like)
and the files in `.git/hooks` are watched: what changes is put back after each run, and
changed hooks are renamed with `.agent-tycoon-blocked`. That includes your own changes made
in those minutes, for example installing husky hooks: do that while no agent is working.

Demo without Claude: choose the "test runner" in the settings, or run
`AGENT_TYCOON_RUNNER=fake AGENT_TYCOON_REPO=/path/to/repo pnpm dev`.

## Configuration

Server environment variables (see also [`.env.example`](.env.example)). An agent variable set
at start-up wins over what was saved from the settings dialog:

| Variable                       | Default            | What it does                                                                                  |
| ------------------------------ | ------------------ | --------------------------------------------------------------------------------------------- |
| `PORT`                         | `8787`             | server port                                                                                   |
| `HOST`                         | `127.0.0.1`        | interface to listen on; on loopback only loopback `Host` headers pass                         |
| `AGENT_TYCOON_TOKEN`           | kept in `DATA_DIR` | access token every client needs (open `/?token=…`); the desktop app sets a new one each start |
| `AGENT_TYCOON_ALLOWED_ORIGINS` | —                  | extra page origins allowed to use the server, comma-separated                                 |
| `DATA_DIR`                     | `.data`            | SQLite database and agent worktrees                                                           |
| `WEB_DIR`                      | `apps/web/dist`    | built web app to serve at `/`; an empty string disables static serving                        |
| `AGENT_TYCOON_REPO`            | —                  | path to a git repository; without it the demo simulation runs                                 |
| `AGENT_TYCOON_MODE`            | `auto`             | `auto` / `sim` / `real` (`auto` is `real` when a repository is set)                           |
| `AGENT_TYCOON_RUNNER`          | `sdk`              | `sdk` — real agents, `fake` — scripted stand-in                                               |
| `AGENT_TYCOON_AUTH`            | `subscription`     | `subscription` — Claude Code login, `apiKey` — `ANTHROPIC_API_KEY`                            |
| `AGENT_TYCOON_MODEL`           | `claude-opus-5-5`  | model for the agents                                                                          |
| `AGENT_TYCOON_EFFORT`          | `high`             | `low` / `medium` / `high` / `xhigh` / `max`                                                   |
| `AGENT_TYCOON_MAX_PARALLEL`    | `2`                | how many agents run at the same time (1–8)                                                    |
| `AGENT_TYCOON_MAX_BUDGET_USD`  | `5`                | cap per agent session (an estimate at API prices, $0.5–1000)                                  |
| `AGENT_TYCOON_PUSH`            | `0`                | push finished branches to `origin`                                                            |
| `AGENT_TYCOON_PR`              | `0`                | open a draft PR with `gh` after pushing                                                       |
| `AGENT_TYCOON_DEBUG`           | `0`                | mirror the agents' stderr into the server console                                             |
| `ANTHROPIC_API_KEY`            | —                  | only used with `AGENT_TYCOON_AUTH=apiKey`; wins over a pasted key                             |

Web client (Vite) variables: `VITE_WS_URL` (WebSocket URL; unset uses the dev proxy to the
server) and `VITE_BACKEND=local` (force the in-browser simulation).

## First launch and controls

- **Start screen and the guided first task.** On the first launch the office says in one
  sentence what it is for, labels the demo as a simulation, asks for the company name and the
  language, then walks through the first task over the office: task → agent → code → PR. The
  tour of the interface opens from the "?" button and the walkthrough again from the palette.
- **Camera.** Mouse wheel zooms towards the cursor, drag pans, clicking an employee opens
  their card, double-click glides the camera to them.
- **Hotkeys:** `space` pause, `1` `2` `3` speed, `+` `-` `0` zoom, `F` camera to the selected
  employee, `O` office panel, `M` sound, `H` or `?` tour, `Esc` close.
- **Sound.** Everything is synthesized with Web Audio on the fly, with no audio files: effects
  on events (assignment, done, rework, level up, hiring, release),
  keyboard clatter whose density follows the number of people working, and an unobtrusive
  background tune. Effect and music volume are in the 🔊 menu; the settings are remembered in
  the browser.
- **A living office.** Mood shows on the face;
  the role can be guessed from an accessory (the manager's tie, the designer's beret, the
  developer's headphones, the tester's badge, the architect's pencil). Code scrolls on the
  screens of those working, desk lamps come on in the evening, steam rises over the coffee
  machine, free employees stretch their legs in the lounge.

## Game model

The current rules, in short; the full description and the balance values are in
[SPEC.md](SPEC.md) section 4. Version 0.2 reworks the economy (SPEC decision 16).

- **Roles:** manager (PM), architect, developer, QA, designer. Each has skills (planning,
  architecture, code, tests, design) and mood.
- **Tasks** move backlog → in progress → review → done. The manager assigns tasks by role and
  skill; QA checks and may send a task back when it finds bugs.
- **Points.** Work yields design and tech points, sometimes bugs. The release score depends
  on the points, their balance and the number of bugs; there is no game money.
- **The project** goes through planning → development → review → release. After a release
  four reviewers score what was actually done (quality, scope, balance, overall), and the next
  project starts.
- **Calendar:** 1 real second = 10 game minutes (×1, ×2, ×4, pause). Nobody is paid a
  salary; free employees go for coffee now and then, which never slows work down.
- **The office** grows by itself through three levels (9 → 12 → 15 desks, a cosier coffee
  area) as the team grows and tasks get done. **Hiring:** pick a role, and optionally a
  name, a model, an effort level and notes for the agent; hiring is free; firing returns the
  task to the backlog. **Training:** teach an agent notes it reads before every real task.
  **Research:** decide whether the agents may search the web and read web pages.
  Skills grow with experience.
- **Statistics:** tasks, rework, bugs caught, agent spending, hiring, a weekly tasks chart,
  release history and the best employees.
- **In real mode** everything is the same, but progress, points, bugs, XP and mood come from
  what the agents actually did: a css/svg/ui edit is a design point, other code a tech point,
  a failed command a bug; agent spending counts against the daily budget. A repository project
  is never "released": the result is a branch or a pull request, and when every task is closed
  the project goes back to planning, waiting for the next task.

## Repository layout

```
apps/
  web/        React 19 + TypeScript + Vite; the office scene on PixiJS, state on Zustand,
              i18n (RU/EN), sound on Web Audio
  server/     Node + Fastify 5 + WebSocket; owns the world, runs the simulation, stores it in
              SQLite (node:sqlite), serves the web build, hosts the orchestration core
  desktop/    Electron 39 shell: starts the server and opens the office in a window, Agents menu;
              packaging into the unsigned Windows installer (electron-builder, NSIS)
packages/
  shared/     Domain model, client↔server protocol (zod), balance, deterministic simulation
  core/       Orchestration core: the orchestrator, the SDK and fake runners, the workspace
              contract (git worktrees today), usage limits, prompts
site/               the website (GitHub Pages); the Pages workflow adds the in-browser demo to it
docs/
  ARCHITECTURE.md   code-level overview
  reviews/          review reports (2026-10-07, in Russian)
SPEC.md             product specification (single source of truth)
CONTRIBUTING.md     contributor guide
CHANGELOG.md        release notes
```

Milestones 1–4 (monorepo and office scene, real orchestration, game systems, polish and the
Electron shell) are done; the version 0.2 plan is in [SPEC.md](SPEC.md) section 10.

## License

[MIT](LICENSE).

Agent Tycoon is an independent project and is not affiliated with Anthropic; Claude and Claude Code
are trademarks of Anthropic. The website's fonts (Bungee, Chivo, Silkscreen) are under the SIL Open
Font License 1.1 (`site/fonts/OFL.txt`).

The «Koala» interface style (`apps/web/src/styles/koala.css`) follows the free tier of
[Koala UI](https://www.koalaui.com) (© 2026 Koala UI), whose license allows its use in an end
product but not reselling it or building a competing UI kit from it; that file keeps its notice.
The Inter and DM Sans fonts are under the SIL Open Font License 1.1. The interface icons are
[Tabler Icons](https://tabler.io/icons) under MIT; its notice is in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
