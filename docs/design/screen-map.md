# Screen map (milestone 6 «Interface»)

Decided 2026-10-07: direction «office in the centre, panels dock to the edges». The clickable
prototype that fixed the layout lives in the project files (`agent-tycoon/ui/prototype.html`).

## Always visible

```
┌──────────────────────────────────────────────────────────────────────────┐
│ AT  Company · Project #1 · phase   ❚❚ ×1 ×2 ×4  D12 09:40   $0.84 spent  │
│                                        Queue 2   ⌘K   ☀/🌙   🔊  ⚙  ?   │
├────┬───────────────────────────────────────────────────┬─────────────────┤
│ 👥 │                                                   │ Tasks      + ✕  │
│ 📋 │                 OFFICE (Pixi)                     │ ─ In progress   │
│ ⚡ │      notifications in the top-right corner        │ ─ Review        │
│    │      agent card over the scene                    │ ─ Backlog       │
│    ├───────────────────────────────────────────────────┤ ─ Done          │
│    │ ⚡ Feed: 09:41 Linus opened PR #14 · 09:40 CI… ▲  │                 │
└────┴───────────────────────────────────────────────────┴─────────────────┘
```

- **Top bar**: brand, demo/real pill with «connect a repository», pause and speed, game
  clock, today's agent spend (real mode), project points,
  quota, office level, queue to the human, ⌘K, statistics, theme, sound, settings, tour,
  connection, language.
- **Rail**: team, tasks, feed. A dot on the tasks icon when a task waits for the user.
- **Left dock «Team»**: who does what now and on which task; click opens the agent card.
- **Right dock «Tasks»**: a list grouped in progress → review → backlog → done, with role
  stripe, assignee, PR / CI / cost / «waits for you» tags and a progress bar.
- **Feed strip**: game events and the agents' own log merged; filters all / agents / important.

## On click

| Screen              | Where                     | Content                                                                                                                                                                                                        |
| ------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Task card           | right dock, with ← back   | tabs Overview (description, PR and CI, cost in $ and tokens, subtasks, summary, review notes), Changes (files with +/−, unified diff), Log (what the agent did); actions Retry, Cancel, camera to the assignee |
| Agent card          | over the office, top-left | state, task, profile (model, effort) and cost in real mode, XP / mood, skills, camera; «Let go» (asks first): the team is managed here, one person at a time                                                   |
| Queue (real mode)   | dropdown from the top bar | blocked tasks with Retry, PRs waiting for review, the limit pause with Wake; `Q`                                                                                                                               |
| Command palette     | over everything           | `Ctrl`/`⌘`+`K`: actions (new task, pause, speed, settings), docks, view (theme, sound, language, tour), tasks and agents; filtered by every word typed                                                         |
| Toasts              | top-right of the office   | task done or sent back, PR opened (with an Open PR button), agent error, level up, hire, limit pause and resume, refused commands; at most four, eight seconds each                                            |
| Event card          | modal                     | the office grew by itself; it never pauses the office, «Continue» closes it                                                                                                                                    |
| Office              | popover from the top bar  | the room (garage, office, studio), desks taken, the next room with tasks done towards it, the three rooms in order; `O`                                                                                        |
| Hiring              | dialog, two steps         | «+ Hire» in the Team dock or the palette: the role, then a name, a way of working and the folded model, effort and notes                                                                                       |
| Settings            | dialog with side tabs     | Agents, Budget, Code and review, Tools, Look with graphics, Game (34); one subject on screen; «Done» until a change, then «Cancel» and «Save»; entry points open their tab; on/off is a switch (35)            |
| Statistics, release | modal dialogs             | as before, restyled                                                                                                                                                                                            |

## First run

The start screen (`StartScreen.tsx`) leads with one sentence on what the office is for, shows
the demo card labelled as a simulation that costs nothing and the real-agents card with how to
enable it, then asks for the company name and the language. «Open the office» starts the
guided first task (`Guide.tsx`): a card at the bottom of the office with four stops, task →
agent → code → PR. Each stop unlocks only when the office gets there (an agent takes the task,
the work passes a third, the task is done) and points the interface at what it talks about:
the task row, the agent card, the Changes tab, the Overview. In real mode the first stop asks
the user to post a task. The walkthrough runs once per browser and again from the palette.
With real agents the PM plans the task into subtasks and leaves it: the «agent» stop then names
and selects the agent on the subtask that is moving, the «code» stop unlocks once a subtask has
changed a file, and the parent's Changes tab shows what the subtasks changed so far. Nothing
opens over the guide: a release or an office card waits until it is done or skipped.

«New game» lives in the settings dialog (tab «Game», asking first in the app's own dialog) and
in the palette, which opens that tab. It sends `new_game` on either backend: a fresh company with the same settings (on the
server the agents stop; branches and commits stay in the repository). Once the new world arrives
the start screen and the guided first task show again. A server older than protocol 3
(`/api/health`) keeps the button disabled and says why; a `busy` refusal shows as an error toast.

The daily budget (stream A's `World.budget`) is set in the settings dialog's «Budget» tab: dollars and tokens
per UTC day, empty for no limit. The top bar's spend counter then reads «today of $N» and turns
amber past 80 % of either limit. When the budget pauses the agents, the banner and the queue
offer «Change the budget» (raising it resumes them at once, and it opens the «Budget» tab)
instead of «Check now».

## Task details

`apps/web/src/state/details.ts` (`taskDetails(task, world)`) is the one place the card reads
them from. Real tasks carry `files`, `diff` (cut at 200 KB, the last line says so), `ci`
(null until a PR exists and its checks were looked at) and `usage` (tokens, runs, cost; the
card folds the subtasks in) from the server. Demo tasks get a deterministic stand-in once work
started, marked as such in the card. The top bar shows today's spend from the company's
per-day ledger (`stats.daily`) and the project total next to it.

Subtask rows in a card open the subtask's own card (on Changes when it changed files); that card
says which task it is part of, and its back arrow returns to the parent.

## Team: hiring and agent profiles

Hiring creates an agent profile (decision 16, stream A's #34) in a dialog of its own (decision
31), opened by «+ Hire» in the Team dock and from the palette. It shows neither the office nor
the team list. Step 1, «Role»: the five roles as cards, each saying in a line what the role
does and how many of it the team has («2 on the team», «none yet»); a footer says «6 of 30 on
the team». Step 2, «Profile»: the chosen role, a name (random when empty), «How they work» as
three cards («As in the office», «Quick»: low effort, smallest change; «Careful»: high effort,
read the code, tests) and, folded under «Model, effort and notes» with their current values on
the fold, the profile fields shared with the agent card. An empty model and «as in the office»
effort follow the office's settings and show them as the placeholder; changing the effort or
notes by hand leaves no preset card chosen. The notes field counts characters up to 2000 and
says the notes are sent with every task and cost tokens. A full team (30) disables «Next» and
«Hire» and says to let someone go first. Once the new agent joins, the dialog closes and the
agent's card opens over the office.

Letting someone go is on the agent card («Let go», the card's last and quietest action). It
asks first in the app's own dialog («Let Ada go?», the task returns to the backlog, the profile
and knowledge are deleted), with «Cancel» focused; the last employee cannot be let go.

The office level in the top bar drops a small panel: the room and its level («level 1 of 3»),
the desks taken as a row of marks, the next room with the tasks done towards it, the three rooms
in order (passed ones ticked) and how the office grows by itself.

The agent card shows the agent's model and effort, the office's in grey with «as in the
office» when the agent has none of its own, and the first lines of its notes. «Profile» opens
the same fields inside the card; saving sends `set_profile` with only what changed, and an
emptied field goes back to the office's setting (`null`). In the demo the card says the profile
only applies to real agents.

Below the skills the agent card lists the agent's knowledge (decision 16, stream A's #36):
notes it reads before every real run, «n/10», each with its title, the first lines of its text
and «Forget» (with a confirmation, `forget`). «+ Note» opens a title (80) and text (2000) form
that sends `train`; it is disabled at ten notes. A rough count, «≈ N tokens per task», adds up
the profile notes and the knowledge at about four characters a token; its tooltip says a full
set costs about 6k tokens with every task. The form stays open until the note appears, so a refused `train` keeps
what was typed. In the demo a line says only real agents read their knowledge.

## Research: the agents' tools

The settings dialog has a «Tools» tab (decision 16, stream A's #37; a section called «Research»
before decision 34). Two switches, «Web search» and «Read web pages», show
`settings.agents.tools` and send `research { tool, enabled }` as soon as they are clicked, not on
«Save»; they work in the demo too, where the office only keeps the choice for real agents. Each
switch says what it costs. With real agents a note says new runs get the choice at once, runs
already going keep their tools, and a switch removes a Claude tool without cutting the network.
A last line says MCP connections will come here later. A server too old to send the tools hides
the tab.

## Save files

The «Game» tab of the settings dialog has «Download save» and «Load a save…» (milestone 11,
stream A's #42). Download hands the browser `agent-tycoon-<date>.json`. Loading opens a file
picker, then asks first, naming the file: load only your own saves or ones from people you
trust, because the notes, knowledge and tasks in it reach real agents with full tool access;
this office is replaced (a backup is kept) while settings, budget, today's spend and the
repository stay. «Yes, load it» closes the dialog with a «Save loaded» toast; a refusal
(`save_invalid`, `save_too_new`, `save_too_big`, `save_failed`, `busy`) shows as a notice and
keeps the office and the dialog. A file over 64 MB, or over 2 MB in the browser demo (its storage
holds about 5 MB and keeps both the replaced office and the new one), is refused before it is
read; that, a failed download and a file that cannot be read show under the buttons until the
next try.
