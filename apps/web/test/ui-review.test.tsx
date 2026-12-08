import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createTask, createWorld } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { useNotify } from '../src/state/notify';
import { useReview } from '../src/state/review';
import { useGame } from '../src/state/store';
import { UI_KEY, useUi } from '../src/state/ui';
import { taskCost } from '../src/state/details';
import { diffKinds, headerPath, newLineNumbers } from '../src/ui/TaskCard';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const $$ = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];

function click(el: Element | null): void {
  if (!el) throw new Error('nothing to click');
  act(() => {
    fireEvent.click(el);
  });
}

const DIFF = [
  '--- a/src/theme.ts',
  '+++ b/src/theme.ts',
  '@@ -3,3 +3,4 @@ export const theme = {',
  '   light: true,',
  '-  dark: false,',
  '+  dark: true,',
  '+  contrast: 1,',
  ' };',
].join('\n');

/** A repository office whose finished «Add a dark theme» waits for the owner's review. */
function reviewWorld(check: 'passed' | 'failed' = 'passed'): { world: World; taskId: string } {
  const base = createWorld({ seed: 12, companyName: 'X' });
  const real: World = { ...base, settings: { ...base.settings, mode: 'real' } };
  const task = createTask(real, { title: 'Add a dark theme' });
  const world: World = {
    ...real,
    tasks: real.tasks.map((t) =>
      t.id === task.id
        ? {
            ...t,
            status: 'review',
            ownerReview: 'waiting',
            waiting: { since: Date.now() - 2 * 60_000, agentId: null },
            files: [{ path: 'src/theme.ts', status: 'modified', additions: 2, deletions: 1 }],
            diff: DIFF,
            check: {
              command: 'pnpm test',
              state: check,
              exitCode: check === 'passed' ? 0 : 1,
              output: check === 'passed' ? '12 passed' : '1 failed: theme.test.ts',
              at: Date.now() - 60_000,
              durationMs: 12_000,
            },
          }
        : t,
    ),
  };
  return { world, taskId: task.id };
}

const send = vi.fn();
const realSend = useGame.getState().send;

beforeEach(async () => {
  await i18n.changeLanguage('ru');
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.stubEnv('VITE_BACKEND', 'local');
  useGame.setState({ onboarding: false, panel: null, celebrate: null, tour: null, selectedAgentId: null });
  useUi.setState({
    docks: { team: true, tasks: true, feed: false },
    selectedTaskId: null,
    queueOpen: false,
    guide: null,
  });
  useNotify.setState({ toasts: [], card: null, queue: [] });
  useReview.setState({ drafts: {} });
  send.mockReset();
});

afterEach(() => {
  useGame.setState({ send: realSend });
  cleanup();
  useGame.getState().disconnect();
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.unstubAllEnvs();
});

function open(check?: 'passed' | 'failed'): { world: World; taskId: string } {
  render(<App />);
  const made = reviewWorld(check);
  act(() => {
    useGame.getState().disconnect();
    useGame.setState({ world: made.world, send });
  });
  act(() => useUi.getState().openTask(made.taskId));
  return made;
}

describe('owner review', () => {
  it('numbers the lines of the new file from the hunk header', () => {
    expect(newLineNumbers(DIFF.split('\n'))).toEqual([null, null, null, 3, null, 4, 5, 6]);
  });

  it('a line inside a hunk is a change even when it starts like a header', () => {
    const lines = [
      '--- a/notes.md',
      '+++ b/notes.md',
      '@@ -1,2 +1,2 @@',
      '--- old rule',
      '+++ new rule',
      ' end',
      '--- a/b.md',
      '+++ b/b.md',
      '@@ -1 +1 @@',
      '-x',
      '+y',
    ];
    expect(diffKinds(lines)).toEqual([
      'meta',
      'meta',
      'hunk',
      'del',
      'add',
      'ctx',
      'meta',
      'meta',
      'hunk',
      'del',
      'add',
    ]);
    expect(newLineNumbers(lines)).toEqual([null, null, null, null, 1, 2, null, null, null, null, 1]);
  });

  it("the no-newline marker and the next file's header lines get no number", () => {
    const lines = [
      '--- a/two.txt',
      '+++ b/two.txt',
      '@@ -1,2 +1,2 @@',
      ' one',
      '-two',
      '+TWO',
      '\\ No newline at end of file',
      'diff --git a/c.txt b/c.txt',
      'index 1234567..89abcde 100644',
    ];
    expect(diffKinds(lines)).toEqual(['meta', 'meta', 'hunk', 'ctx', 'del', 'add', 'meta', 'meta', 'meta']);
    expect(newLineNumbers(lines)).toEqual([null, null, null, 1, null, 2, null, null, null]);
  });

  it("a finished task's cost already holds its subtasks'", () => {
    const { world, taskId } = reviewWorld();
    const task = world.tasks.find((t) => t.id === taskId)!;
    const child = { ...task, id: 'c', parentId: task.id, costUsd: 0.5 };
    expect(taskCost({ ...task, status: 'in_progress', costUsd: 0.25 }, [child])).toBe(0.75);
    expect(taskCost({ ...task, status: 'done', costUsd: 0.75 }, [child])).toBe(0.75);
  });

  it('reads the exact path from a diff header, so a.ts never matches a.tsx', () => {
    expect(headerPath('--- a/src/a.tsx')).toBe('src/a.tsx');
    expect(headerPath('+++ b/src/a.ts\t2026-10-10')).toBe('src/a.ts');
    expect(headerPath('--- /dev/null')).toBeNull();
    expect(headerPath('@@ -1 +1 @@')).toBeNull();
  });

  it('shows the review card and the green check on the task card', () => {
    open();
    const card = $('[data-testid="review-card"]')!;
    expect(card.textContent).toContain('Работа ждёт вашего ревью');
    expect(card.textContent).toContain('Файлов изменено: 1');
    expect($('[data-testid="task-check"]')!.textContent).toContain('Проверка зелёная');
    expect($('[data-testid="task-check"]')!.textContent).toContain('pnpm test');
    expect($<HTMLButtonElement>('[data-testid="review-send-back"]')!.disabled).toBe(true);
  });

  it('opens the page the agents made from the review card, and offers nothing without a page', () => {
    // No page among the changed files: nothing to open in a browser.
    open();
    expect($('[data-testid="open-result"]')).toBeNull();
    cleanup();

    render(<App />);
    const made = reviewWorld();
    const world: World = {
      ...made.world,
      tasks: made.world.tasks.map((t) =>
        t.id === made.taskId
          ? {
              ...t,
              branch: 'agent-tycoon/t1-vizitka',
              files: [
                { path: 'site/about.html', status: 'added', additions: 9, deletions: 0 },
                { path: 'site/index.html', status: 'added', additions: 20, deletions: 0 },
                { path: 'site/style.css', status: 'added', additions: 12, deletions: 0 },
              ],
            }
          : t,
      ),
    };
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world, send });
    });
    act(() => useUi.getState().openTask(made.taskId));
    const links = $$('[data-testid="open-result"]');
    // Once, on the review card: the branch row leaves it to the card while the work waits.
    expect(links).toHaveLength(1);
    const link = links[0] as HTMLAnchorElement;
    expect(link.closest('[data-testid="review-card"]')).not.toBeNull();
    expect(link.textContent).toContain('Открыть результат');
    expect(link.getAttribute('href')).toBe(`/result/${made.taskId}/site/index.html`);
    expect(link.target).toBe('_blank');
  });

  it('the review card is its own column, not a score row', () => {
    open();
    const card = $('[data-testid="review-card"]')!;
    expect(card.classList.contains('owner-review')).toBe(true);
    expect(card.classList.contains('review')).toBe(false);
  });

  it('does not say the check passed when none ran', () => {
    render(<App />);
    const made = reviewWorld();
    const world: World = {
      ...made.world,
      tasks: made.world.tasks.map((t) => (t.id === made.taskId ? { ...t, check: null } : t)),
    };
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world, send });
    });
    act(() => useUi.getState().openTask(made.taskId));
    const card = $('[data-testid="review-card"]')!;
    expect(card.textContent).toContain('Зелёной проверки не было');
    expect(card.textContent).not.toContain('Проверка прошла');
  });

  it('shows the number a task goes by on its row and card', () => {
    const { taskId } = open();
    const n = taskId.replace(/^\D+/, '');
    expect($('.card__title')!.textContent).toContain(`#${n}`);
    act(() => useUi.getState().openTask(null));
    expect($$('.row__title').some((r) => r.textContent?.includes(`#${n} Add a dark theme`))).toBe(true);
  });

  it('accepts the work', () => {
    const { taskId } = open();
    click($('[data-testid="review-accept"]'));
    expect(send).toHaveBeenCalledWith({ type: 'accept_work', taskId });
  });

  it('sends the work back with a comment on a line, one on the file and a note', () => {
    const { taskId } = open();
    click($('[data-testid="review-open-changes"]'));
    expect(useUi.getState().taskTab).toBe('changes');
    click($('[data-line="5"]'));
    act(() => {
      fireEvent.change($('[data-testid="diff-comment-text"]')!, { target: { value: 'Why 1?' } });
    });
    act(() => {
      fireEvent.submit($('[data-testid="diff-comment-form"]')!);
    });
    expect($$('[data-testid="diff-note"]').map((n) => n.textContent?.trim())).toEqual(['Why 1?']);
    click($('[data-testid="diff-comment-file"]'));
    act(() => {
      fireEvent.change($('[data-testid="diff-comment-text"]')!, { target: { value: 'Add a test' } });
    });
    act(() => {
      fireEvent.submit($('[data-testid="diff-comment-form"]')!);
    });
    act(() => useUi.getState().openTask(taskId, 'overview'));
    expect($$('.review-comment')).toHaveLength(2);
    act(() => {
      fireEvent.change($('[data-testid="review-note"]')!, { target: { value: 'Keep it small' } });
    });
    const back = $<HTMLButtonElement>('[data-testid="review-send-back"]')!;
    expect(back.textContent).toContain('Вернуть с замечаниями (2)');
    click(back);
    expect(send).toHaveBeenCalledWith({
      type: 'request_changes',
      taskId,
      comments: [
        { path: 'src/theme.ts', line: 5, text: 'Why 1?' },
        { path: 'src/theme.ts', line: null, text: 'Add a test' },
      ],
      note: 'Keep it small',
    });
    expect(useReview.getState().drafts[taskId]).toBeUndefined();
  });

  it('the guide says the work now waits for the owner', () => {
    const { taskId } = open();
    act(() => useUi.setState({ guide: { taskId, step: 2 } }));
    expect($('[data-testid="guide-yours"]')!.textContent).toContain('работа готова и ждёт вашего ревью');
    expect($('[data-testid="guide-wait"]')).toBeNull();
  });

  it('a red check shows its output', () => {
    open('failed');
    expect($('[data-testid="task-check"]')!.textContent).toContain('Проверка красная');
    expect($('[data-testid="check-output"]')!.textContent).toContain('1 failed: theme.test.ts');
  });

  it('the queue lists the review and opens it', () => {
    const { taskId } = open();
    act(() => useUi.getState().openTask(null));
    click($('[data-testid="queue-button"]'));
    expect($('[data-testid="queue-item-review"]')!.textContent).toContain(
      'Работа по «Add a dark theme» ждёт вашего ревью',
    );
    // One column: the button sits under the text, not beside it squeezing the words.
    expect($('[data-testid="queue-review"]')!.closest('.q__actions')!.parentElement!.className).toBe(
      'q__body',
    );
    click($('[data-testid="queue-review"]'));
    expect(useUi.getState().selectedTaskId).toBe(taskId);
    expect($('[data-testid="review-card"]')).not.toBeNull();
  });
});

describe('an agent asks', () => {
  function asked(): { world: World; taskId: string; agentName: string } {
    const base = createWorld({ seed: 13, companyName: 'X' });
    const real: World = { ...base, settings: { ...base.settings, mode: 'real' } };
    const task = createTask(real, { title: 'Add a dark theme' });
    const dev = real.agents.find((a) => a.role === 'developer') ?? real.agents[0]!;
    const world: World = {
      ...real,
      tasks: real.tasks.map((t) =>
        t.id === task.id
          ? {
              ...t,
              status: 'in_progress',
              question: {
                text: 'Which colour for links?',
                options: ['Blue', 'Green'],
                agentId: dev.id,
                since: Date.now() - 60_000,
                answer: null,
              },
            }
          : t,
      ),
    };
    return { world, taskId: task.id, agentName: dev.name };
  }

  function show() {
    render(<App />);
    const made = asked();
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world: made.world, send });
    });
    act(() => useUi.getState().openTask(made.taskId));
    return made;
  }

  it('answers with an offered option from the task card', () => {
    const { taskId, agentName } = show();
    const box = $('[data-testid="question"]')!;
    expect(box.textContent).toContain('Which colour for links?');
    expect(box.textContent).toContain(agentName);
    click($$('[data-testid="question-option"]')[1]!);
    expect(send).toHaveBeenCalledWith({ type: 'answer_question', taskId, answer: 'Green' });
  });

  it('answers in the owner’s own words', () => {
    const { taskId } = show();
    act(() => {
      fireEvent.change($('[data-testid="question-answer"]')!, { target: { value: 'Use the brand colour' } });
    });
    click($('[data-testid="question-send"]'));
    expect(send).toHaveBeenCalledWith({ type: 'answer_question', taskId, answer: 'Use the brand colour' });
  });

  it('a subtask stops saying it waits for the owner once the question is answered', () => {
    render(<App />);
    const { world, taskId } = asked();
    const top = world.tasks.find((t) => t.id === taskId)!;
    const question = top.question!;
    const sub = {
      ...top,
      id: `${taskId}-1`,
      parentId: taskId,
      title: 'Colour tokens',
      role: 'developer' as const,
    };
    const tasks = (answer: string | null): World['tasks'] => [
      ...world.tasks.map((t) => (t.id === taskId ? { ...t, question: null } : t)),
      { ...sub, question: { ...question, answer } },
    ];
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world: { ...world, tasks: tasks(null) }, send });
    });
    act(() => useUi.getState().openTask(taskId));
    const row = () => $(`[data-subtask="${sub.id}"]`)!;
    expect(row().querySelector('.tag--you')).not.toBeNull();
    act(() => useGame.setState({ world: { ...world, tasks: tasks('Blue') } }));
    expect(row().querySelector('.tag--you')).toBeNull();
  });

  it('the queue shows the question and answers it there', () => {
    const { taskId } = show();
    act(() => useUi.getState().openTask(null));
    click($('[data-testid="queue-button"]'));
    const item = $('[data-testid="queue-item-question"]')!;
    expect(item.textContent).toContain('«Which colour for links?» Ответьте, и агент продолжит.');
    // The agent's answers wrap to the queue's width, however long it made them (bug 7).
    for (const option of item.querySelectorAll('[data-testid="question-option"]'))
      expect(option.classList).toContain('btn--wrap');
    click(item.querySelector('[data-testid="question-option"]'));
    expect(send).toHaveBeenCalledWith({ type: 'answer_question', taskId, answer: 'Blue' });
  });
});

describe('QA still objects (decision 55)', () => {
  function disputed(): { world: World; taskId: string; subId: string; qaName: string } {
    const base = createWorld({ seed: 13, companyName: 'X' });
    const real: World = { ...base, settings: { ...base.settings, mode: 'real' } };
    const task = createTask(real, { title: 'Add a dark theme' });
    const sub = createTask(real, { title: 'Colour tokens', parentId: task.id });
    const qa = real.agents.find((a) => a.role === 'qa') ?? real.agents[0]!;
    const since = Date.now() - 3 * 60_000;
    const world: World = {
      ...real,
      tasks: real.tasks.map((t) =>
        t.id === task.id
          ? { ...t, status: 'in_progress' }
          : t.id === sub.id
            ? {
                ...t,
                status: 'review',
                reworks: 2,
                reviewNotes: 'No test for the dark palette.',
                dispute: {
                  notes: 'No test for the dark palette.',
                  bugs: 1,
                  reviewerId: qa.id,
                  since,
                  rounds: 2,
                },
                waiting: { since, agentId: qa.id },
              }
            : t,
      ),
    };
    return { world, taskId: task.id, subId: sub.id, qaName: qa.name };
  }

  function show() {
    render(<App />);
    const made = disputed();
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world: made.world, send });
    });
    return made;
  }

  it('the task card shows QA’s objections and settles them, with a word of the owner’s own', () => {
    const { taskId, subId, qaName } = show();
    act(() => useUi.getState().openTask(taskId));
    const box = $('[data-testid="dispute"]')!;
    expect(box.textContent).toContain('No test for the dark palette.');
    expect(box.textContent).toContain(`Работа возвращалась 2 раза, и ${qaName} всё ещё против`);
    expect($(`[data-subtask="${subId}"] .tag--you`)).not.toBeNull();
    act(() => {
      fireEvent.change($('[data-testid="dispute-note"]')!, { target: { value: 'Add the test' } });
    });
    click($('[data-testid="dispute-rework"]'));
    expect(send).toHaveBeenCalledWith({
      type: 'settle_dispute',
      taskId: subId,
      decision: 'rework',
      note: 'Add the test',
    });
    click($('[data-testid="dispute-accept"]'));
    expect(send).toHaveBeenCalledWith({ type: 'settle_dispute', taskId: subId, decision: 'accept' });
  });

  it('the queue says why it waits and when it leaves, and settles it there', () => {
    const { subId } = show();
    click($('[data-testid="queue-button"]'));
    const item = $('[data-testid="queue-item-dispute"]')!;
    expect(item.textContent).toContain('QA всё ещё против работы по «Add a dark theme»');
    expect(item.textContent).toContain(
      'QA вернул работу 2 раза и всё ещё против: «No test for the dark palette.». Примите как есть или дайте ещё круг.',
    );
    expect(item.textContent).toContain('ждёт 3 мин');
    expect(item.querySelector('[data-testid="queue-until"]')!.textContent).toBe(
      'Уйдёт из списка, когда вы примете работу как есть или дадите ещё круг.',
    );
    click(item.querySelector('[data-testid="dispute-accept"]'));
    expect(send).toHaveBeenCalledWith({ type: 'settle_dispute', taskId: subId, decision: 'accept' });
  });

  it('every item in the queue says what takes it off the list', () => {
    render(<App />);
    const { world } = reviewWorld();
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world, send });
    });
    click($('[data-testid="queue-button"]'));
    expect($('[data-testid="queue-item-review"] [data-testid="queue-until"]')!.textContent).toBe(
      'Уйдёт из списка, когда вы примете работу или вернёте её с замечаниями.',
    );
  });
});
