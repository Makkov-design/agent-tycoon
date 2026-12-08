# Agent Tycoon design system

The interface of Agent Tycoon is built from one set of tokens (`apps/web/src/styles/tokens.css`)
and a small number of reusable classes (`apps/web/src/styles.css`). This page says what they are
and how to use them, so a new screen is assembled from existing parts instead of new CSS.

The direction (decided 2026-10-07): **the office stays in the centre, panels dock to the edges.**
The scene is never hidden; the tool lives in a 48px top bar, a 44px icon rail, docks on the left
and right, and an activity strip at the bottom of the stage. Modal dialogs are for rare actions
only (settings, hiring, statistics, the release screen, the first run).

## Two styles: Koala and Classic

The same components wear one of two looks (SPEC decision 27), set by `<html data-ui>`:

- **Koala** (`data-ui="koala"`, the default) follows the free tier of the
  [Koala UI](https://www.koalaui.com) design system (© 2026 Koala UI; its license allows use in
  an end product, not resale or a competing kit, and asks to keep its notice). It lives in
  `apps/web/src/styles/koala.css`, loaded after `styles.css`, with every rule scoped to
  `[data-ui='koala']` (a test checks this). It redefines the tokens below under the same names
  and re-dresses the shared classes; it adds no classes of its own to the components.
- **Classic** (`data-ui="classic"`) is the look of 0.1–0.3: `tokens.css` and `styles.css` alone.

The owner picks the style on the start screen, in Settings → Look and from the palette
(`StyleSwitch` in `ui/LookSwitch.tsx`); it is stored with the theme in the browser
(`uiStyle` in `state/ui.ts`), never in the world. A new screen is written once against the
shared classes and tokens and then checked in both styles and both themes.

What Koala changes:

| Part         | Koala                                                                                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shell        | a near-black frame `--canvas` holds the top bar and the rail (dark in both themes); the docks and the office sit in it as one sheet, 16px radius, 1px ring |
| Colour       | neutral greys (Tailwind neutral in oklch), one orange accent `oklch(0.648 0.222 34.2)` (#F84416), `--accent-text` for accent words on white                |
| Lines        | alpha strokes (`--border` 10%), hairline rings and soft shadows (`--shadow-xs` … `--shadow-xl`) instead of solid borders                                   |
| Shape        | pill buttons (32px; icon buttons 32px squares at 10px), 12px fields with a 3px `--ring` on focus, 16px docks and cards, 20px dialogs                       |
| Tabs, choice | `.segmented` and `.tabs`: a muted track with the chosen segment raised (`--raised`)                                                                        |
| Type         | Inter (UI) and DM Sans (headings; Cyrillic falls back to Inter), bundled from `@fontsource`; classic 700/800 map to 500/600; sentence-case eyebrows        |
| Icons        | the same Tabler icons as Classic (`<Icon name="settings" />` in `ui/Icon.tsx`), sized 18px on the rail and 16px in icon buttons                            |
| Scene        | the art is the same; the colour round the office follows the style (`sceneBackground` in `scene/palette.ts`)                                               |

## Tokens

All colours are CSS custom properties on `:root`. The dark theme is the default;
`<html data-theme="light">` redefines every token. A component never uses a literal colour.

| Group    | Tokens                                                                                                                                                                                       |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Surfaces | `--bg` (page), `--surface` (bars, docks, cards), `--surface-2` (inset blocks), `--surface-3` (chips, hover), `--border`, `--border-strong`, `--scrim`                                        |
| Text     | `--text`, `--muted` (secondary), `--faint` (timestamps, placeholders)                                                                                                                        |
| Accent   | `--accent` (amber: primary action, selection, progress), `--accent-hover`, `--accent-ink` (text on accent), `--accent-shadow`, `--accent-soft` (tinted background)                           |
| Semantic | `--link`/`--link-soft` (PR, review), `--ok`/`--ok-soft` (done, CI green, working), `--warn`/`--warn-soft` (rework, pending CI, waiting), `--danger`/`--danger-soft` (errors, CI red, cancel) |
| Roles    | `--pm`, `--architect`, `--developer`, `--qa`, `--designer`; points `--design`, `--tech`                                                                                                      |
| Charts   | `--viz-1` … `--viz-4`: blue, orange, aqua, yellow, in that fixed order (see «Charts» below)                                                                                                  |
| Shape    | `--radius` 10px (cards, docks), `--radius-s` 6px (buttons, inputs, tags); `--shadow`, `--shadow-s`                                                                                           |
| Type     | `--font` Nunito (UI), `--mono` system monospace (code, diff, timestamps), `--pixel` Press Start 2P (logo and release titles only)                                                            |

Semantic colours are not the accent: a green "CI passed" is `--ok`, never `--accent`.

### Type scale

| Use                      | Size / weight                                |
| ------------------------ | -------------------------------------------- |
| Clock in the top bar     | 18px / 800                                   |
| Card title               | 15px / 800                                   |
| Body, list rows          | 13–14px / 400–700                            |
| Metadata, row details    | 11.5–12.5px / 600                            |
| Section eyebrows, groups | 11px / 800, uppercase, letter-spacing 0.08em |
| Tags                     | 10.5px / 700                                 |

Digits that line up in columns use `.num` (`font-variant-numeric: tabular-nums`).

### Spacing and layout

Spacing is on a 4px base: 4, 6, 8, 10, 12, 14. Siblings are laid out with flex or grid and
`gap`; margins between siblings are avoided. The shell grid: top bar 48px, rail 44px, left dock
300px, right dock 372px (260/340 under 1280px, overlays under 860px). The feed strip is 36px
collapsed and up to 210px open.

## Shell

| Part       | Class / component             | Notes                                                                      |
| ---------- | ----------------------------- | -------------------------------------------------------------------------- |
| Top bar    | `.topbar`, `TopBar.tsx`       | brand, mode pill (demo/real), pause and speed, clock, counters, tools      |
| Rail       | `.rail`, `Rail.tsx`           | one `.rail__btn` per dock, `.is-on` while open, `.rail__dot` for attention |
| Dock       | `.dock`, `Dock.tsx`           | `.dock__head` (title, count, actions, close), `.dock__body` scrolls        |
| Stage      | `.stage`                      | the Pixi office; overlays are absolutely positioned inside it              |
| Feed       | `.feed`, `Feed.tsx`           | `.is-open` expands; filters all / agents / important                       |
| Agent card | `.agent-pop`, `AgentCard.tsx` | floats over the stage, top-left                                            |
| Task card  | `.card`, `TaskCard.tsx`       | in the tasks dock: head, `.tabs`, `.card__body`, `.card__actions`          |

## Components

- **Icons** `<Icon name="settings" />` from `ui/Icon.tsx`: Tabler Icons (MIT), the same in both
  styles, as tall as the text round them (`.icon`, 1.15em) and in its colour. An arrow on a
  button is an icon too (`arrowRight`, `arrowLeft`, `external`, `sendBack`, `chevronDown`);
  never an emoji or a text arrow. A new icon is one import and one name in `ICONS`.
- **Buttons** `.btn` with `--primary` (amber, one per view), `--ghost` (no border), `--icon`
  (30×30), `--small` (26px), `--tiny` (20px), `--danger` (red text), `.is-on` (selected).
  A button never wraps its label; one whose label is someone else's words (an agent's suggested
  answer) adds `--wrap`, which wraps it onto as many lines as the width it has takes.
- **Tags** `.tag` with `--pr`, `--ci-success|pending|failure`, `--warn`, `--you` (waits for the
  user). Chips `.chip` for the quota.
- **Pills** `.pill` with `--phase`, `--sim`, `--real` in the top bar.
- **Rows** `.row` (task: role stripe, title, meta, progress bar) and `.team-row` (agent: avatar,
  name, what they do now, status dot).
- **Status dot** `.status-dot--working|thinking|reviewing|meeting|waiting`.
- **Bars** `.bar` with `--progress`, `--review`, `--xp`, `--mood`.
- **Key/value** `.kv`, **sections** `.section` with `.section__title`, **stats** `.stat-row` /
  `.stat`, **notice** `.notice` (`--warn`), **PR block** `.pr` with `.ci`.
- **Files and diff** `.files` / `.file`, `.diff` with `.diff__line--add|del|hunk|meta`.
- **Dialogs** `.modal` / `.modal__card` (`Modal.tsx` handles focus, Escape and layering),
  inputs `.input`, `.field`, `.check`. New dialogs use `Dialog` from the kit below.
- **Keyboard hints** `kbd`.

## The interface kit (`apps/web/src/ui/kit`)

Generic parts with no game knowledge, from which screens are assembled (decision 33). Each has
its classes in `styles.css` and its Koala dress in `koala.css`; a screen adds only what is its
own. Tests: `apps/web/test/ui-kit.test.tsx`.

**One place, one job.** A dialog or panel does one thing: hiring hires, the office panel tells
about the office, the team is managed where it is shown (the Team dock and the agent card).
When a screen starts to mix things, split it rather than add a section. What most people never
need is folded away, not removed: depth stays, one click deeper.

| Part            | Use it for                                                                             | How                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Dialog`        | any modal screen                                                                       | `title`, optional `subtitle`, `size` `s` 400 / `m` 540 / `l` 760px; a head with a close button, a body that scrolls on its own, a footer (`footerStart`, `footer`) that stays in view; `onSubmit` makes it a form. `height="fixed"` keeps the same height whatever is shown (for content that grows or changes with tabs); `split` sets a side column (`.dialog__side`, width `--dialog-side`) beside a pane (`.dialog__pane`) that scrolls alone; give the pane `ref={usePaneTop(tab)}` so a newly chosen tab opens at its top |
| `Steps`         | a flow of a few screens                                                                | the step names and the current index; done steps are ticked and, with `onStep`, a way back. Keep flows to 2–3 steps and let only the first one be required                                                                                                                                                                                                                                                                                                                                                                      |
| `ChoiceCards`   | one choice out of a few, where each option needs a line of meaning                     | a radio group (the arrows move between the options); `list` stacks, `grid` sets side by side; `text` says what the option means, `aside` a short fact; double click = go on                                                                                                                                                                                                                                                                                                                                                     |
| `Disclosure`    | settings most people never need                                                        | a native `<details>`: one line naming what is inside, with the current values (`summary`) while folded                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `Popover`       | something to glance at, or two or three quick controls, under the button that opens it | `open`, `onClose`, the `trigger` button (with `aria-expanded`); closes on a click outside or Escape and is a layer while open                                                                                                                                                                                                                                                                                                                                                                                                   |
| `Tabs`          | several subjects of one screen, one at a time                                          | `tabs` (`id`, `label`, `icon`, `mark`, `hint`: a second line under the label in a column, `className`: a tab's own look, as a release and its updates in the version history), `current`, `onChange`; a row (`horizontal`) or a column down a dialog's side (`vertical`); the arrows, Home and End move. Render each section with `tabPanel(id, tab, current)`: hidden ones stay mounted, so typed values survive                                                                                                               |
| `Select`        | one value out of a list (a drop-down; never the browser's `<select>`)                  | `value`, `options` (`value`, `label`, optional `hint`, `disabled`), `onChange`, `label` or `labelledBy`; `compact` for a toolbar. Its list opens over everything (above the field near the window's bottom) and scrolls; arrows, Home/End, Enter, Escape and typed letters work as in a native one. Tests: `ui-select.test.tsx`; `no-native-select.test.ts` fails on a `<select>`                                                                                                                                               |
| `Switch`        | a setting that is on or off (never a checkbox; that is for picking from a list)        | `checked`, `onChange`, `label`, optional `hint` (what it does, under the label), `icon`, `disabled`; label left, switch right; a native checkbox with `role="switch"`                                                                                                                                                                                                                                                                                                                                                           |
| `Segmented`     | a small choice inside a card: what a chart shows, over how long                        | `options` (`id`, `label`, `icon`), `value`, `onChange`, `label`; a row of pressed buttons (`aria-pressed`). Tabs are for subjects, this is for views of one subject                                                                                                                                                                                                                                                                                                                                                             |
| `StatTile`      | one headline number                                                                    | `icon`, `label`, `value`, optional `hint` (what it counts) and `spark` (a small line of the recent values); `color` is the colour of the data it is about                                                                                                                                                                                                                                                                                                                                                                       |
| `ChartCard`     | a chart or a list of numbers in its own card                                           | `icon`, `color`, `title`, `subtitle`, `aside` (the chart's own controls); with `table` a button turns the chart into its numbers and back                                                                                                                                                                                                                                                                                                                                                                                       |
| `ColumnChart`   | values over time: days, weeks, releases                                                | `series`, `points` (`axis`, `title`, `values`), `format`; columns, stacked for several series, or `kind="area"` for a running total; optional `limit` line and `details` for the tooltip. The pointer, the focus and the arrows pick a point and show its numbers                                                                                                                                                                                                                                                               |
| `BarList`       | categories compared by length: roles, tasks                                            | `rows` (`label`, `lead` icon, `value`, `shown`, `color`, `tip`, `onClick`); rows keep the order given; hover or focus shows the tip                                                                                                                                                                                                                                                                                                                                                                                             |
| `ShareBar`      | parts of a whole: token kinds, roles, checks                                           | `parts` (`label`, `value`, `shown`, `color`, `icon`); one bar and a legend with every value and share; pointing at a part lights it                                                                                                                                                                                                                                                                                                                                                                                             |
| `confirmDialog` | asking before something that cannot be undone                                          | `await confirmDialog({ title, text, confirm, danger })` → true or false; the yes button is named after the action, «Cancel» has the focus. `ConfirmHost` is mounted in `App`                                                                                                                                                                                                                                                                                                                                                    |

A column of tabs that the CSS turns into a row on a narrow window is passed `horizontal` there
(`useMedia` with the same breakpoint), so the arrow keys and screen readers follow the layout.

A window whose content can grow without end (a list of versions, notes, a log) is not allowed
to grow with it: it gets `height="fixed"`, and a long list goes into a side column (`split`)
with one item shown at a time, so the window and its buttons stay where they are (decision 36).

Older dialogs (`Modal` with `.modal__actions`) and the queue's menu move onto the kit as their
screens are reworked; until then `.modal__card` is capped at the window's height and scrolls.

### Charts

The charts (decision 37) follow one set of rules, so a new one looks like the others:

- **Colour follows the kind of data**, never its rank: `--viz-1` blue for tasks and runs,
  `--viz-2` orange for tokens and bugs, `--viz-3` aqua for money, `--viz-4` yellow for scores
  (the fixed order also colours the token kinds). Roles keep their role colours; `--ok`,
  `--warn` and `--danger` stay for status. The four were checked for colour-blind separation on
  both themes' surfaces; the light theme's aqua and yellow are faint as text, so a chart with
  them always has a legend or a table.
- **One value axis**, round ticks (0, 2, 4), recessive hairlines. Columns are at most 24px
  wide with a rounded top; stacked parts are split by a 2px gap.
- **Every chart answers**: the pointer, the focus or the arrow keys pick a point, its column
  lights and the others step back, and a tooltip writes the value first, then its name. A
  table view carries the same numbers.
- **The card's icon says what the data is**, in the data's colour; text stays in the text
  colours.

## States

Every interactive element has hover (`--surface-3` or `--surface-2`), focus
(`:focus-visible` 2px accent outline), selected (`.is-on` / `.is-selected`: `--accent-soft`) and
disabled (opacity 0.5). Motion is short (0.12–0.25s) and removed under
`prefers-reduced-motion`.

## Keyboard

`N` new task · `Space` pause · `1 2 3` speed · `T` team dock · `Z` tasks dock · `L` feed ·
`D` theme · `F` camera to the selected agent · `+ - 0` zoom · `O` office panel · `M` mute ·
`?`/`H` tour · `Esc` closes the top layer (dialog, agent card, task card). Letters also answer
to the same keys on the Russian layout.
