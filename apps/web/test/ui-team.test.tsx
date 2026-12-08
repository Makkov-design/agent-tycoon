import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { BALANCE } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { useGame } from '../src/state/store';
import { UI_KEY, useUi } from '../src/state/ui';
import { applyPreset, EMPTY_DRAFT, profileChange, profileOf } from '../src/ui/ProfileFields';
import { pick } from './pick';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);

function click(selector: string): void {
  const el = $(selector);
  if (!el) throw new Error(`no ${selector}`);
  act(() => {
    fireEvent.click(el);
  });
}

function type(selector: string, value: string): void {
  const el = $(selector);
  if (!el) throw new Error(`no ${selector}`);
  act(() => {
    fireEvent.change(el, { target: { value } });
  });
}

function submit(selector: string): void {
  const el = $(selector);
  if (!el) throw new Error(`no ${selector}`);
  act(() => {
    fireEvent.submit(el);
  });
}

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

const world = () => useGame.getState().world!;

describe('profile drafts', () => {
  it('turns empty fields into the office setting and sends only what changed', () => {
    expect(profileOf({ model: '  ', effort: '', notes: '' })).toEqual({
      model: null,
      effort: null,
      notes: '',
    });
    const before = { model: null, effort: 'high' as const, notes: 'a' };
    expect(profileChange(before, { model: '', effort: 'high', notes: 'a' })).toEqual({});
    // The server trims notes: a trailing space is no change.
    expect(profileChange(before, { model: '', effort: 'high', notes: 'a \n' })).toEqual({});
    expect(profileChange(before, { model: ' m ', effort: '', notes: 'b' })).toEqual({
      model: 'm',
      effort: null,
      notes: 'b',
    });
    const careful = applyPreset({ ...EMPTY_DRAFT, model: 'x' }, 'careful', 'tests');
    expect(careful).toEqual({ model: 'x', effort: 'high', notes: 'tests' });
    expect(applyPreset(careful, 'office', 'ignored')).toEqual({ model: 'x', effort: '', notes: '' });
  });
});

describe('hiring', () => {
  it('hires in two steps: the role, then a name and a way of working, and opens the new card', () => {
    render(<App />);
    const before = world().agents.length;
    // «+ Hire» in the team panel opens hiring alone: no office level, no team list.
    click('[data-testid="team-hire"]');
    expect(useGame.getState().panel).toBe('hire');
    const dialog = () => $('[data-testid="hire-form"]')!;
    expect(dialog().textContent).toContain('Роль');
    expect(dialog().textContent).not.toContain('Уровень офиса');
    expect(dialog().querySelector('.avatar')).toBeNull();
    // Each role says what it does and how many the team already has.
    const qa = world().agents.filter((a) => a.role === 'qa').length;
    expect($('label:has([data-testid="hire-role-qa"])')?.textContent).toContain(
      qa > 0 ? `в команде: ${qa}` : 'пока нет',
    );
    expect($('[data-testid="hire-count"]')?.textContent).toBe(`В команде ${before} из ${BALANCE.maxAgents}`);
    // The profile step is not there yet.
    expect($('[data-testid="hire-name"]')).toBeNull();

    click('[data-testid="hire-role-qa"]');
    click('[data-testid="hire-next"]');
    expect($('[data-testid="hire-who"]')?.textContent).toContain('Тестировщик');
    type('[data-testid="hire-name"]', 'Ада');
    click('[data-testid="hire-style-careful"]');
    expect($<HTMLInputElement>('[data-testid="hire-style-careful"]')?.checked).toBe(true);
    // Model, effort and notes are folded away, with what they are set to on the fold.
    expect($('[data-testid="hire-advanced"]')?.textContent).toContain('высокое');
    expect($('[data-testid="hire-advanced"]')?.textContent).toContain('есть заметки');
    type('[data-testid="profile-model"]', 'claude-sonnet-5-5');
    expect($<HTMLTextAreaElement>('[data-testid="profile-notes"]')?.value).toContain('тесты');
    submit('[data-testid="hire-form"]');

    const agents = world().agents;
    expect(agents).toHaveLength(before + 1);
    const hired = agents[agents.length - 1]!;
    expect(hired).toMatchObject({ role: 'qa', name: 'Ада' });
    expect(hired.profile).toMatchObject({ model: 'claude-sonnet-5-5', effort: 'high' });
    expect(hired.profile.notes).toContain('тесты');
    // The dialog closes and the newcomer's card opens over the office.
    expect(useGame.getState().panel).toBeNull();
    expect(useGame.getState().selectedAgentId).toBe(hired.id);
    expect($('[data-testid="agent-card"]')?.textContent).toContain('Ада');
  });

  it('goes back to the role, and a hand-made effort chooses no preset', () => {
    render(<App />);
    act(() => useGame.getState().openPanel('hire'));
    click('[data-testid="hire-role-designer"]');
    click('[data-testid="hire-next"]');
    expect($<HTMLInputElement>('[data-testid="hire-style-office"]')?.checked).toBe(true);
    pick('[data-testid="profile-effort"]', 'max');
    for (const preset of ['office', 'quick', 'careful'])
      expect($<HTMLInputElement>(`[data-testid="hire-style-${preset}"]`)?.checked).toBe(false);
    click('[data-testid="hire-back"]');
    expect($<HTMLInputElement>('[data-testid="hire-role-designer"]')?.checked).toBe(true);
    // Enter on the role step goes on, as «Next» does.
    submit('[data-testid="hire-form"]');
    expect($('[data-testid="hire-who"]')?.textContent).toContain('Дизайнер');
    // What was set survives the way back.
    expect($('[data-testid="profile-effort"]')?.dataset.value).toBe('max');
  });

  it('sends only the role when nothing else was set, keeps what was typed on a refusal, and stops at a full team', () => {
    render(<App />);
    const send = vi.fn();
    useGame.setState({ send });
    act(() => useGame.getState().openPanel('hire'));
    click('[data-testid="hire-next"]');
    submit('[data-testid="hire-form"]');
    expect(send).toHaveBeenCalledWith({ type: 'hire', role: 'developer' });
    // A second press before the answer sends nothing more.
    submit('[data-testid="hire-form"]');
    expect(send).toHaveBeenCalledTimes(1);

    // A refused hire keeps what was typed and can be sent again; notes go out trimmed.
    act(() => useGame.setState({ notice: 'team_full' }));
    type('[data-testid="hire-name"]', 'Ада');
    type('[data-testid="profile-notes"]', '  коротко  ');
    submit('[data-testid="hire-form"]');
    expect(send).toHaveBeenLastCalledWith({ type: 'hire', role: 'developer', name: 'Ада', notes: 'коротко' });
    act(() => useGame.setState({ notice: 'team_full' }));
    expect($<HTMLInputElement>('[data-testid="hire-name"]')?.value).toBe('Ада');
    expect(useGame.getState().panel).toBe('hire');

    const w = world();
    const full: World = {
      ...w,
      agents: Array.from({ length: BALANCE.maxAgents }, (_, i) => ({ ...w.agents[0]!, id: `a${i}` })),
    };
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world: full });
    });
    expect($<HTMLButtonElement>('[data-testid="hire-submit"]')?.disabled).toBe(true);
    click('[data-testid="hire-back"]');
    expect($<HTMLButtonElement>('[data-testid="hire-next"]')?.disabled).toBe(true);
    expect($('[data-testid="hire-form"]')?.textContent).toContain('Команда заполнена');
  });

  it('closes on the close button and on Escape without hiring anyone', () => {
    render(<App />);
    const before = world().agents.length;
    click('[data-testid="team-hire"]');
    click('[data-testid="dialog-close"]');
    expect(useGame.getState().panel).toBeNull();
    act(() => useGame.getState().openPanel('hire'));
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(useGame.getState().panel).toBeNull();
    expect(world().agents).toHaveLength(before);
  });
});

describe('the office popover', () => {
  it('drops from the level in the top bar with the room, the desks and how the office grows, and nothing else', () => {
    render(<App />);
    click('[data-testid="office-button"]');
    const info = () => $('[data-testid="office-info"]');
    expect(info()).not.toBeNull();
    const text = info()!.textContent ?? '';
    expect(text).toContain('Гараж');
    expect(text).toContain('уровень 1 из 3');
    expect(text).toContain(`заняты ${world().agents.length} из 9`);
    expect(text).toContain('Следующий: Офис');
    expect(text).toContain('Студия');
    // No hiring and no team list in it: they have places of their own.
    expect(info()!.querySelector('input, textarea, select, .avatar')).toBeNull();
    expect($('[data-testid="hire-form"]')).toBeNull();
    // A click elsewhere closes it, and so does Escape.
    act(() => {
      fireEvent.pointerDown(document.body);
    });
    expect(info()).toBeNull();
    act(() => useGame.getState().openPanel('office'));
    expect(info()).not.toBeNull();
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(info()).toBeNull();
    expect(useGame.getState().panel).toBeNull();
  });
});

describe('letting an agent go', () => {
  it('asks on the agent card first, then fires; «Cancel» keeps them', async () => {
    render(<App />);
    const agent = world().agents[1]!;
    const before = world().agents.length;
    act(() => useGame.getState().selectAgent(agent.id));
    click('[data-testid="agent-fire"]');
    expect($('[data-testid="confirm"]')?.textContent).toContain(`Уволить ${agent.name}?`);
    expect($('[data-testid="confirm"]')?.textContent).toContain('бэклог');
    // «Cancel» has the focus: Enter alone never fires anyone.
    expect(document.activeElement).toBe($('[data-testid="confirm-no"]'));
    click('[data-testid="confirm-no"]');
    expect($('[data-testid="confirm"]')).toBeNull();
    expect(world().agents).toHaveLength(before);

    click('[data-testid="agent-fire"]');
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(world().agents).toHaveLength(before);
    // Escape answered the question and left the card open.
    expect($('[data-testid="agent-card"]')).not.toBeNull();

    click('[data-testid="agent-fire"]');
    await act(async () => {
      fireEvent.click($('[data-testid="confirm-yes"]')!);
      await Promise.resolve();
    });
    expect(world().agents.map((a) => a.id)).not.toContain(agent.id);
    expect(world().agents).toHaveLength(before - 1);
    // The card of someone no longer in the team closes itself.
    expect($('[data-testid="agent-card"]')).toBeNull();
  });

  it('keeps the last one', () => {
    render(<App />);
    const w = world();
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world: { ...w, agents: [w.agents[0]!] } });
      useGame.getState().selectAgent(w.agents[0]!.id);
    });
    expect($<HTMLButtonElement>('[data-testid="agent-fire"]')?.disabled).toBe(true);
  });
});

describe('agent profile on the card', () => {
  it("shows the office's model until the agent has its own, and edits it with set_profile", () => {
    render(<App />);
    const agent = world().agents[0]!;
    const { model, effort } = world().settings.agents;
    act(() => useGame.getState().selectAgent(agent.id));
    const shown = () => $('[data-testid="agent-profile"]')?.textContent ?? '';
    expect(shown()).toContain(model);
    // Effort levels are translated: «high» reads «высокое» in Russian.
    expect(shown()).toContain(i18n.t(`effortLevel.${effort}`));
    expect(shown()).toContain('как в офисе');

    click('[data-testid="profile-edit"]');
    pick('[data-testid="profile-effort"]', 'max');
    type('[data-testid="profile-notes"]', 'Пиши коротко');
    const send = vi.fn((message: Parameters<typeof realSend>[0]) => realSend(message));
    useGame.setState({ send });
    submit('[data-testid="profile-editor"]');
    expect(send).toHaveBeenCalledWith({
      type: 'set_profile',
      agentId: agent.id,
      effort: 'max',
      notes: 'Пиши коротко',
    });
    useGame.setState({ send: realSend });
    expect($('[data-testid="profile-editor"]')).toBeNull();
    expect(world().agents[0]!.profile).toEqual({ model: null, effort: 'max', notes: 'Пиши коротко' });
    expect(shown()).toContain('максимальное');
    expect(shown()).not.toContain('как в офисе');
    expect($('[data-testid="agent-notes"]')?.textContent).toBe('Пиши коротко');

    // Back to the office's effort: null, and nothing else is sent.
    click('[data-testid="profile-edit"]');
    pick('[data-testid="profile-effort"]', '');
    const spy = vi.fn();
    useGame.setState({ send: spy });
    submit('[data-testid="profile-editor"]');
    expect(spy).toHaveBeenCalledWith({ type: 'set_profile', agentId: agent.id, effort: null });

    // Saving with no change sends nothing.
    spy.mockClear();
    click('[data-testid="profile-edit"]');
    submit('[data-testid="profile-editor"]');
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('knowledge notes on the card', () => {
  it('teaches a note with train, shows the cost, and forgets it with forget', () => {
    render(<App />);
    const agent = world().agents[0]!;
    act(() => useGame.getState().selectAgent(agent.id));
    expect($('[data-testid="knowledge"]')?.textContent).toContain('0/10');
    expect($('[data-testid="knowledge-cost"]')?.textContent).toContain('≈ 0');
    expect($('[data-testid="knowledge"]')?.textContent).toContain('в демо заметки только запоминаются');

    click('[data-testid="knowledge-add"]');
    expect($<HTMLButtonElement>('[data-testid="knowledge-save"]')?.disabled).toBe(true);
    type('[data-testid="knowledge-title"]', 'Тесты');
    type('[data-testid="knowledge-text"]', '  pnpm test, рядом с кодом  ');
    submit('[data-testid="knowledge-form"]');
    const notes = world().agents[0]!.knowledge;
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: 'Тесты', text: 'pnpm test, рядом с кодом' });
    expect($('[data-testid="knowledge-form"]')).toBeNull();
    expect($('[data-testid="knowledge"]')?.textContent).toContain('1/10');
    expect($('[data-testid="knowledge-cost"]')?.textContent).not.toContain('≈ 0 ');

    // A refused confirm keeps the note; an accepted one sends forget.
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    click('[data-testid="knowledge-forget"]');
    expect(world().agents[0]!.knowledge).toHaveLength(1);
    confirm.mockReturnValue(true);
    click('[data-testid="knowledge-forget"]');
    confirm.mockRestore();
    expect(world().agents[0]!.knowledge).toHaveLength(0);
  });

  it('keeps the typed note when train is refused', () => {
    render(<App />);
    const agent = world().agents[0]!;
    act(() => useGame.getState().selectAgent(agent.id));
    const send = vi.fn();
    useGame.setState({ send });
    click('[data-testid="knowledge-add"]');
    type('[data-testid="knowledge-title"]', 'API');
    type('[data-testid="knowledge-text"]', 'src/api/client.ts');
    submit('[data-testid="knowledge-form"]');
    expect(send).toHaveBeenCalledWith({
      type: 'train',
      agentId: agent.id,
      title: 'API',
      text: 'src/api/client.ts',
    });
    act(() => useGame.setState({ notice: 'knowledge_full' }));
    expect($<HTMLTextAreaElement>('[data-testid="knowledge-text"]')?.value).toBe('src/api/client.ts');
  });

  it('stops adding at the limit', () => {
    render(<App />);
    const w = world();
    const agent = w.agents[0]!;
    const knowledge = Array.from({ length: BALANCE.maxKnowledgeNotes }, (_, i) => ({
      id: `n${i}`,
      title: `t${i}`,
      text: 'x'.repeat(100),
    }));
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world: { ...w, agents: [{ ...agent, knowledge }, ...w.agents.slice(1)] } });
      useGame.getState().selectAgent(agent.id);
    });
    expect($<HTMLButtonElement>('[data-testid="knowledge-add"]')?.disabled).toBe(true);
    expect(document.querySelectorAll('.knowledge__note')).toHaveLength(BALANCE.maxKnowledgeNotes);
    // 10 × (2 + 100) characters ≈ 255 tokens.
    expect($('[data-testid="knowledge-cost"]')?.textContent).toContain('255');
  });
});

describe('research', () => {
  it('switches a tool at once with research and says what it changes', () => {
    render(<App />);
    act(() => useGame.getState().openPanel('settings'));
    const box = (tool: string) => $<HTMLInputElement>(`[data-testid="research-${tool}"]`)!;
    expect(box('webSearch').checked).toBe(true);
    expect(box('webFetch').checked).toBe(true);
    // The demo has no server, yet the switches work: the local office keeps the choice.
    expect(box('webSearch').disabled).toBe(false);
    click('[data-testid="research-webSearch"]');
    expect(world().settings.agents.tools).toEqual({ webSearch: false, webFetch: true });
    expect(box('webSearch').checked).toBe(false);
    const text = () => $('[data-testid="research"]')?.textContent ?? '';
    expect(text()).toContain('В демо агенты не ходят в сеть');
    expect(text()).toContain('MCP');

    const send = vi.fn();
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({
        send,
        world: { ...world(), settings: { ...world().settings, mode: 'real' } },
      });
    });
    click('[data-testid="research-webFetch"]');
    expect(send).toHaveBeenCalledWith({ type: 'research', tool: 'webFetch', enabled: false });
    expect(text()).toContain('не отключает сеть');
  });

  it('hides the switches for a server that does not know them', () => {
    render(<App />);
    const w = world();
    const { tools: _tools, ...agents } = w.settings.agents;
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({
        world: { ...w, settings: { ...w.settings, agents: agents as typeof w.settings.agents } },
      });
      useGame.getState().openPanel('settings');
    });
    expect($('[data-testid="settings"]')).not.toBeNull();
    expect($('[data-testid="research"]')).toBeNull();
  });
});

describe('the tour card', () => {
  it('stays inside the window, inside an element as tall as the screen', async () => {
    const { cardTop } = await import('../src/ui/Tour');
    // Room below: under the element.
    expect(cardTop({ top: 10, left: 0, width: 100, height: 40 }, 200, 900)).toBe(62);
    // Room only above: over it.
    expect(cardTop({ top: 600, left: 0, width: 100, height: 250 }, 200, 900)).toBe(388);
    // The office fills the screen below the top bar: inside it, near its top, never above 0.
    expect(cardTop({ top: 42, left: 0, width: 1440, height: 864 }, 200, 900)).toBe(54);
    expect(cardTop({ top: -20, left: 0, width: 1440, height: 940 }, 200, 900)).toBe(12);
  });
});

describe('Russian words', () => {
  it('translates effort levels and the space key, and keeps verbs neutral', () => {
    expect(i18n.t('effortLevel.xhigh')).toBe('очень высокое');
    expect(i18n.t('key.Space')).toBe('Пробел');
    expect(i18n.t('ev.task_rework', { agent: 'Маргарет', count: 6, task: 'X' })).toBe(
      'Маргарет находит 6 багов в «X», на доработку',
    );
  });
});
