import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { Effect, GameEvent } from '@agent-tycoon/shared';

/** A stand-in scene whose `init` resolves only when the test says so, like a slow WebGL start. */
const scenes: FakeScene[] = [];
class FakeScene {
  played: Effect[] = [];
  shown: GameEvent[] = [];
  destroyed = false;
  private resolveInit: (ready: boolean) => void = () => {};
  constructor() {
    scenes.push(this);
  }
  prepare(): void {}
  init(): Promise<boolean> {
    return new Promise((resolve) => (this.resolveInit = resolve));
  }
  finishInit(): void {
    this.started = true;
    this.resolveInit(true);
  }
  destroy(): void {
    this.destroyed = true;
  }
  theme = '';
  style = '';
  /** Office themes in the order the scene was given them, and whether it had started. */
  officeThemes: [string, boolean][] = [];
  private started = false;
  setTheme(theme: string, style: string): void {
    this.theme = theme;
    this.style = style;
  }
  setOfficeTheme(id: string): void {
    this.officeThemes.push([id, this.started]);
  }
  relabel(): void {}
  setWorld(): void {}
  setSelected(): void {}
  play(effects: Effect[]): void {
    this.played.push(...effects);
  }
  showEvents(events: GameEvent[]): void {
    this.shown.push(...events);
  }
}

vi.mock('../src/scene/OfficeScene', () => ({ OfficeScene: FakeScene }));

const { OfficeCanvas, getScene } = await import('../src/ui/OfficeCanvas');
const { useGame } = await import('../src/state/store');
const { useUi } = await import('../src/state/ui');

describe('OfficeCanvas', () => {
  it('makes no scene for a mount that was undone while the renderer loaded (StrictMode)', async () => {
    render(
      <StrictMode>
        <OfficeCanvas />
      </StrictMode>,
    );
    // StrictMode mounts, unmounts and mounts again; the scene module loads after both.
    await act(() => vi.waitFor(() => expect(scenes.length).toBe(1)));
    const live = scenes[0]!;
    expect(getScene()).toBe(live);
    await act(async () => live.finishInit());
    const effect: Effect = { kind: 'release', projectId: 'p1' };
    // Effects are drained in a microtask after the store notification.
    await act(async () => useGame.setState({ effects: [effect] }));
    expect(live.played).toEqual([effect]);
    cleanup();
    expect(live.destroyed).toBe(true);
    expect(getScene()).toBe(null);
  });

  it('does not subscribe a scene that was disposed before init finished', async () => {
    scenes.length = 0;
    const { unmount } = render(<OfficeCanvas />);
    await act(() => vi.waitFor(() => expect(scenes.length).toBe(1)));
    const zombie = scenes[0]!;
    unmount();
    expect(zombie.destroyed).toBe(true);
    // The zombie resolving late is what let it grab the store's effects before.
    await act(async () => zombie.finishInit());
    const effect: Effect = { kind: 'release', projectId: 'p2' };
    await act(async () => useGame.setState({ effects: [effect] }));
    expect(zombie.played).toEqual([]);
    useGame.setState({ effects: [] });
  });

  it('gives the scene the interface theme, before it starts and on every change', async () => {
    scenes.length = 0;
    useUi.setState({ theme: 'light' });
    render(<OfficeCanvas />);
    await act(() => vi.waitFor(() => expect(scenes.length).toBe(1)));
    const scene = scenes[0]!;
    expect(scene.theme).toBe('light');
    act(() => useUi.setState({ theme: 'dark' }));
    expect(scene.theme).toBe('dark');
    cleanup();
  });

  it('gives the scene the interface style too, so its backdrop matches the frame', async () => {
    scenes.length = 0;
    useUi.setState({ theme: 'dark', uiStyle: 'classic' });
    render(<OfficeCanvas />);
    await act(() => vi.waitFor(() => expect(scenes.length).toBe(1)));
    const scene = scenes[0]!;
    expect(scene.style).toBe('classic');
    act(() => useUi.setState({ uiStyle: 'koala' }));
    expect([scene.theme, scene.style]).toEqual(['dark', 'koala']);
    cleanup();
  });

  it('gives the scene the office theme before it paints the room, and on every change', async () => {
    scenes.length = 0;
    useUi.setState({ officeTheme: 'neon' });
    render(<OfficeCanvas />);
    await act(() => vi.waitFor(() => expect(scenes.length).toBe(1)));
    const scene = scenes[0]!;
    expect(scene.officeThemes).toEqual([['neon', false]]);
    await act(async () => scene.finishInit());
    act(() => useUi.setState({ officeTheme: 'classic' }));
    expect(scene.officeThemes).toEqual([
      ['neon', false],
      ['classic', true],
    ]);
    // Another interface theme leaves the office as it is.
    act(() => useUi.setState({ theme: 'light' }));
    expect(scene.officeThemes).toHaveLength(2);
    cleanup();
  });

  it('shows the events of a tick that arrived while the renderer was starting', async () => {
    scenes.length = 0;
    const event: GameEvent = { id: 7, at: 0, kind: 'task_done', key: 'event.taskDone', agentId: 'a1' };
    render(<OfficeCanvas />);
    await act(() => vi.waitFor(() => expect(scenes.length).toBe(1)));
    const scene = scenes[0]!;
    await act(async () => useGame.setState({ lastEvents: [event] }));
    expect(scene.shown).toEqual([]);
    await act(async () => scene.finishInit());
    expect(scene.shown).toEqual([event]);
    cleanup();
    useGame.setState({ lastEvents: [] });
  });
});
