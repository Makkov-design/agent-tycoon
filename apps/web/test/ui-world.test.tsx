import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { createWorld } from '@agent-tycoon/shared';
import { useGame } from '../src/state/store';
import { useClock, useWorld } from '../src/state/world';

afterEach(() => {
  cleanup();
  useGame.setState({ world: null });
});

describe('a panel reads the world without following the clock', () => {
  it('keeps the same world while only the clock and counters move', () => {
    const start = createWorld({ seed: 1, companyName: 'X' });
    act(() => useGame.setState({ world: start }));
    const { result } = renderHook(() => useWorld());
    expect(result.current).toBe(start);

    const tick = { ...start, clock: { ...start.clock, minutes: start.clock.minutes + 1 }, rngState: 7 };
    act(() => useGame.setState({ world: tick }));
    expect(result.current).toBe(start);

    const moved = { ...tick, agents: tick.agents.slice() };
    act(() => useGame.setState({ world: moved }));
    expect(result.current).toBe(moved);
  });

  it('re-renders a panel only when something it shows changes, the clock on every tick', () => {
    const start = createWorld({ seed: 1, companyName: 'X' });
    act(() => useGame.setState({ world: start }));
    const renders = { panel: 0, clock: 0 };
    function Panel() {
      useWorld();
      renders.panel++;
      return null;
    }
    function Clock() {
      useClock();
      renders.clock++;
      return null;
    }
    render(
      <>
        <Panel />
        <Clock />
      </>,
    );
    let world = start;
    for (let i = 1; i <= 5; i++) {
      world = { ...world, clock: { ...world.clock, minutes: world.clock.minutes + 1 } };
      act(() => useGame.setState({ world }));
    }
    expect(renders).toEqual({ panel: 1, clock: 6 });
    act(() => useGame.setState({ world: { ...world, tasks: world.tasks.slice() } }));
    expect(renders.panel).toBe(2);
  });
});
