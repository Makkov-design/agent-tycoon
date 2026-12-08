# Architecture

A code-level overview of Agent Tycoon as it is on `main` today. The product view (vision,
decisions, game rules, plan) is in [SPEC.md](../SPEC.md); this page explains how the pieces
fit so you can find your way around the code. The last section lists where milestone 5
takes it.

## Packages

A pnpm workspace (`pnpm-workspace.yaml`: `apps/*`, `packages/*`), ESM throughout, TypeScript
in strict mode from `tsconfig.base.json`.

| Package           | Name                    | Stack                                                                      | Role                                                                                                                                                                                                              |
| ----------------- | ----------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared` | `@agent-tycoon/shared`  | TypeScript, zod                                                            | Domain model (`types.ts`), client↔server protocol (`protocol.ts`), balance tables (`balance.ts`), deterministic RNG and the simulation (`sim/`)                                                                   |
| `packages/core`   | `@agent-tycoon/core`    | TypeScript, `@anthropic-ai/claude-agent-sdk`                               | Orchestration: the task pipeline (`orchestrator.ts`), the SDK and fake runners, usage-limit parsing (`limits.ts`), prompts, the workspace contract and its git-worktree implementation (`workspace.ts`, `git.ts`) |
| `apps/server`     | `@agent-tycoon/server`  | Node 22, Fastify 5, `@fastify/websocket`, `@fastify/static`, `node:sqlite` | Owns the authoritative world, runs the tick loop, persists it, serves the API, the WebSocket and the built web app; hosts the core                                                                                |
| `apps/web`        | `@agent-tycoon/web`     | React 19, Vite, PixiJS 8, Zustand, i18next, Web Audio                      | Renders the world: the isometric scene (`src/scene`), the UI (`src/ui`), the store and the backend connection (`src/state`), RU/EN dictionaries (`src/i18n`)                                                      |
| `apps/desktop`    | `@agent-tycoon/desktop` | Electron 39                                                                | Spawns the server as a child process on Electron's Node, opens the office in a window, exposes the agent settings in the **Agents** menu                                                                          |

`shared` is consumed from source (`"exports": "./src/index.ts"`), so there is no build step
between packages during development.

## The world and the simulation

- `World` (`packages/shared/src/types.ts`) is one JSON-serializable object: agents, tasks,
  project, company, clock, event log, statistics, settings, the limit pause and quota. It has
  a `version: 1` field; `migrateWorld` (`sim/world.ts`) fills in fields older saves lack.
- `stepMinute` (`sim/step.ts`) advances the world by one game minute. It is a pure function
  over the world with a deterministic `Rng` (`rng.ts`): no `Math.random`, no `Date.now`; one
  seed, one history. `Simulator` wraps it and converts wall-clock milliseconds into game
  minutes at the current speed.
- `sim/commands.ts` holds the player commands (`createTask`, `hire`, `fire`,
  `renameCompany`, `setSpeed`, …). Each mutates the world and appends events and effects to a
  `StepResult`; a refused command throws `CommandError` with a code the client translates.
- `sim/real.ts` holds the real-mode rules: the same world, but progress, points, bugs, XP
  and mood are written from what the agents actually did (`assignRealTask`,
  `noteRealProgress`, `submitRealTask`, `finishRealReview`, `spend`, …).
- Events (`GameEvent`) and effects (`Effect`) carry i18n keys and parameters, never
  ready-made strings; the web client localizes them.

## Data flow

```
browser (apps/web)                      server (apps/server)                   agents
──────────────────                      ────────────────────                   ──────
Zustand store  ◄── snapshot/tick ─────  GameHub.tick() every 250 ms
PixiJS scene        over WebSocket        ├─ Simulator.advance(dt)   ─► stepMinute (shared)
React UI                                  ├─ Orchestrator.tick()     ─► starts jobs ─► AgentRunner.run()
   │                                      │     └─ drain(): events + effects      ◄─ AgentEvent stream
   └── ClientMessage (zod) ───────────►   ├─ broadcast {type:'tick', world, events, effects}
       create_task, configure, hire…      └─ Store.saveWorld() every 5 s   ─► SQLite (.data/)
```

1. **`GameHub`** (`apps/server/src/hub.ts`) owns the world. `start()` runs a `setInterval`
   at `TICK_MS` (250 ms). Each `tick()` advances the simulation, lets the orchestrator start
   or finish jobs, merges the orchestrator's events and effects, broadcasts one serialized
   `tick` message to every subscriber and saves every `saveEveryMs` (5 s). A failing tick is
   reported, never fatal.
2. **Commands** arrive as `ClientMessage` (a zod discriminated union in
   `packages/shared/src/protocol.ts`): `create_task`, `cancel_task`, `retry_task`,
   `wake_agents`, `configure`, `hire`, `set_profile`, `train`, `forget`, `research`, `fire`,
   `rename_company`, `set_budget`, `new_game`, `pause`, `resume`, `speed`. `GameHub.handle()`
   applies one synchronously and broadcasts a `snapshot`; `configure` (it checks the
   repository on disk) and `new_game` (it stops the agents first, then replaces the world with one of a different
   seed, continuing the old world's ids) are asynchronous and go through `GameHub.configure()`
   and `GameHub.newGame()`; meanwhile every other command is refused with `busy`.
3. **Server messages** are `snapshot` (the full world), `tick` (the full world plus the
   events and effects since the last tick) and `error` (a code). The web store applies them;
   the scene consumes effects (bubbles, floating points, confetti) once.
4. **HTTP API** (`apps/server/src/app.ts`): `GET /api/health`, `GET /api/world`,
   `POST /api/tasks` (creates a task; body is validated as `create_task`), `GET /api/settings`
   and `POST /api/settings` (the same `configure` the dialog sends; used by the Electron menu),
   `GET /api/save` and `POST /api/save` (the world as a file, and a save file of any earlier
   version in place of the world: `readSave` and `adoptSave` in `packages/shared/src/sim/save.ts`).
   `GET /ws` is the WebSocket. When `WEB_DIR` points at a built client, it is served at `/`
   with an SPA fallback.
5. **Offline mode**: when the WebSocket cannot connect (or `VITE_BACKEND=local`), the web
   client runs the same `Simulator` in the browser (`apps/web/src/state/backend.ts`), so the
   office is always alive.

## Orchestration pipeline

Code: `packages/core/src/`. The `Orchestrator` (`orchestrator.ts`) is created by the hub
when the world is in `real` mode with a repository; the server's `index.ts` builds it through
`agentFactory` so the repository and runner can change at runtime. The orchestrator never
touches git itself: it goes through a `WorkspaceProvider` (`workspace.ts`: repository for
read-only planning, open, remove, clean, hasChanges, head, commit, diffStat, changes (files and
unified diff of a run), checks (pull request status), push, openPullRequest), and `LocalGitWorkspaces`
implements that with the worktree helpers in `git.ts`. Runner plus provider form the
`AgentExecutor` contract, "where agents run"; a hosted deployment supplies its own pair.

1. **Plan.** A user task in the backlog gets a `plan` job: the PM agent runs read-only
   (`READ_ONLY_TOOLS`: Read, Glob, Grep, WebFetch, WebSearch) in the repository itself and
   returns subtasks with roles as structured JSON (`PLAN_SCHEMA` in `prompts.ts`).
2. **Implement.** The task's worktree is opened in `<DATA_DIR>/worktrees` on the branch
   `agent-tycoon/<id>-<slug>` (`git.ts`: `openWorktree`, `createWorktree`). Subtasks run one
   after another as `implement` jobs for an idle agent of the right role (`pickIdleAgent`
   with `ROLE_FALLBACK`), up to `maxParallel` jobs across tasks.
3. **Review.** Each implemented subtask gets a `review` job: QA sees the diff since the
   subtask's base commit, runs tests and returns `REVIEW_SCHEMA` (approve or send back with
   notes). A rejected subtask goes back to implementation with the notes, up to
   `MAX_REVIEW_ROUNDS` times; a rejection after that opens a review dispute for the owner
   (`Task.dispute`, `shared/src/sim/dispute.ts`, decision 55): the subtask waits in review until
   `settle_dispute` accepts it as it is or gives its author another round.
4. **Commit and publish.** An approved subtask is committed (`commitAll`). When all subtasks
   are done, `finalize` pushes the branch (`pushBranch`, if `push`) and opens a draft PR with
   the GitHub CLI (`createPullRequest`, if `openPr`); the branch and PR URL are stored on the
   task.

Around the pipeline:

- **Attempts and retry.** A plan or implementation that fails twice (`MAX_ATTEMPTS`) marks
  the task `blocked`; `retry_task` (`retryTask` in `shared`) resets the counters, which live on
  the task (`Task.attempts`, decision 53) and so survive a restart. QA runs that fail (an SDK or
  budget error, not a rejection) are counted separately, so one failed implementation and one
  failed review never add up to a block; but a review that fails twice accepts the subtask
  without review, with an `accepted without review after repeated failures` line in the task
  log. `cancel_task` aborts the running jobs and drops the worktree.
- **Runs, sessions and recovery** (decision 53, `shared/src/sim/recovery.ts`). The task
  carries its last run (`Task.run`), the session kept for its next run (`Task.session`, with
  what was already booked for it and why it was kept: a limit, a question or the app's stop)
  the commit its work builds on (`Task.base`) and the commit it was last submitted to QA at
  (`Task.submitted`: an attempt that finds HEAD past it, work committed before a stop under the
  check, has something to check and submit; one that leaves HEAD there made no changes). The
  SDK runner emits a `session` event as
  soon as the first message names the session, so the id is on the task before the run ends.
  `shutdown` ends every run as `cancelled` and keeps its session and the worktree's edits;
  `recoverRuns`, run by the hub when a saved world is loaded, ends a run still `running` as
  `lost` (the app crashed under it), keeps its session for the same agent, logs it, and after
  `MAX_LOST_RUNS` lost runs marks the task `blocked`. The next run of a kept session resumes
  it with a continue or a restart prompt; only the session's own agent does.
- **Limits and pause** (`limits.ts`). The SDK runner turns a rate-limit event, an assistant
  error code or the headless result text into an `AgentLimit` (kind + reset time). The
  orchestrator stores it as `World.agentPause`, frees the agent, keeps the worktree edits
  and starts no new jobs until the reset (plus a margin) or a retry interval; `wake_agents`
  ends the pause early. Interrupted sessions are resumed (`AgentJob.resume`), after a restart
  too, and their cost is booked only once.
- **Runners** implement `AgentRunner` (`types.ts`): `run(job, sink, signal)` returns an
  `AgentResult` (`ok`, `summary`, `structured`, `costUsd`, `turns`, `usage?`, `limit?`, `sessionId?`)
  and streams `AgentEvent`s (tool use, tool result, text, thinking, quota, session) to the sink.
  `SdkAgentRunner` (`sdkRunner.ts`) calls `query()` from `@anthropic-ai/claude-agent-sdk`
  with the `claude_code` preset, the chosen model and effort, a per-session budget cap and
  `persistSession: true`. `FakeAgentRunner` (`fakeRunner.ts`) replays a script: tests and demos
  use it, and the orchestrator tests run on a real temporary git repository with it.
- **Mirroring.** Every agent event becomes a speech bubble, a progress step, points
  (design for css/svg/ui edits, tech for other code, a bug for a failed command) and a
  localized line in the task's agent log.
- **Settings** (`AgentSettings` in `shared`): repository, runner, auth, model, effort,
  `maxBudgetUsd`, `maxParallel`, `push`, `openPr`. They are saved in the world; the
  `AGENT_TYCOON_*` environment variables override them at start-up (`config.ts`).

## Persistence

`apps/server/src/store.ts` wraps `node:sqlite` (`DatabaseSync`, WAL mode) with three tables:
`world` (one row, the JSON snapshot), `events` (every `GameEvent`, appended so the history
survives the in-memory log being trimmed) and `world_backup` (a copy of a snapshot that
failed to parse, so a corrupt save never stops the server). The database lives at
`<DATA_DIR>/agent-tycoon.sqlite`; the desktop shell points `DATA_DIR` at the user's data
folder. There is no schema version beyond `World.version` yet.

Agent sessions are not in the database: the SDK persists them under the user's `~/.claude`;
the world only keeps each task's session id (`Task.session`) to resume it.

## Security boundaries

- **Who may talk to the server** (`isTrustedRequest` in `app.ts`). Real-mode agents have full
  tool access, so a random web page must not be able to hand them tasks: a browser `Origin`
  must be the server itself or a loopback page (the Vite dev server), and while the server
  listens on loopback the `Host` header must be a loopback name too (stops DNS rebinding).
  Requests without an `Origin` (curl, scripts, tests) are allowed. Consequence: the dev
  server cannot be opened over a LAN IP without changing `HOST`.
- **What an agent may do** (`sdkRunner.ts`). A `PreToolUse` hook (`checkToolUse`) refuses
  file tools whose target is outside the job's worktree (`isPathInside`) and Bash commands on
  a denylist (`isForbiddenCommand`: push, `reset --hard`, worktree removal, privilege
  escalation and the like). The agent process gets an allowlisted environment (`agentEnv`):
  what a shell, git, node and the Claude runtime need, nothing else. In subscription mode
  `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and the cloud-provider switches are withheld so
  agents never bill per token. This is a best-effort boundary, not a sandbox.
- **Credentials.** The application never asks for or stores Claude subscription tokens;
  signing in is done with the `claude` CLI. An API key, when used, comes from the server's
  environment only.
- **Input.** Every WebSocket and HTTP command is validated with zod before it touches the
  world; the WebSocket payload is capped at 64 KB; validation details stay in the server log
  and clients get codes.

## Where this is going (milestone 5 «Architecture»)

SPEC.md decision 14 prepares the code for open source and a later SaaS. The targets, in the
order they are likely to land:

1. **Core package** (done): the orchestration (pipeline, runners, limits, git worktrees) lives
   in `packages/core` with no dependency on the office, behind the `WorkspaceProvider` and
   `AgentExecutor` contracts, so it can be embedded or hosted on its own.
2. **Event log + delta protocol**: `tick` stops sending the whole world; clients apply events
   and deltas on top of a snapshot, and the event log becomes the source of truth for state.
3. **Workspace and owner ids**: every world, task and agent run belongs to a workspace and an
   owner, which a multi-tenant server needs and a local one simply sets to one value.
4. **Storage interface**: `Store` becomes an interface with the SQLite implementation behind it
   (Postgres later), plus a schema version and migrations.
5. **Runner-location contract**: where an agent runs (this machine, a remote runner) is an
   explicit contract rather than an assumption of the server process; a SaaS cannot use a
   personal subscription, so the contract covers API key and bring-your-own-login.
6. **Protocol version** on every message, and **full token accounting** alongside the dollar
   estimate.
