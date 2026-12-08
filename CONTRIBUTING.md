# Contributing to Agent Tycoon

Thanks for helping. This page covers the development setup, the checks every change must
pass, and the conventions for branches, PRs and commits. The product itself (vision,
decisions, game model, plan) is described in [SPEC.md](SPEC.md); the code is described in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Development setup

- Node **22.13+** (`.nvmrc` says 22; the built-in `node:sqlite` needs no flags) and
  **pnpm 10** (`corepack enable` picks up the version pinned in `package.json`).
- `pnpm install` once; `pnpm dev` starts the server on :8787 and the Vite client on :5173.
- The server reads its settings from the process environment; nothing loads a `.env` file.
  Set them on the command line or export them in your shell, for example
  `AGENT_TYCOON_RUNNER=fake AGENT_TYCOON_REPO=/path/to/repo pnpm dev`
  ([`.env.example`](.env.example) lists every variable with its default). Without
  `AGENT_TYCOON_REPO` the demo simulation runs, so most UI and simulation work needs no Claude
  at all. For orchestration work use `AGENT_TYCOON_RUNNER=fake` with a throwaway git
  repository: the fake runner is a scripted stand-in for the agents.
- The desktop shell: `pnpm desktop`; `pnpm --filter @agent-tycoon/desktop smoke` after
  `pnpm build` checks that the office renders inside Electron. `pnpm build` also bundles the
  server into `apps/server/dist/index.mjs` for the Windows installer;
  `node apps/server/scripts/smoke-bundle.mjs` checks that the bundle starts, and
  `pnpm --filter @agent-tycoon/desktop dist:dir` packages the app for your platform to try
  the installed layout (README, "Windows installer").

## Before you push

Run, in this order, and get all three green:

```bash
pnpm check          # eslint --max-warnings 0 (type-aware) + tsc typecheck + vitest
pnpm format:check   # prettier; fix with `pnpm format`
pnpm build          # every package builds
```

CI (`.github/workflows/ci.yml`) runs the same steps plus the server bundle check and the
Electron smoke test, so a PR that fails locally will fail there too. The Windows installer
(`.github/workflows/windows-installer.yml`) is built on demand, for every release and for
pull requests that change the packaging.

## Branches and pull requests

- One branch per milestone or fix, created from the current `main`. Keep PRs small and merge
  often; rebase on `main` before merging.
- Open the PR as a **draft**, let CI and the Codex review bot run, address the findings, then
  mark it ready. PRs are **squash-merged**, so the PR title becomes the commit subject on
  `main`: make it a plain imperative English sentence.
- **Ask Codex for another round only after a serious finding.** Codex reviews a PR when it is
  marked ready. After fixing a round of its findings, comment `@codex review` again only when
  that round had a P0 or P1 finding, or when the fix changes logic beyond what the findings
  asked for. Fixes for a round of P2 findings only are checked by tests and CI, without a new
  Codex round. Put all fixes for one round in one push and ask once. Codex reviews run on a
  usage limit and their model cannot be chosen (SPEC.md decision 20).
- Fill in the [PR template](.github/pull_request_template.md): what the behaviour was before,
  what it is after, how the change works.
- **A PR that changes behaviour updates `SPEC.md` in the same PR** (game model, orchestration,
  UI, protocol, settings, platform). Update the README when running the project or the
  environment variables change, and add a line under "Unreleased" in
  [CHANGELOG.md](CHANGELOG.md) for anything a user or contributor would notice.
- **Every version has the player's release notes** at the top of
  `apps/web/src/releaseNotes.ts`: a short title, the date and one plain line per change a
  player notices, in Russian and English. A feature PR adds its line to the next version's
  entry (starting it if needed); the release PR checks the entry and sets its date. The game shows them once after the update
  («Что нового») and in its version history; a test fails while the new version has none.
- The version 0.2 work runs in three streams (SPEC.md section 10). Each stream edits only its
  own milestone section of `SPEC.md`; stream A (architecture and mechanics) owns the rest of
  the file.
- Repository documentation, code comments, commit messages and PR text are in English.

## Commit messages

- A plain imperative subject line in English, no prefix or type tag:
  `Keep subscription agents off cloud providers`, `Add a delta protocol for ticks`.
- A body when the subject is not enough: what changed and why, wrapped at about 72
  characters. Reference issues and PRs by number (`#12`).

## Code style

What `pnpm check` enforces, so you can see it coming:

- **TypeScript strict mode** everywhere (`tsconfig.base.json`): `strict`,
  `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`,
  `isolatedModules`, `verbatimModuleSyntax`. Index access can be `undefined`; handle it.
- **`import type`** for types (`@typescript-eslint/consistent-type-imports` plus
  `verbatimModuleSyntax`), ESM only (`"type": "module"` in every package).
- **No floating promises** (`@typescript-eslint/no-floating-promises`,
  `no-misused-promises`): await, return, or `void` a promise on purpose; a dropped promise can
  crash the server or hide a failure.
- **Unused variables are errors**; prefix intentionally unused parameters with `_`.
- React code in `apps/web` follows `react-hooks/rules-of-hooks` and `exhaustive-deps`.
- Formatting is Prettier's (`.prettierrc.json`: single quotes, 110 columns, trailing commas);
  do not hand-format, run `pnpm format`. Markdown tables are formatted by Prettier too.
- The simulation in `packages/shared` is deterministic: no `Math.random`, no `Date.now`; use
  the world's `Rng` and clock so one seed gives one history.
- Keep comments short and about _why_; the code says what.

## Tests

Vitest, run per package with `pnpm test` (or `pnpm -r test`):

| Package           | Where                            | What                                                                                |
| ----------------- | -------------------------------- | ----------------------------------------------------------------------------------- |
| `packages/shared` | `packages/shared/test/*.test.ts` | the deterministic simulation, real-mode rules, regressions                          |
| `apps/server`     | `apps/server/test/*.test.ts`     | the HTTP/WebSocket app, the orchestrator on real git with `FakeAgentRunner`, limits |
| `apps/web`        | `apps/web/test/*.test.{ts,tsx}`  | the store, the scene, UI components (jsdom + Testing Library), i18n parity          |

Conventions: a bug fix comes with a regression test that fails before the fix; orchestrator
tests use a temporary git repository and never a real Claude; the web tests must not depend
on a running server.

## Reporting bugs and proposing features

Use the issue templates in [`.github/ISSUE_TEMPLATE`](.github/ISSUE_TEMPLATE) for bugs and
feature requests. Security concerns about the agent boundary (the `PreToolUse` hook, the
environment allowlist, the Origin/Host checks) must not go to the public tracker, since even
a scenario without exploit code tells an attacker where to look: report them privately through
GitHub's **Report a vulnerability** form on the repository's Security tab, and keep the details
there until a fix is released.
