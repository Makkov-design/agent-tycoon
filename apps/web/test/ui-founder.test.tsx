import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { SWATCHES, createTask, createWorld, pushFounder } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { useNotify } from '../src/state/notify';
import { useGame } from '../src/state/store';
import { UI_KEY, useUi } from '../src/state/ui';
import { presetOutfit } from '../src/ui/wardrobe';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const $$ = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];

function click(el: Element | null): void {
  if (!el) throw new Error('nothing to click');
  act(() => {
    fireEvent.click(el);
  });
}

function press(key: string, init: KeyboardEventInit = {}): void {
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });
  });
}

function type(selector: string, value: string): void {
  act(() => {
    fireEvent.change($(selector)!, { target: { value } });
  });
}

/** A repository office where the owner asked something, the founder answered and a plan waits. */
function talkWorld(): { world: World; taskId: string } {
  const base = createWorld({ seed: 7, companyName: 'X' });
  const world: World = { ...base, settings: { ...base.settings, mode: 'real' } };
  const task = createTask(world, { title: 'Add a dark theme' });
  const at = Date.now() - 60_000;
  task.plan = { steps: [], summary: null, agentId: null, since: at, estimateUsd: null } as never;
  task.waiting = { since: at, agentId: null };
  pushFounder(world, { at, from: 'owner', text: 'What is slow?', line: null, via: null, taskId: null });
  pushFounder(world, {
    at,
    from: 'founder',
    text: 'The build waits on tests.',
    line: null,
    via: 'model',
    taskId: null,
  });
  pushFounder(world, {
    at,
    from: 'founder',
    text: null,
    line: { key: 'announce.plan', params: { task: 'Add a dark theme', kind: 'plan', steps: 0, agent: '' } },
    via: 'announce',
    taskId: task.id,
  });
  world.stats.founder.costUsd = 0.04;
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
    paletteOpen: false,
    founderOpen: false,
    founderSeen: null,
    personaOpen: false,
    wardrobeOpen: false,
    newTaskOpen: false,
    guide: null,
  });
  useNotify.setState({ toasts: [], card: null, queue: [] });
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

function openTalk(): { world: World; taskId: string } {
  render(<App />);
  const made = talkWorld();
  act(() => {
    useGame.getState().disconnect();
    useGame.setState({ world: made.world, send });
  });
  return made;
}

describe('the founder', () => {
  it('free text in the palette goes to the founder, and the conversation opens', () => {
    openTalk();
    press('k', { ctrlKey: true });
    type('[data-testid="palette-input"]', 'почему сборка медленная');
    const ask = $('[data-command="ask_founder"]')!;
    expect(ask.textContent).toContain('Фаундер: «почему сборка медленная»');
    press('Enter');
    expect(send).toHaveBeenCalledWith({ type: 'founder_say', text: 'почему сборка медленная' });
    expect($('[data-testid="palette"]')).toBeNull();
    expect($('[data-testid="founder-panel"]')).not.toBeNull();
  });

  it('a word that names a command still runs the command first', () => {
    openTalk();
    press('k', { ctrlKey: true });
    type('[data-testid="palette-input"]', 'команда');
    const items = $$('.palette__item').map((el) => el.dataset.command);
    expect(items[0]).toBe('dock_team');
    expect(items.at(-1)).toBe('ask_founder');
  });

  it('shows the conversation: words, Claude, an announcement in its manner, the cost, where it stands', () => {
    openTalk();
    click($('[data-testid="founder-button"]'));
    expect($('[data-testid="founder-panel"]')!.textContent).toContain('Это вы в офисе');
    expect($('[data-testid="founder-state"]')!.textContent).toBe('Ждёт вашего решения по «Add a dark theme»');
    const lines = $$('[data-testid="founder-message"]');
    expect(lines.map((l) => l.dataset.from)).toEqual(['owner', 'founder', 'founder']);
    expect(lines[0]!.textContent).toContain('What is slow?');
    expect(lines[1]!.textContent).toContain('ответ Claude');
    // The friendly manner, the default one, has its own wording for the announcement.
    expect(lines[2]!.textContent).toContain('План по «Add a dark theme» готов, глянь и одобри.');
    expect($('[data-testid="founder-cost"]')!.textContent).toContain('$0.04');
  });

  it('puts the decision under the announcement: approve the plan, or open the task', () => {
    const { world, taskId } = openTalk();
    act(() => useUi.getState().setFounderOpen(true));
    expect($('[data-testid="founder-card"]')!.dataset.kind).toBe('plan');
    click($('[data-testid="founder-card-approve"]'));
    expect(send).toHaveBeenCalledWith({ type: 'approve_plan', taskId });
    click($('[data-testid="founder-card-open"]'));
    expect(useUi.getState().selectedTaskId).toBe(taskId);
    expect(useUi.getState().founderOpen).toBe(false);
    // Once the plan is approved nothing waits: the buttons go, the task stays a link.
    const next = structuredClone(world);
    next.tasks.find((t) => t.id === taskId)!.plan = null;
    act(() => {
      useGame.setState({ world: next });
      useUi.getState().setFounderOpen(true);
    });
    expect($('[data-testid="founder-card"]')).toBeNull();
    expect($('[data-testid="founder-open-task"]')).not.toBeNull();
    expect($('[data-testid="founder-state"]')!.textContent).toBe('За своим столом, следит за командой');
  });

  it('tells what the agent asked, with its options to answer at once', () => {
    const { world, taskId } = openTalk();
    const next = structuredClone(world);
    const task = next.tasks.find((t) => t.id === taskId)!;
    task.plan = null;
    task.question = {
      text: 'Which colour?',
      options: ['Blue', 'Green'],
      agentId: null,
      since: Date.now(),
      answer: null,
    };
    pushFounder(next, {
      at: Date.now(),
      from: 'founder',
      text: null,
      line: {
        key: 'announce.question',
        params: { task: 'Add a dark theme', kind: 'question', agent: 'Ада', question: 'Which colour?' },
      },
      via: 'announce',
      taskId,
    });
    act(() => {
      useGame.setState({ world: next });
      useUi.getState().setFounderOpen(true);
    });
    const line = $$('[data-testid="founder-message"]').at(-1)!;
    expect(line.textContent).toContain('Ада спрашивает про «Add a dark theme»: «Which colour?». Подскажешь?');
    const answers = $$('[data-testid="founder-card-answer"]');
    expect(answers.map((b) => b.textContent)).toEqual(['Blue', 'Green']);
    // The agent's words wrap to the window's width, however long (bug 7).
    expect(answers.every((b) => b.classList.contains('btn--wrap'))).toBe(true);
    click(answers[1]!);
    expect(send).toHaveBeenCalledWith({ type: 'answer_question', taskId, answer: 'Green' });
  });

  it('says something from the box with Enter, and the chips say it for the owner', () => {
    openTalk();
    act(() => useUi.getState().setFounderOpen(true));
    type('[data-testid="founder-input"]', 'статус');
    act(() => {
      fireEvent.keyDown($('[data-testid="founder-input"]')!, { key: 'Enter' });
    });
    expect(send).toHaveBeenCalledWith({ type: 'founder_say', text: 'статус' });
    expect($<HTMLTextAreaElement>('[data-testid="founder-input"]')!.value).toBe('');
    click($('[data-testid="founder-chip-waiting"]'));
    expect(send).toHaveBeenLastCalledWith({ type: 'founder_say', text: 'Что ждёт?' });
    // One plan waits, so the chip to approve it is there; the new-task chip opens the form.
    click($('[data-testid="founder-chip-approve"]'));
    expect(send).toHaveBeenLastCalledWith({ type: 'founder_say', text: 'Одобри план' });
    expect($('[data-testid="founder-chip-accept"]')).toBeNull();
    click($('[data-testid="founder-chip-newTask"]'));
    expect(useUi.getState().newTaskOpen).toBe(true);
    expect($('[data-testid="founder-panel"]')).toBeNull();
  });

  it('shows that it is thinking', () => {
    const { world } = openTalk();
    act(() => useUi.getState().setFounderOpen(true));
    expect($('[data-testid="founder-busy"]')).toBeNull();
    act(() =>
      useGame.setState({
        world: {
          ...world,
          founder: { ...world.founder, conversation: { ...world.founder.conversation, busy: true } },
        },
      }),
    );
    expect($('[data-testid="founder-busy"]')!.textContent).toBe('Фаундер думает…');
    expect($('[data-testid="founder-state"]')!.textContent).toBe('Фаундер думает…');
  });

  it('counts what it said since the owner last looked', () => {
    const { world } = openTalk();
    expect($('[data-testid="founder-unread"]')).toBeNull();
    const next = structuredClone(world);
    pushFounder(next, {
      at: Date.now(),
      from: 'founder',
      text: null,
      line: { key: 'announce.review', params: { task: 'Add a dark theme' } },
      via: 'announce',
      taskId: null,
    });
    act(() => useGame.setState({ world: next }));
    expect($('[data-testid="founder-unread"]')!.textContent).toBe('1');
    click($('[data-testid="founder-button"]'));
    expect($('[data-testid="founder-unread"]')).toBeNull();
    click($('[data-testid="founder-button"]'));
    expect($('[data-testid="founder-unread"]')).toBeNull();
  });

  it('A opens it, Escape closes it', () => {
    openTalk();
    press('a');
    expect($('[data-testid="founder-panel"]')).not.toBeNull();
    press('Escape');
    expect($('[data-testid="founder-panel"]')).toBeNull();
  });

  it('in the demo it answers a quick command in the conversation, in its manner', () => {
    render(<App />);
    expect(useGame.getState().world).not.toBeNull();
    press('k', { ctrlKey: true });
    type('[data-testid="palette-input"]', 'статус');
    press('Enter');
    const lines = $$('[data-testid="founder-message"]');
    expect(lines).toHaveLength(2);
    expect(lines[1]!.textContent).toContain('Смотри: открытых задач');
    expect($('[data-testid="founder-cost"]')).toBeNull();
  });
});

describe('«Character»', () => {
  it('opens from the conversation and sends only what changed', () => {
    const { world } = openTalk();
    act(() => useUi.getState().setFounderOpen(true));
    click($('[data-testid="founder-persona"]'));
    expect($('[data-testid="persona-dialog"]')).not.toBeNull();
    expect($<HTMLInputElement>('[data-testid="persona-name"]')!.value).toBe('');
    type('[data-testid="persona-name"]', 'Вега');
    click($('[data-testid="persona-manner-bold"]'));
    click($('[data-testid="persona-address-formal"]'));
    click($('[data-testid="persona-report-all"]'));
    act(() => {
      fireEvent.submit($('[data-testid="persona-dialog"]')!);
    });
    expect(send).toHaveBeenCalledWith({
      type: 'set_founder',
      name: 'Вега',
      persona: { manner: 'bold', address: 'formal', reportAll: true },
    });
    expect($('[data-testid="persona-dialog"]')).toBeNull();
    // Nothing changed: nothing is sent.
    send.mockReset();
    act(() => useUi.getState().setPersonaOpen(true));
    click($('[data-testid="persona-save"]'));
    expect(send).not.toHaveBeenCalled();
    expect(world.founder.persona.manner).toBe('friendly');
  });

  it('shows the own words box for the custom manner and the brain behind a disclosure', () => {
    openTalk();
    act(() => useUi.getState().setPersonaOpen(true));
    expect($('[data-testid="persona-custom"]')).toBeNull();
    click($('[data-testid="persona-manner-custom"]'));
    type('[data-testid="persona-custom"]', 'Говори как пират');
    click($('[data-testid="persona-brain"] summary'));
    click($('[data-testid="persona-brain-sonnet"]'));
    click($('[data-testid="persona-save"]'));
    expect(send).toHaveBeenCalledWith({
      type: 'set_founder',
      persona: { manner: 'custom', custom: 'Говори как пират', brain: 'sonnet' },
    });
  });

  it('the start screen asks for the founder along with the company', () => {
    render(<App />);
    act(() => useGame.setState({ onboarding: true }));
    expect($('[data-testid="start-founder"]')).not.toBeNull();
  });
});

describe('«Dress up»', () => {
  it('shows the founder as the office draws it, and the wardrobe dresses it slot by slot', () => {
    const { world } = openTalk();
    act(() => useUi.getState().setFounderOpen(true));
    const portrait = $<HTMLImageElement>('[data-testid="founder-portrait"]')!;
    expect(portrait.src).toMatch(/^data:image\/png;base64,/);
    expect(portrait.dataset.frame).toBe('head');
    expect($<HTMLImageElement>('[data-testid="topbar-portrait"]')!.src).toBe(portrait.src);
    click($('[data-testid="founder-wardrobe"]'));
    expect($('[data-testid="wardrobe-dialog"]')).not.toBeNull();
    const mannequin = () => $<HTMLImageElement>('[data-testid="wardrobe-mannequin"]')!;
    const before = mannequin().src;
    expect(before).toMatch(/^data:image\/png;base64,/);
    expect(mannequin().dataset.frame).toBe('full');
    // The body first: a skin swatch changes the mannequin at once.
    expect($('[data-testid="wardrobe-pane-body"]')).not.toBeNull();
    const skin = SWATCHES.skin.find((c) => c !== world.founder.look.skin)!;
    click($(`[data-testid="wardrobe-skin-color-${skin.slice(1)}"]`));
    expect(mannequin().src).not.toBe(before);
    expect($(`[data-testid="wardrobe-skin-color-${skin.slice(1)}"]`)?.className).toContain('is-on');
    click($('[data-testid="wardrobe-tab-clothes"]'));
    expect($('[data-testid="wardrobe-pane-body"]')).toBeNull();
    click($('[data-testid="wardrobe-top-suit"]'));
    click($('[data-testid="wardrobe-top-color-2f3542"]'));
    click($('[data-testid="wardrobe-tab-extras"]'));
    click($('[data-testid="wardrobe-glasses-round"]'));
    // A pose only changes the picture, not the outfit.
    const dressed = mannequin().src;
    click($('[data-testid="wardrobe-pose-wave"]'));
    expect(mannequin().src).not.toBe(dressed);
    click($('[data-testid="wardrobe-save"]'));
    expect(send).toHaveBeenCalledWith({
      type: 'set_founder',
      look: { ...world.founder.look, skin, top: { style: 'suit', color: '#2f3542' }, glasses: 'round' },
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect($('[data-testid="wardrobe-dialog"]')).toBeNull();
  });

  it('sends nothing when nothing changed; «as is» undoes; an outfit dresses the whole person', () => {
    const { world } = openTalk();
    act(() => useUi.getState().setWardrobeOpen(true));
    click($('[data-testid="wardrobe-save"]'));
    expect(send).not.toHaveBeenCalled();
    act(() => useUi.getState().setWardrobeOpen(true));
    expect($<HTMLButtonElement>('[data-testid="wardrobe-reset"]')!.disabled).toBe(true);
    click($('[data-testid="wardrobe-preset-corporate"]'));
    expect($<HTMLButtonElement>('[data-testid="wardrobe-reset"]')!.disabled).toBe(false);
    click($('[data-testid="wardrobe-reset"]'));
    click($('[data-testid="wardrobe-save"]'));
    expect(send).not.toHaveBeenCalled();
    act(() => useUi.getState().setWardrobeOpen(true));
    click($('[data-testid="wardrobe-preset-corporate"]'));
    click($('[data-testid="wardrobe-save"]'));
    expect(send).toHaveBeenCalledWith({
      type: 'set_founder',
      look: presetOutfit('corporate', world.founder.look),
    });
    // Its own colour, from the picker.
    send.mockReset();
    act(() => useUi.getState().setWardrobeOpen(true));
    click($('[data-testid="wardrobe-tab-hair"]'));
    type('[data-testid="wardrobe-hair-custom"]', '#ABCDEF');
    click($('[data-testid="wardrobe-save"]'));
    expect(send).toHaveBeenCalledWith({
      type: 'set_founder',
      look: { ...world.founder.look, hair: { ...world.founder.look.hair, color: '#abcdef' } },
    });
  });

  it('the line an old save gets offers to dress up, with the button under it and no time', () => {
    render(<App />);
    const world = createWorld({ seed: 7, companyName: 'X' });
    pushFounder(world, {
      at: 0,
      from: 'founder',
      text: null,
      line: { key: 'founder.dress_up' },
      via: 'announce',
      taskId: null,
    });
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world, send });
    });
    act(() => useUi.getState().setFounderOpen(true));
    const line = $('[data-testid="founder-message"]')!;
    expect(line.textContent).toContain('«Переодеться»');
    expect(line.textContent).toContain('нажми');
    expect(line.querySelector('.num')).toBeNull();
    click($('[data-testid="founder-card-dress"]'));
    expect($('[data-testid="wardrobe-dialog"]')).not.toBeNull();
  });

  it('opens from the palette and from «Character»', () => {
    openTalk();
    press('k', { ctrlKey: true });
    type('[data-testid="palette-input"]', 'Переодеться');
    expect($('[data-command="wardrobe"]')?.textContent).toContain('Переодеться: Фаундер');
    press('Enter');
    expect($('[data-testid="wardrobe-dialog"]')).not.toBeNull();
    act(() => useUi.getState().setWardrobeOpen(false));
    act(() => useUi.getState().setPersonaOpen(true));
    click($('[data-testid="persona-wardrobe"]'));
    expect($('[data-testid="wardrobe-dialog"]')).not.toBeNull();
    expect($('[data-testid="persona-dialog"]')).not.toBeNull();
  });
});
