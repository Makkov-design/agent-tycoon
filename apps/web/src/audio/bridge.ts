import type { EventKind, World } from '@agent-tycoon/shared';
import { AudioEngine } from './engine';
import type { SfxName } from './engine';
import { useGame } from '../state/store';

/** Which sound each game event makes; events not listed are silent. */
export const EVENT_SFX: Partial<Record<EventKind, SfxName>> = {
  task_created: 'pop',
  task_assigned: 'pop',
  review_started: 'blip',
  coffee_break: 'coffee',
  task_done: 'ding',
  task_submitted: 'blip',
  task_rework: 'buzz',
  task_planned: 'blip',
  task_cancelled: 'buzz',
  level_up: 'levelup',
  project_released: 'fanfare',
  project_started: 'pop',
  agent_error: 'buzz',
  hired: 'hire',
  knowledge_added: 'levelup',
  fired: 'buzz',
  office_upgraded: 'fanfare',
  // Milestone 14: only checked and accepted work gets the fanfare.
  work_accepted: 'fanfare',
  work_ready: 'blip',
  check_failed: 'buzz',
  changes_requested: 'buzz',
};

export const audio = new AudioEngine();

// Hot reloads re-create this module; close the old engine's context and timers with it.
import.meta.hot?.dispose(() => audio.dispose());

function typingCount(world: World): number {
  return world.agents.filter((a) => a.activity === 'working' || a.activity === 'reviewing').length;
}

/**
 * Connects the store to the engine: unlocks audio on the first gesture, plays a
 * sound per game event and UI click, and keeps the typing ambience in step with
 * how many people are at their keyboards. Returns a function that disconnects.
 */
export function connectAudio(): () => void {
  const unlock = () => {
    audio.unlock();
    // Once sound plays the gesture listeners have nothing left to do.
    if (audio.running) removeUnlock();
  };
  const removeUnlock = () => {
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  const onClick = (e: Event) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, select, .hire-role, .agent-card, .task')) audio.play('click');
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
  window.addEventListener('pointerdown', onClick, { passive: true });

  const unsubscribe = useGame.subscribe((next, prev) => {
    if (next.lastEvents !== prev.lastEvents) {
      for (const event of next.lastEvents) {
        const sfx = EVENT_SFX[event.kind];
        if (sfx) audio.play(sfx);
      }
    }
    if (next.notice && next.notice !== prev.notice) audio.play('error');
    if (next.world) audio.setTyping(typingCount(next.world));
  });

  return () => {
    removeUnlock();
    window.removeEventListener('pointerdown', onClick);
    unsubscribe();
    audio.setTyping(0);
  };
}
