import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { useNotify } from '../src/state/notify';
import { useGame } from '../src/state/store';
import { UI_KEY, useUi } from '../src/state/ui';
import { LOCAL_SAVE_MAX_BYTES, SAVE_MAX_BYTES } from '../src/ui/SaveSection';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);

function click(selector: string): void {
  const el = $(selector);
  if (!el) throw new Error(`no ${selector}`);
  act(() => {
    fireEvent.click(el);
  });
}

function choose(file: File): void {
  const input = $<HTMLInputElement>('[data-testid="save-file"]')!;
  act(() => {
    fireEvent.change(input, { target: { files: [file] } });
  });
}

const realExport = useGame.getState().exportSave;
const { createObjectURL, revokeObjectURL } = URL;
const world = () => useGame.getState().world!;

beforeEach(async () => {
  await i18n.changeLanguage('ru');
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.stubEnv('VITE_BACKEND', 'local');
  useGame.setState({ onboarding: false, panel: null, celebrate: null, tour: null, selectedAgentId: null });
  useUi.setState({ docks: { team: true, tasks: true, feed: false }, selectedTaskId: null });
  useNotify.getState().clear();
});

afterEach(() => {
  useGame.setState({ exportSave: realExport, notice: null });
  cleanup();
  useGame.getState().disconnect();
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  Object.assign(URL, { createObjectURL, revokeObjectURL });
});

describe('save files in the settings dialog', () => {
  it('downloads the company as a dated save file', async () => {
    render(<App />);
    act(() => useGame.getState().openPanel('settings'));
    const blobs: Blob[] = [];
    URL.createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return 'blob:save';
    });
    URL.revokeObjectURL = vi.fn();
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    click('[data-testid="save-export"]');
    await waitFor(() => expect(names).toHaveLength(1));
    expect(names[0]).toMatch(/^agent-tycoon-\d{4}-\d{2}-\d{2}\.json$/);
    const saved = JSON.parse(await blobs[0]!.text()) as { company: { name: string } };
    expect(saved.company.name).toBe(world().company.name);
  });

  it('says so when the save cannot be downloaded', async () => {
    render(<App />);
    useGame.setState({ exportSave: () => Promise.resolve(null) });
    act(() => useGame.getState().openPanel('settings'));
    click('[data-testid="save-export"]');
    await waitFor(() =>
      expect($('[data-testid="save-problem"]')?.textContent).toBe(
        'Не удалось скачать сохранение: попробуйте ещё раз',
      ),
    );
    // It stays under the buttons, not as a notice an older timer could clear.
    expect(useGame.getState().notice).toBeNull();
  });

  it('asks before loading a save, warns about trust, and loads it on yes', async () => {
    render(<App />);
    const save = JSON.stringify({ ...world(), company: { ...world().company, name: 'Из файла' } });
    act(() => useGame.getState().openPanel('settings'));
    choose(new File([save], 'my-office.json', { type: 'application/json' }));
    const confirm = () => $('[data-testid="save-confirm"]')?.textContent ?? '';
    expect(confirm()).toContain('my-office.json');
    expect(confirm()).toContain('полным доступом к инструментам');
    expect(world().company.name).not.toBe('Из файла');

    // Cancel changes nothing.
    click('[data-testid="save-confirm"] .btn:not(.btn--danger)');
    expect($('[data-testid="save-confirm"]')).toBeNull();
    expect(world().company.name).not.toBe('Из файла');

    choose(new File([save], 'my-office.json', { type: 'application/json' }));
    click('[data-testid="save-load-yes"]');
    await waitFor(() => expect(world().company.name).toBe('Из файла'));
    expect(useGame.getState().panel).toBeNull();
    expect(useNotify.getState().toasts.map((t) => t.title)).toContain('save.loaded');
  });

  it('says on a repository that a demo save starts fresh there', () => {
    render(<App />);
    const save = JSON.stringify(world());
    act(() => useGame.getState().openPanel('settings'));
    choose(new File([save], 'demo.json', { type: 'application/json' }));
    // A demo office takes a demo save as it is.
    expect($('[data-testid="save-fresh"]')).toBeNull();
    click('[data-testid="save-confirm"] .btn:not(.btn--danger)');
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world: { ...world(), settings: { ...world().settings, mode: 'real' } } });
    });
    choose(new File([save], 'demo.json', { type: 'application/json' }));
    expect($('[data-testid="save-fresh"]')?.textContent).toContain('начнётся заново');
  });

  it('keeps the office and the dialog when the file is refused', async () => {
    render(<App />);
    const name = world().company.name;
    act(() => useGame.getState().openPanel('settings'));
    choose(new File(['not a save'], 'notes.txt'));
    click('[data-testid="save-load-yes"]');
    await waitFor(() => expect(useGame.getState().notice).toBe('save_invalid'));
    expect(world().company.name).toBe(name);
    expect(useGame.getState().panel).toBe('settings');
    expect($('[data-testid="save-confirm"]')).toBeNull();

    // A file over the server's limit is refused before it is read; so is one the browser demo
    // could not keep in its storage.
    const sized = (bytes: number) => {
      const file = new File(['{}'], 'huge.json');
      Object.defineProperty(file, 'size', { value: bytes });
      return file;
    };
    const problem = () => $('[data-testid="save-problem"]')?.textContent ?? '';
    choose(sized(SAVE_MAX_BYTES + 1));
    expect(problem()).toContain('64 МБ');
    expect($('[data-testid="save-confirm"]')).toBeNull();
    choose(sized(LOCAL_SAVE_MAX_BYTES + 1));
    expect(problem()).toContain('2 МБ');
    expect($('[data-testid="save-confirm"]')).toBeNull();
    choose(sized(LOCAL_SAVE_MAX_BYTES));
    expect($('[data-testid="save-confirm"]')).not.toBeNull();
    expect($('[data-testid="save-problem"]')).toBeNull();
  });

  it('shows a refused load under the buttons, not behind the dialog', async () => {
    render(<App />);
    act(() => useGame.getState().openPanel('settings'));
    useGame.setState({
      importSave: async () => {
        useGame.setState({ notice: 'save_no_room' });
        return 'save_no_room';
      },
    });
    choose(new File(['{}'], 'mine.json'));
    click('[data-testid="save-load-yes"]');
    await waitFor(() => expect($('[data-testid="save-problem"]')).not.toBeNull());
    expect($('[data-testid="save-problem"]')?.textContent).toContain('нет места');
    expect(useGame.getState().notice).toBeNull();
    expect(useGame.getState().panel).toBe('settings');
  });
});

describe('full browser storage', () => {
  it('stays up as a toast for a minute, not as a four-second notice', () => {
    render(<App />);
    act(() => useGame.setState({ notice: 'storage_full' }));
    const toast = useNotify.getState().toasts.find((x) => x.title === 'toast.storage_full');
    expect(toast).toBeDefined();
    expect(toast!.until - Date.now()).toBeGreaterThan(50_000);
    expect(useGame.getState().notice).toBeNull();
    expect(document.body.textContent).toContain('Браузеру не хватает места');
    // No flash of the plain notice first.
    expect(document.querySelector('[data-testid="toast-error"]')).toBeNull();
    // The settings dialog, where the toast sends the person, says it too.
    act(() => useGame.getState().openPanel('settings'));
    expect($('[data-testid="save-storage-full"]')?.textContent).toContain('Скачайте сохранение');
  });
});
