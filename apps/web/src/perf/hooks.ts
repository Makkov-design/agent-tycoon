/**
 * Hooks for the performance budget (`apps/web/perf/budget.mjs`), installed only in a
 * build with `VITE_PERF_HOOKS=1`. They load a scripted office into the store and expose
 * the scene's frame statistics on `window.__perf`.
 */
import { TICK_MS } from '@agent-tycoon/shared';
import { useGame } from '../state/store';
import { getScene } from '../ui/OfficeCanvas';
import type { SceneStats } from '../scene/OfficeScene';
import { makePerfWorld, stepPerfWorld } from './scenario';
import type { PerfPhase } from './scenario';
import { describeHardware, detectTier, quality } from '../scene/quality';
import type { QualityChoice } from '../scene/quality';

interface PerfMemory {
  usedJSHeapSize: number;
}

/** What `load` sets up besides the team size. */
export interface PerfLoadOptions {
  /** Office level (1 garage, 2 office, 3 studio); the studio by default. */
  level?: number;
  /**
   * The time of day the office's light shows, in minutes since midnight (e.g. 11 * 60,
   * 23 * 60); `PERF_DAYTIME` by default, so a run does not depend on when it happens.
   */
  minutes?: number;
}

export interface PerfApi {
  /** Replaces the live office with the scripted one. */
  load(agents: number, options?: PerfLoadOptions): void;
  /**
   * Milliseconds from `load` to the first frame that showed the whole cast, or null
   * while the scene is still baking characters.
   */
  sceneReadyMs(): number | null;
  /** Drives the scripted office through a phase at the server's tick rate; `stop` ends it. */
  run(phase: PerfPhase): void;
  stop(): void;
  stats(): (SceneStats & { heapMb: number | null; textureMb: number; quality: string }) | null;
  /** The tier this machine would get on automatic. Probes WebGL, so it is not part of `stats`. */
  autoTier(): string;
  setQuality(choice: QualityChoice): void;
  /** The atlas pages as PNG data URLs. */
  atlas(): Promise<string[]>;
  /** The scene itself, for ad-hoc inspection from the perf tooling. */
  scene(): unknown;
}

/** The evening: the sun low through the windows, lamps coming on, the most light to draw. */
export const PERF_DAYTIME = 18 * 60 + 45;

declare global {
  interface Window {
    __perf?: PerfApi;
  }
}

export function installPerfHooks(): void {
  let timer: ReturnType<typeof setInterval> | null = null;
  let base = makePerfWorld(20);
  let loadedAt = 0;
  let cast = 0;
  let loads = 0;
  const api: PerfApi = {
    load(agents, options = {}) {
      api.stop();
      const state = useGame.getState();
      state.disconnect();
      base = makePerfWorld(agents, 42, options.level);
      const daytime = options.minutes ?? PERF_DAYTIME;
      base.clock.minutes = daytime;
      // Each load is another workspace to the scene, so it rebuilds the room in place
      // instead of playing a move between offices; the seed, and so the cast, stays the same.
      base.workspaceId = `perf-${++loads}`;
      cast = agents;
      loadedAt = performance.now();
      getScene()?.arriveNow();
      getScene()?.setDaytime(daytime);
      useGame.setState({ world: base, effects: [], onboarding: false, tour: null, backend: 'local' });
    },
    sceneReadyMs() {
      const scene = getScene();
      // Characters are built inside the frame that first draws them, so the latest
      // drawn frame after `load` with the full cast on stage, in its room, is the one to time.
      if (!scene || scene.actorCount < cast || scene.roomPending) return null;
      if (scene.stats.drawnAt <= Math.max(loadedAt, scene.stats.builtAt)) return null;
      return scene.stats.drawnAt - loadedAt;
    },
    run(phase) {
      api.stop();
      const started = performance.now();
      timer = setInterval(() => {
        const seconds = (performance.now() - started) / 1000;
        const { world, effects } = stepPerfWorld(base, phase, seconds);
        base = world;
        useGame.setState((s) => ({ world, effects: s.effects.concat(effects).slice(-50) }));
      }, TICK_MS);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    stats() {
      const scene = getScene();
      if (!scene) return null;
      const memory = (performance as Performance & { memory?: PerfMemory }).memory;
      return {
        ...scene.stats,
        heapMb: memory ? memory.usedJSHeapSize / 1048576 : null,
        textureMb: scene.textureBytes() / 1048576,
        quality: quality.profile.tier,
      };
    },
    autoTier() {
      return detectTier(describeHardware());
    },
    setQuality(choice) {
      quality.set(choice);
    },
    atlas() {
      return getScene()?.atlasImages() ?? Promise.resolve([]);
    },
    scene() {
      return getScene();
    },
  };
  window.__perf = api;
}
