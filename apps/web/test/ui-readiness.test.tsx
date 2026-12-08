import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { createWorld } from '@agent-tycoon/shared';
import type { Readiness, World } from '@agent-tycoon/shared';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { CHOOSE_PROJECT_EVENT, needsFixing, resetReadinessCheck, useReadiness } from '../src/state/readiness';
import { useGame } from '../src/state/store';
import { UI_KEY, useUi } from '../src/state/ui';
import { openSettings } from '../src/ui/SettingsModal';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);

async function click(selector: string): Promise<void> {
  await waitFor(() => expect($(selector)).not.toBeNull());
  await act(async () => {
    fireEvent.click($(selector)!);
  });
}

function demoWorld(): World {
  return createWorld({ seed: 3, companyName: 'X' });
}

function realWorld(): World {
  const base = demoWorld();
  return { ...base, settings: { ...base.settings, mode: 'real', repoPath: '/repo', runner: 'sdk' } };
}

/** The items as a server would give them: everything in order unless `over` says otherwise. */
function readiness(over: Partial<Readiness> = {}): Readiness {
  return {
    git: { ok: true, version: '2.47.1' },
    claude: { ok: true, auth: 'subscription', problem: null, signIn: null },
    project: { ok: true, path: '/repo', problem: null, sandbox: false },
    github: { ok: false, problem: 'signed_out', signIn: null },
    picker: true,
    ...over,
  };
}

interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** The readiness API: `answer` gives each request's reply; every request is kept in `calls`. */
let calls: Call[] = [];
let answer: (call: Call) => { status?: number; body: unknown } = () => ({ body: readiness() });

beforeEach(async () => {
  await i18n.changeLanguage('ru');
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.stubEnv('VITE_BACKEND', 'local');
  calls = [];
  answer = () => ({ body: readiness() });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      const call = {
        method: init?.method ?? 'GET',
        path: url.pathname + url.search,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      };
      if (!url.pathname.startsWith('/api/readiness')) return new Response(JSON.stringify({ protocol: 15 }));
      calls.push(call);
      const { status = 200, body } = answer(call);
      return new Response(JSON.stringify(body), { status });
    }),
  );
  resetReadinessCheck();
  useReadiness.setState({
    open: false,
    readiness: null,
    unavailable: false,
    working: null,
    problem: null,
    pickNext: false,
  });
  useGame.setState({ onboarding: false, panel: null, celebrate: null, tour: null, selectedAgentId: null });
  useUi.setState({ settingsTab: null });
});

afterEach(() => {
  cleanup();
  useGame.getState().disconnect();
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** The App on a server's office. */
async function onServer(world: World = realWorld(), onboarding = false): Promise<void> {
  render(<App />);
  await act(async () => {
    useGame.getState().disconnect();
    useGame.setState({ world, backend: 'server', send: vi.fn(), onboarding });
  });
}

const posts = () => calls.filter((c) => c.method === 'POST');

describe('the «Readiness» screen', () => {
  it('opens from the real agents card of the start screen, on the server', async () => {
    await onServer(demoWorld(), true);
    expect($('[data-testid="mode-real"]')!.textContent).toContain('игра проверит Git и вход в Claude');
    await click('[data-testid="mode-real"]');
    expect(useGame.getState().onboarding).toBe(false);
    await waitFor(() => expect($('[data-testid="readiness"]')).not.toBeNull());
    // No terminal command is shown any more.
    expect(document.body.textContent).not.toContain('pnpm dev');
  });

  it('shows each item with what is wrong and the fix beside it', async () => {
    answer = () => ({
      body: readiness({
        git: { ok: false, version: null },
        claude: { ok: false, auth: 'subscription', problem: 'signed_out', signIn: null },
        project: { ok: false, path: null, problem: 'none', sandbox: false },
        github: { ok: false, problem: 'no_gh', signIn: null },
      }),
    });
    await onServer(demoWorld());
    act(() => useReadiness.getState().show());
    await waitFor(() => expect($('[data-testid="ready-git"]')).not.toBeNull());
    expect($('[data-testid="ready-git"]')!.dataset.state).toBe('todo');
    expect($<HTMLAnchorElement>('[data-testid="ready-git-download"]')!.href).toBe(
      'https://git-scm.com/downloads',
    );
    expect($('[data-testid="ready-claude-sign-in"]')!.textContent).toContain('Войти в Claude');
    expect($('[data-testid="ready-sandbox"]')!.textContent).toContain('Создать песочницу');
    // GitHub is optional: its mark says so, and it does not hold the office back.
    expect($('[data-testid="ready-github"]')!.dataset.state).toBe('optional');
    expect($('[data-testid="ready-github"]')!.textContent).toContain('необязательно');
    expect($('[data-testid="ready-close"]')!.textContent).toBe('Позже');
  });

  it('makes the sandbox with one press', async () => {
    let made = false;
    answer = (call) => {
      if (call.path === '/api/readiness/sandbox') made = true;
      return {
        body: readiness({
          project: made
            ? { ok: true, path: '/data/sandbox', problem: null, sandbox: true }
            : { ok: false, path: null, problem: 'none', sandbox: false },
        }),
      };
    };
    await onServer(demoWorld());
    act(() => useReadiness.getState().show());
    await click('[data-testid="ready-sandbox"]');
    await waitFor(() => expect($('[data-testid="ready-project"]')!.dataset.state).toBe('ok'));
    expect($('[data-testid="ready-project"]')!.textContent).toContain('Песочница игры');
    expect($('[data-testid="ready-project-path"]')!.textContent).toBe('/data/sandbox');
    expect($('[data-testid="ready-close"]')!.textContent).toBe('Готово');
  });

  it('signs in to Claude in the browser and takes the code the page shows', async () => {
    let signIn: Readiness['claude']['signIn'] = null;
    answer = (call) => {
      if (call.path === '/api/readiness/claude/sign-in')
        signIn = { state: 'running', url: 'https://claude.ai/oauth/authorize?x=1', code: null, error: null };
      return {
        body: readiness({ claude: { ok: false, auth: 'subscription', problem: 'signed_out', signIn } }),
      };
    };
    await onServer();
    act(() => useReadiness.getState().show());
    await click('[data-testid="ready-claude-sign-in"]');
    await waitFor(() => expect($('[data-testid="ready-claude-waiting"]')).not.toBeNull());
    expect($<HTMLAnchorElement>('[data-testid="ready-claude-page"]')!.href).toBe(
      'https://claude.ai/oauth/authorize?x=1',
    );
    act(() => {
      fireEvent.change($('[data-testid="ready-claude-code"]')!, { target: { value: '  abc#def  ' } });
    });
    await click('[data-testid="ready-claude-send"]');
    expect(posts().at(-1)).toMatchObject({ path: '/api/readiness/claude/code', body: { code: 'abc#def' } });
  });

  it('shows why a sign-in failed and offers it again', async () => {
    answer = () => ({
      body: readiness({
        claude: {
          ok: false,
          auth: 'subscription',
          problem: 'signed_out',
          signIn: { state: 'failed', url: null, code: null, error: 'OAuth error: invalid code' },
        },
      }),
    });
    await onServer();
    act(() => useReadiness.getState().show());
    await waitFor(() => expect($('[data-testid="ready-claude-failed"]')).not.toBeNull());
    expect($('[data-testid="ready-claude-failed"]')!.textContent).toBe(
      'Вход не удался: OAuth error: invalid code',
    );
    expect($('[data-testid="ready-claude-sign-in"]')!.textContent).toContain('Попробовать ещё раз');
  });

  it('prepares a picked folder without Git only after the owner says yes', async () => {
    answer = (call) =>
      call.path === '/api/readiness/pick'
        ? { body: { folder: { path: '/home/me/site', state: 'no_git' } } }
        : { body: readiness() };
    await onServer();
    act(() => useReadiness.getState().show());
    await click('[data-testid="ready-choose"]');
    await waitFor(() => expect($('[data-testid="confirm"]')).not.toBeNull());
    expect($('[data-testid="confirm"]')!.textContent).toContain('В папке /home/me/site нет Git');
    expect(posts().map((c) => c.path)).toEqual(['/api/readiness/pick']);
    await click('[data-testid="confirm-yes"]');
    await waitFor(() =>
      expect(posts().at(-1)).toMatchObject({
        path: '/api/readiness/project',
        body: { path: '/home/me/site', prepare: true },
      }),
    );
  });

  it('asks before leaving a project with unfinished tasks, and refuses an unsafe folder', async () => {
    const world = realWorld();
    world.tasks = [{ ...world.tasks[0]!, source: 'user', status: 'in_progress' }];
    answer = (call) =>
      call.path === '/api/readiness/pick'
        ? { body: { folder: { path: '/home/me', state: 'unsafe' } } }
        : { body: readiness() };
    await onServer(world);
    act(() => useReadiness.getState().show());
    await click('[data-testid="ready-choose"]');
    await waitFor(() => expect($('[data-testid="ready-problem"]')).not.toBeNull());
    expect($('[data-testid="ready-problem"]')!.textContent).toContain(
      'В эту папку игра не будет ставить Git',
    );
    expect(posts().map((c) => c.path)).toEqual(['/api/readiness/pick']);
    // The sandbox would leave the project: the owner is asked first.
    answer = () => ({
      body: readiness({ project: { ok: false, path: '/repo', problem: 'lost', sandbox: false } }),
    });
    await click('[data-testid="ready-recheck"]');
    await click('[data-testid="ready-sandbox"]');
    await waitFor(() =>
      expect($('[data-testid="confirm"]')!.textContent).toContain('Сменить папку проекта?'),
    );
    await click('[data-testid="confirm-no"]');
    expect(posts().map((c) => c.path)).toEqual(['/api/readiness/pick']);
  });

  it('says what the server refused, in words', async () => {
    answer = (call) =>
      call.method === 'POST' ? { status: 409, body: { error: 'busy' } } : { body: readiness() };
    await onServer();
    act(() => useReadiness.getState().show());
    await click('[data-testid="ready-github-sign-in"]');
    await waitFor(() => expect($('[data-testid="ready-problem"]')).not.toBeNull());
    expect($('[data-testid="ready-problem"]')!.textContent).toContain('Игра уже меняет проект');
  });

  it('opens by itself only after the start screen, the first time it is closed', async () => {
    answer = () => ({
      body: readiness({ project: { ok: false, path: '/gone', problem: 'lost', sandbox: false } }),
    });
    await onServer(realWorld(), true);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect($('[data-testid="readiness"]')).toBeNull();
    expect(calls).toEqual([]);
    await click('[data-testid="start-skip"]');
    await waitFor(() => expect($('[data-testid="readiness"]')).not.toBeNull());
  });

  it('opens by itself when something real agents need broke, and not in the demo', async () => {
    answer = () => ({
      body: readiness({ project: { ok: false, path: '/gone', problem: 'lost', sandbox: false } }),
    });
    await onServer();
    await waitFor(() => expect($('[data-testid="readiness"]')).not.toBeNull());
    expect($('[data-testid="ready-project"]')!.textContent).toContain('Папка /gone не найдена');

    const demo = demoWorld();
    expect(
      needsFixing(
        readiness({
          git: { ok: false, version: null },
          project: { ok: false, path: null, problem: 'none', sandbox: false },
        }),
        demo,
      ),
    ).toBe(false);
    // A sign-in the check could not judge does not open the screen on its own.
    const real = realWorld();
    expect(
      needsFixing(
        readiness({ claude: { ok: false, auth: 'subscription', problem: 'unknown', signIn: null } }),
        real,
      ),
    ).toBe(false);
    expect(
      needsFixing(
        readiness({ claude: { ok: false, auth: 'subscription', problem: 'expired', signIn: null } }),
        real,
      ),
    ).toBe(true);
  });

  it('opens from Settings → Agents and from the desktop menu, which goes straight to the picker', async () => {
    await onServer();
    act(() => openSettings('agents'));
    await waitFor(() => expect($('[data-testid="settings-readiness"]')!.textContent).toContain('Всё готово'));
    await click('[data-testid="settings-readiness-open"]');
    expect(useGame.getState().panel).toBeNull();
    await waitFor(() => expect($('[data-testid="readiness"]')).not.toBeNull());
    await click('[data-testid="ready-close"]');
    expect($('[data-testid="readiness"]')).toBeNull();

    answer = (call) =>
      call.path === '/api/readiness/pick' ? { body: { folder: null } } : { body: readiness() };
    await act(async () => {
      window.dispatchEvent(new Event(CHOOSE_PROJECT_EVENT));
    });
    await waitFor(() => expect(posts().map((c) => c.path)).toEqual(['/api/readiness/pick']));
    expect($('[data-testid="readiness"]')).not.toBeNull();
  });

  it('says so when the server has no readiness to give', async () => {
    answer = () => ({ status: 404, body: { error: 'not found' } });
    await onServer();
    act(() => useReadiness.getState().show());
    await waitFor(() =>
      expect($('[data-testid="readiness"]')!.textContent).toContain('Сервер игры не ответил'),
    );
  });
});
