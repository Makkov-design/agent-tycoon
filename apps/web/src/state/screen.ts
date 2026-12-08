import type { Agent, AgentLogEntry, Role, World } from '@agent-tycoon/shared';

/**
 * What an agent's screen shows: the kind of work it is doing right now, read from what it
 * actually did (the agent log of its task) rather than invented. The office lights its desk's
 * monitor by it and the agent card spells it out under «Экран» (after Claw3D's desk monitors).
 *
 * - `code`: it edits or writes a file;
 * - `read`: it reads a file or searches the code;
 * - `terminal`: it runs a command;
 * - `tests`: it runs the tests or the office's check;
 * - `web`: it searches the web or reads a page;
 * - `plan`: it plans (the PM);
 * - `review`: it reviews someone's work;
 * - `think`: it thinks or writes its thoughts down;
 * - `design`: the demo's designer at work;
 * - `waiting`: it waits for the owner's answer.
 */
export type ScreenMode =
  'code' | 'read' | 'terminal' | 'tests' | 'web' | 'plan' | 'review' | 'think' | 'design' | 'waiting';

/** One thing the agent did, in a form the card can put into words. */
export interface ScreenAction {
  mode: ScreenMode;
  /** Which words describe it (`screen.action.<key>`). */
  key: ScreenActionKey;
  /** The file, command, pattern or text the words name; empty when there is none. */
  detail: string;
  /** The log entry it came from. */
  id: number;
}

export type ScreenActionKey =
  | 'edit'
  | 'write'
  | 'read'
  | 'search'
  | 'run'
  | 'test'
  | 'check'
  | 'webSearch'
  | 'webFetch'
  | 'tool'
  | 'say'
  | 'plan'
  | 'review'
  | 'start'
  | 'rework';

export interface AgentScreen {
  mode: ScreenMode;
  /** The latest actions on the agent's current task, newest first; empty in the demo. */
  recent: ScreenAction[];
}

/** How many of the latest actions the card lists. */
export const SCREEN_RECENT = 5;

/** How far back in the log the screen looks for the agent's actions. */
const SCAN = 200;

/** Commands that run tests, a type check or a linter: the screen shows rows of results. */
const TEST_COMMAND =
  /(^|[\s/;&|])(test|tests|vitest|jest|mocha|pytest|playwright|cypress|tsc|eslint|lint|ruff|mypy|phpunit|rspec)(\s|$|[:;&|])|\b(npm|pnpm|yarn|bun) (run )?(test|check|lint|typecheck)\b|\b(cargo|go|dotnet|mvn|gradle) test\b/i;

const FILE_TOOL = /^(Read|Write|Edit|MultiEdit|NotebookEdit) (.+)$/;
const SEARCH_TOOL = /^(glob|grep)(?: (.*))?$/;
/** A tool the office names by itself (`TodoWrite`, `Task`, `mcp__…`), not a shell command. */
const NAMED_TOOL = /^(mcp__\S+|[A-Z][A-Za-z]+)$/;

/** Reads one line of the agent log as an action; null for lines that are not the agent's work. */
export function actionOf(entry: AgentLogEntry): ScreenAction | null {
  const text = entry.text.trim();
  const at = (mode: ScreenMode, key: ScreenActionKey, detail = ''): ScreenAction => ({
    mode,
    key,
    detail,
    id: entry.id,
  });
  switch (entry.kind) {
    case 'plan':
      return text === 'planning' ? at('plan', 'plan') : null;
    case 'review':
      return text === 'review' ? at('review', 'review') : null;
    case 'text':
      if (text === 'start') return at('think', 'start');
      if (text === 'rework') return at('think', 'rework');
      if (text.startsWith('asked the owner: ')) return null;
      return text ? at('think', 'say', text) : null;
    case 'tool': {
      if (text.startsWith('check: ')) return at('tests', 'check', text.slice('check: '.length));
      const file = FILE_TOOL.exec(text);
      if (file) {
        const tool = file[1]!;
        const path = file[2]!;
        if (tool === 'Read') return at('read', 'read', path);
        return at('code', tool === 'Write' ? 'write' : 'edit', path);
      }
      // Without a path the runner says it in lower case («read», «write foo.md»).
      const bare = /^(read|write|edit)(?: (.*))?$/.exec(text);
      if (bare) {
        const verb = bare[1]!;
        const path = bare[2] ?? '';
        return verb === 'read'
          ? at('read', 'read', path)
          : at('code', verb === 'write' ? 'write' : 'edit', path);
      }
      const search = SEARCH_TOOL.exec(text);
      if (search) return at('read', 'search', search[2] ?? '');
      if (text === 'WebSearch') return at('web', 'webSearch');
      if (text === 'WebFetch') return at('web', 'webFetch');
      if (NAMED_TOOL.test(text)) return at('think', 'tool', text);
      if (!text) return null;
      return TEST_COMMAND.test(text) ? at('tests', 'test', text) : at('terminal', 'run', text);
    }
    default:
      return null;
  }
}

/** What the demo's people are shown doing at their desks, by role: the demo simulates the work. */
const DEMO_MODE: Record<Role, ScreenMode> = {
  pm: 'plan',
  architect: 'read',
  developer: 'code',
  qa: 'tests',
  designer: 'design',
};

/**
 * The agent's screen right now, or null when it is not at work (idle, on a coffee, in a
 * meeting). A real agent's mode is its latest action on its current task; before its first
 * action it thinks. The demo's people show their role's kind of work.
 */
export function agentScreen(world: World, agent: Agent): AgentScreen | null {
  if (agent.activity === 'waiting') return { mode: 'waiting', recent: recentActions(world, agent) };
  if (agent.activity !== 'working' && agent.activity !== 'reviewing' && agent.activity !== 'thinking')
    return null;
  if (world.settings.mode !== 'real') {
    const mode =
      agent.activity === 'reviewing'
        ? 'review'
        : agent.activity === 'thinking'
          ? 'think'
          : DEMO_MODE[agent.role];
    return { mode, recent: [] };
  }
  const recent = recentActions(world, agent);
  const latest = recent[0];
  const mode: ScreenMode = latest ? latest.mode : agent.activity === 'reviewing' ? 'review' : 'think';
  return { mode, recent };
}

/** The agent's latest actions on its current task, newest first. */
export function recentActions(world: World, agent: Agent): ScreenAction[] {
  if (!agent.taskId) return [];
  const out: ScreenAction[] = [];
  const log = world.agentLog;
  const stop = Math.max(0, log.length - SCAN);
  for (let i = log.length - 1; i >= stop && out.length < SCREEN_RECENT; i--) {
    const entry = log[i]!;
    if (entry.agentId !== agent.id || entry.taskId !== agent.taskId) continue;
    const action = actionOf(entry);
    if (action) out.push(action);
  }
  return out;
}
