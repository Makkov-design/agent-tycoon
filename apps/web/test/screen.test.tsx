import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { createTask, createWorld } from '@agent-tycoon/shared';
import type { AgentLogEntry, World } from '@agent-tycoon/shared';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { useGame } from '../src/state/store';
import { UI_KEY, useUi } from '../src/state/ui';
import { actionOf, agentScreen, recentActions, SCREEN_RECENT } from '../src/state/screen';
import type { ScreenMode } from '../src/state/screen';
import { SCREEN_INK, screenLight } from '../src/scene/screens';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

let nextId = 1;
function entry(kind: AgentLogEntry['kind'], text: string, extra: Partial<AgentLogEntry> = {}): AgentLogEntry {
  return { id: nextId++, taskId: 't1', agentId: 'a1', at: 0, kind, text, ...extra };
}

const modeOf = (kind: AgentLogEntry['kind'], text: string) => actionOf(entry(kind, text))?.mode ?? null;

describe('what an agent log line puts on the screen', () => {
  it('reads the runner’s tool lines as the kind of work they are', () => {
    expect(actionOf(entry('tool', 'Edit apps/App.tsx'))).toMatchObject({
      mode: 'code',
      key: 'edit',
      detail: 'apps/App.tsx',
    });
    expect(actionOf(entry('tool', 'Write notes/plan.md'))).toMatchObject({ mode: 'code', key: 'write' });
    expect(actionOf(entry('tool', 'Read src/index.ts'))).toMatchObject({
      mode: 'read',
      key: 'read',
      detail: 'src/index.ts',
    });
    expect(actionOf(entry('tool', 'read README.md'))).toMatchObject({ mode: 'read', key: 'read' });
    expect(actionOf(entry('tool', 'grep TODO'))).toMatchObject({
      mode: 'read',
      key: 'search',
      detail: 'TODO',
    });
    expect(actionOf(entry('tool', 'glob **/*'))).toMatchObject({ mode: 'read', key: 'search' });
    expect(modeOf('tool', 'WebSearch')).toBe('web');
    expect(modeOf('tool', 'WebFetch')).toBe('web');
    expect(actionOf(entry('tool', 'check: pnpm check'))).toMatchObject({
      mode: 'tests',
      key: 'check',
      detail: 'pnpm check',
    });
  });

  it('tells a test run from any other command, and a named tool from a command', () => {
    for (const command of [
      'pnpm test',
      'npx vitest run',
      'pytest -q',
      'cargo test',
      'npm run lint',
      'pnpm typecheck',
    ])
      expect(modeOf('tool', command), command).toBe('tests');
    for (const command of [
      'git status',
      'ls -la',
      'pnpm install',
      'node scripts/build.mjs',
      'cat latest.txt',
    ])
      expect(modeOf('tool', command), command).toBe('terminal');
    expect(actionOf(entry('tool', 'TodoWrite'))).toMatchObject({ mode: 'think', key: 'tool' });
    expect(actionOf(entry('tool', 'mcp__agent-tycoon__ask_owner'))).toMatchObject({ key: 'tool' });
  });

  it('keeps planning, reviewing and the agent’s words, and skips the office’s own lines', () => {
    expect(modeOf('plan', 'planning')).toBe('plan');
    expect(modeOf('review', 'review')).toBe('review');
    expect(actionOf(entry('text', 'start'))).toMatchObject({ mode: 'think', key: 'start' });
    expect(actionOf(entry('text', 'Splitting the task'))).toMatchObject({
      key: 'say',
      detail: 'Splitting the task',
    });
    expect(actionOf(entry('text', 'asked the owner: why?'))).toBeNull();
    expect(actionOf(entry('result', 'committed'))).toBeNull();
    expect(actionOf(entry('error', 'boom'))).toBeNull();
    expect(actionOf(entry('plan', 'fallback: one subtask'))).toBeNull();
    expect(actionOf(entry('review', 'approved: fine'))).toBeNull();
  });
});

function realWorld(): { world: World; agentId: string; taskId: string } {
  const base = createWorld({ seed: 7, companyName: 'X' });
  const real: World = { ...base, settings: { ...base.settings, mode: 'real' } };
  const task = createTask(real, { title: 'Add a dark theme' });
  const agent = real.agents.find((a) => a.role === 'developer')!;
  const world: World = {
    ...real,
    agents: real.agents.map((a) => (a.id === agent.id ? { ...a, activity: 'working', taskId: task.id } : a)),
    agentLog: [
      entry('text', 'start', { taskId: task.id, agentId: agent.id }),
      entry('tool', 'Read src/theme.ts', { taskId: task.id, agentId: agent.id }),
      entry('tool', 'Edit src/other.ts', { taskId: 'elsewhere', agentId: agent.id }),
      entry('tool', 'Read src/b.ts', { taskId: task.id, agentId: 'someone-else' }),
      entry('tool', 'Edit src/theme.ts', { taskId: task.id, agentId: agent.id }),
    ],
  };
  return { world, agentId: agent.id, taskId: task.id };
}

describe('an agent’s screen', () => {
  it('shows the latest action on its own current task, newest first', () => {
    const { world, agentId } = realWorld();
    const agent = world.agents.find((a) => a.id === agentId)!;
    const screen = agentScreen(world, agent)!;
    expect(screen.mode).toBe('code');
    expect(screen.recent.map((a) => a.key)).toEqual(['edit', 'read', 'start']);
  });

  it('lists at most a handful of actions', () => {
    const { world, agentId, taskId } = realWorld();
    const agent = world.agents.find((a) => a.id === agentId)!;
    const many = Array.from({ length: 12 }, (_, i) => entry('tool', `Read f${i}.ts`, { taskId, agentId }));
    expect(recentActions({ ...world, agentLog: many }, agent)).toHaveLength(SCREEN_RECENT);
  });

  it('is off when the agent is not at work, a question mark while it waits, thought before its first step', () => {
    const { world, agentId } = realWorld();
    const agent = world.agents.find((a) => a.id === agentId)!;
    expect(agentScreen(world, { ...agent, activity: 'idle' })).toBeNull();
    expect(agentScreen(world, { ...agent, activity: 'coffee' })).toBeNull();
    expect(agentScreen(world, { ...agent, activity: 'waiting' })?.mode).toBe('waiting');
    expect(agentScreen({ ...world, agentLog: [] }, agent)?.mode).toBe('think');
    expect(agentScreen({ ...world, agentLog: [] }, { ...agent, activity: 'reviewing' })?.mode).toBe('review');
  });

  it('in the demo shows each role’s kind of work and nothing more', () => {
    const world = createWorld({ seed: 7, companyName: 'X' });
    const byRole = (role: string) => world.agents.find((a) => a.role === role);
    const dev = byRole('developer');
    if (dev)
      expect(agentScreen(world, { ...dev, activity: 'working' })).toEqual({ mode: 'code', recent: [] });
    const qa = byRole('qa');
    if (qa) expect(agentScreen(world, { ...qa, activity: 'reviewing' })?.mode).toBe('review');
  });
});

describe('the light of a screen', () => {
  const MODES: ScreenMode[] = [
    'code',
    'read',
    'terminal',
    'tests',
    'web',
    'plan',
    'review',
    'think',
    'design',
    'waiting',
  ];
  const CODE = [0xffffff, 0xf2b134, 0x8ee0a1];

  it('is a colour and a strength between dark and full, in every mode, at every moment', () => {
    for (const mode of MODES)
      for (let time = 0; time < 30; time += 0.37) {
        const light = screenLight(mode, time, 13.7, CODE);
        expect(Number.isInteger(light.color), mode).toBe(true);
        expect(light.alpha, `${mode} at ${time}`).toBeGreaterThan(0);
        expect(light.alpha, `${mode} at ${time}`).toBeLessThanOrEqual(1);
      }
  });

  it('flickers differently for each kind of work', () => {
    const trace = (mode: ScreenMode) =>
      Array.from({ length: 40 }, (_, i) => {
        const light = screenLight(mode, i * 0.5, 3, CODE);
        return `${light.color}:${light.alpha.toFixed(3)}`;
      }).join(';');
    expect(new Set(MODES.map(trace)).size).toBe(MODES.length);
  });

  it('blinks amber while the agent waits for the owner', () => {
    const lights = [0, 0.4].map((time) => screenLight('waiting', time, 1, CODE));
    expect(lights.every((l) => l.color === SCREEN_INK.amber)).toBe(true);
    expect(lights[0]!.alpha).toBeGreaterThan(lights[1]!.alpha);
  });
});

describe('the screen in the agent card and the team list', () => {
  const realSend = useGame.getState().send;
  beforeEach(async () => {
    await i18n.changeLanguage('ru');
    localStorage.removeItem(WORLD_KEY);
    localStorage.removeItem(UI_KEY);
    vi.stubEnv('VITE_BACKEND', 'local');
    useGame.setState({ onboarding: false, panel: null, celebrate: null, tour: null, selectedAgentId: null });
    useUi.setState({ docks: { team: true, tasks: true, feed: false }, selectedTaskId: null });
  });
  afterEach(() => {
    useGame.setState({ send: realSend, notice: null });
    cleanup();
    useGame.getState().disconnect();
    localStorage.removeItem(WORLD_KEY);
    localStorage.removeItem(UI_KEY);
    vi.unstubAllEnvs();
  });

  it('says what the agent is doing now and what it did before, in plain words', () => {
    const { world, agentId } = realWorld();
    render(<App />);
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world, backend: 'server', send: vi.fn() });
    });
    const row = document.querySelector(`[data-agent="${agentId}"] .team-row__now`);
    expect(row?.textContent).toContain('Правит src/theme.ts');
    act(() => useGame.getState().selectAgent(agentId));
    const screen = document.querySelector('[data-testid="agent-screen"]');
    expect(screen?.getAttribute('data-mode')).toBe('code');
    expect(screen?.querySelector('.agent-screen__now')?.textContent).toBe('Правит src/theme.ts');
    const before = [...(screen?.querySelectorAll('.agent-screen__before li') ?? [])].map(
      (li) => li.textContent,
    );
    expect(before).toEqual(['Читает src/theme.ts', 'Берётся за задачу']);
  });

  it('shows no screen for an agent who is not working', () => {
    const { world, agentId } = realWorld();
    const idle: World = {
      ...world,
      agents: world.agents.map((a) => (a.id === agentId ? { ...a, activity: 'idle', taskId: null } : a)),
    };
    render(<App />);
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world: idle, backend: 'server', send: vi.fn() });
    });
    act(() => useGame.getState().selectAgent(agentId));
    expect(document.querySelector('[data-testid="agent-card"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="agent-screen"]')).toBeNull();
  });
});
