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
import { pick } from './pick';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const $$ = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];

function click(el: Element | null): void {
  if (!el) throw new Error('nothing to click');
  act(() => {
    fireEvent.click(el);
  });
}

/** A repository office whose PM has proposed a two-step plan for «Add a dark theme». */
function planWorld(): { world: World; taskId: string } {
  const base = createWorld({ seed: 11, companyName: 'X' });
  const real: World = { ...base, settings: { ...base.settings, mode: 'real' } };
  const task = createTask(real, { title: 'Add a dark theme' });
  const pm = real.agents.find((a) => a.role === 'pm') ?? real.agents[0]!;
  const world: World = {
    ...real,
    tasks: real.tasks.map((t) =>
      t.id === task.id
        ? {
            ...t,
            status: 'backlog',
            plan: {
              summary: 'Colours first, then the switch.',
              agentId: pm.id,
              steps: [
                {
                  title: 'Colour tokens',
                  description: 'Dark values',
                  role: 'designer',
                  effort: 100,
                  estimateUsd: null,
                },
                { title: 'Theme switch', description: '', role: 'developer', effort: 150, estimateUsd: null },
              ],
            },
            planFeedback: 'Keep it small',
            waiting: { since: Date.now() - 3 * 60_000, agentId: pm.id },
          }
        : t,
    ),
  };
  return { world, taskId: task.id };
}

const send = vi.fn();

beforeEach(async () => {
  await i18n.changeLanguage('ru');
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.stubEnv('VITE_BACKEND', 'local');
  useGame.setState({ onboarding: false, panel: null, celebrate: null, tour: null, selectedAgentId: null });
  useUi.setState({ docks: { team: true, tasks: true, feed: false }, selectedTaskId: null, queueOpen: false });
  useNotify.setState({ toasts: [], card: null, queue: [] });
  send.mockReset();
});

const realSend = useGame.getState().send;

afterEach(() => {
  useGame.setState({ send: realSend });
  cleanup();
  useGame.getState().disconnect();
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.unstubAllEnvs();
});

function open(): { world: World; taskId: string } {
  render(<App />);
  const made = planWorld();
  act(() => {
    useGame.getState().disconnect();
    useGame.setState({ world: made.world, send });
  });
  act(() => useUi.getState().openTask(made.taskId));
  return made;
}

describe('plan approval', () => {
  it('shows the waiting plan with its steps, the PM, the last reason and no estimate yet', () => {
    open();
    const card = $('[data-testid="plan-card"]')!;
    expect(card.textContent).toContain('План ждёт вашего одобрения');
    expect(card.textContent).toContain('Colours first, then the switch.');
    expect($('[data-testid="plan-feedback"]')!.textContent).toContain('Keep it small');
    expect($$('[data-testid="plan-step"]')).toHaveLength(2);
    expect($('[data-testid="plan-total"]')!.textContent).toBe(
      'Оценки пока нет: в офисе ещё нет готовых подзадач',
    );
  });

  it('approves the plan as it is', () => {
    const { taskId } = open();
    click($('[data-testid="plan-approve"]'));
    expect(send).toHaveBeenCalledWith({ type: 'approve_plan', taskId });
  });

  it('approves an edited plan: a step removed, another renamed and reassigned', () => {
    const { taskId } = open();
    click($$('[data-testid="plan-remove"]')[0]!);
    const title = $<HTMLInputElement>('.plan-step__title')!;
    act(() => {
      fireEvent.change(title, { target: { value: 'Theme switch and colours' } });
    });
    pick('.plan-step__role', 'architect');
    const approve = $('[data-testid="plan-approve"]')!;
    expect(approve.textContent).toContain('Одобрить с правками');
    click(approve);
    expect(send).toHaveBeenCalledWith({
      type: 'approve_plan',
      taskId,
      steps: [{ title: 'Theme switch and colours', description: '', role: 'architect', effort: 150 }],
    });
  });

  it('a step without a title cannot be approved', () => {
    open();
    act(() => {
      fireEvent.change($<HTMLInputElement>('.plan-step__title')!, { target: { value: '  ' } });
    });
    expect($<HTMLButtonElement>('[data-testid="plan-approve"]')!.disabled).toBe(true);
  });

  it('sends the plan back to the PM with a reason', () => {
    const { taskId } = open();
    click($('[data-testid="plan-redo"]'));
    const send_back = $<HTMLButtonElement>('[data-testid="plan-send-back"]')!;
    expect(send_back.disabled).toBe(true);
    act(() => {
      fireEvent.change($('[data-testid="plan-reason"]')!, { target: { value: 'Tests first' } });
    });
    click(send_back);
    expect(send).toHaveBeenCalledWith({ type: 'reject_plan', taskId, reason: 'Tests first' });
  });

  it('the queue lists the plan with its steps and opens it', () => {
    const { taskId } = open();
    act(() => useUi.getState().openTask(null));
    click($('[data-testid="queue-button"]'));
    const item = $('[data-testid="queue-item-plan"]')!;
    expect(item.textContent).toContain('План по «Add a dark theme» ждёт одобрения');
    expect(item.textContent).toContain('Подзадач в плане: 2');
    click($('[data-testid="queue-plan"]'));
    expect(useUi.getState().selectedTaskId).toBe(taskId);
    expect($('[data-testid="plan-card"]')).not.toBeNull();
  });
});
