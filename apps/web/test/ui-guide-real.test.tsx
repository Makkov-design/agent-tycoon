import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createTask, createWorld } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { useNotify } from '../src/state/notify';
import { useGame } from '../src/state/store';
import { UI_KEY, useUi } from '../src/state/ui';
import { guideAgent, guideReached } from '../src/ui/Guide';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);

function click(selector: string): void {
  const el = $(selector);
  if (!el) throw new Error(`no ${selector}`);
  act(() => {
    fireEvent.click(el);
  });
}

function setWorld(world: World): void {
  act(() => {
    useGame.getState().disconnect();
    useGame.setState({ world });
  });
}

beforeEach(async () => {
  await i18n.changeLanguage('ru');
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.stubEnv('VITE_BACKEND', 'local');
  useGame.setState({ onboarding: false, panel: null, celebrate: null, tour: null, selectedAgentId: null });
  useUi.setState({ selectedTaskId: null, taskTab: 'overview', guide: null, guideDone: false });
  useNotify.setState({ card: null, queue: [], toasts: [] });
});

afterEach(() => {
  cleanup();
  useGame.getState().disconnect();
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.unstubAllEnvs();
});

/** A real-mode world whose user task the PM already planned: a developer works on a subtask. */
function plannedRealWorld() {
  const world = createWorld({
    seed: 3,
    settings: { mode: 'real', repoPath: '/r', repoName: 'r', runner: 'fake' },
  });
  const parent = createTask(world, { title: 'Add a greeting module' });
  // What the orchestrator leaves after planning: the parent in progress with nobody on it.
  Object.assign(parent, { status: 'in_progress', assigneeId: null, progress: 0 });
  const dev = world.agents.find((a) => a.role === 'developer')!;
  const child = createTask(world, { title: 'Implement: greeting', role: 'developer', parentId: parent.id });
  Object.assign(child, { status: 'in_progress', assigneeId: dev.id, progress: 30 });
  Object.assign(dev, { taskId: child.id, activity: 'working' });
  return { world, parent, child, dev };
}

describe('the guide in real mode', () => {
  it('names and selects the developer on the subtask once the PM has planned', () => {
    render(<App />);
    const { world, parent, dev } = plannedRealWorld();
    expect(guideAgent(world, parent)?.id).toBe(dev.id);
    setWorld(world);
    act(() => {
      useUi.getState().startGuide();
      useUi.getState().setGuide(1);
    });
    expect($('#guide-title')?.textContent).toContain(dev.name);
    expect(useGame.getState().selectedAgentId).toBe(dev.id);
  });

  it('reaches the code stop and shows the subtasks’ changes on the parent before it ends', () => {
    render(<App />);
    const { world, parent, child } = plannedRealWorld();
    expect(guideReached(parent, world)).toBe(1);
    Object.assign(child, {
      files: [{ path: 'src/greet.ts', additions: 12, deletions: 0, status: 'added' }],
      diff: '--- /dev/null\n+++ b/src/greet.ts\n@@ -0,0 +1 @@\n+export const hi = 1;',
    });
    expect(guideReached(parent, world)).toBe(2);
    setWorld(world);
    act(() => useUi.getState().openTask(parent.id, 'changes'));
    expect($('[data-testid="task-card"]')?.textContent).toContain('src/greet.ts');
    expect($('[data-testid="diff"]')?.textContent).toContain('export const hi');
  });
});

describe('subtasks in the task card', () => {
  it('open from their row and lead back to the parent', () => {
    render(<App />);
    const { world, parent, child } = plannedRealWorld();
    child.files = [{ path: 'src/greet.ts', additions: 1, deletions: 0, status: 'added' }];
    setWorld(world);
    act(() => useUi.getState().openTask(parent.id, 'overview'));
    click(`[data-subtask="${child.id}"]`);
    expect(useUi.getState().selectedTaskId).toBe(child.id);
    expect(useUi.getState().taskTab).toBe('changes');
    expect($('[data-testid="task-parent"]')?.textContent).toContain('Add a greeting module');
    click('[data-testid="task-back"]');
    expect(useUi.getState().selectedTaskId).toBe(parent.id);
  });
});

describe('nothing opens over the guide', () => {
  it('holds the release and the office card until the guide is done', () => {
    render(<App />);
    const world = useGame.getState().world!;
    act(() => useUi.getState().startGuide());
    act(() => {
      useGame.setState({
        celebrate: { projectId: 'p1', name: 'Demo', reviews: [8, 8, 8, 8], score: 8, releasedAt: 0 },
        world: { ...world, company: { ...world.company, officeLevel: 2 } },
        lastEvents: [
          { id: 99, at: 0, kind: 'office_upgraded', key: 'ev.office_upgraded', params: { level: 2 } },
        ],
      });
    });
    expect($('[data-testid="guide"]')).not.toBeNull();
    expect($('.modal__card--release')).toBeNull();
    expect($('[data-testid="event-continue"]')).toBeNull();
    click('[data-testid="guide-skip"]');
    expect($('[data-testid="event-continue"]')).not.toBeNull();
    expect($('.modal__card--release')).not.toBeNull();
  });
});
