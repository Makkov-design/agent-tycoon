import { create } from 'zustand';
import type { GameEvent, World } from '@agent-tycoon/shared';
import type { IconName } from '../ui/Icon';

export type ToastKind = 'ok' | 'warn' | 'danger' | 'info';

/** A short notice over the office: what happened and, when there is one, what to open. */
export interface Toast {
  id: number;
  kind: ToastKind;
  icon: IconName;
  /** i18n key of the title. */
  title: string;
  /** Already translated body text, or null. */
  text: string | null;
  taskId?: string;
  agentId?: string;
  url?: string;
  /** Wall-clock time the toast disappears by itself. */
  until: number;
}

/** A big card for a moment worth attention: an office upgrade. It never pauses the office. */
export interface EventCard {
  kind: 'office_upgraded';
  level?: number;
}

export interface NotifyState {
  toasts: Toast[];
  /** The card on screen. */
  card: EventCard | null;
  /** Cards waiting behind it: several events can arrive in one tick. */
  queue: EventCard[];
  push(toast: Omit<Toast, 'id' | 'until'>, ttlMs?: number): number;
  dismiss(id: number): void;
  clear(): void;
  /** Shows the card, or queues it behind the one on screen. */
  openCard(card: EventCard): void;
  /** Closes the card on screen; the next queued one takes its place. Returns true when one did. */
  closeCard(): boolean;
}

const TOAST_TTL = 8000;
const MAX_TOASTS = 4;
let nextId = 1;

export const useNotify = create<NotifyState>((set, get) => ({
  toasts: [],
  card: null,
  queue: [],
  push(toast, ttlMs = TOAST_TTL) {
    const id = nextId++;
    set((s) => ({ toasts: s.toasts.concat({ ...toast, id, until: Date.now() + ttlMs }).slice(-MAX_TOASTS) }));
    return id;
  },
  dismiss(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },
  clear() {
    set({ toasts: [] });
  },
  openCard(card) {
    const { card: shown, queue } = get();
    if (shown) set({ queue: queue.concat(card) });
    else set({ card });
  },
  closeCard() {
    const [next, ...rest] = get().queue;
    set({ card: next ?? null, queue: rest });
    return Boolean(next);
  },
}));

const TOAST_FOR: Partial<Record<GameEvent['kind'], { kind: ToastKind; icon: IconName }>> = {
  task_done: { kind: 'ok', icon: 'ok' },
  task_rework: { kind: 'warn', icon: 'rework' },
  agent_error: { kind: 'danger', icon: 'warning' },
  level_up: { kind: 'ok', icon: 'levelUp' },
  hired: { kind: 'info', icon: 'hire' },
  agents_paused: { kind: 'warn', icon: 'pause' },
  agents_resumed: { kind: 'ok', icon: 'play' },
};

/**
 * Events that get a toast in the demo; the release and the office upgrade get their own cards
 * instead. A new project phase only goes to the feed: it changed on nearly every task and stacked
 * toasts up. On a repository events get none (decision 22): good news stays in the feed, and a
 * toast says only that something waits for you (`waitingToast`).
 */
export function toastsFor(
  events: GameEvent[],
  world: World,
  translate: (world: World, event: GameEvent) => string,
): Omit<Toast, 'id' | 'until'>[] {
  const out: Omit<Toast, 'id' | 'until'>[] = [];
  if (world.settings.mode === 'real') return out;
  for (const event of events) {
    const def = TOAST_FOR[event.kind];
    if (!def) continue;
    // Demo tasks come and go all day long: only a person's own tasks are worth a toast there.
    if (event.kind === 'task_done' || event.kind === 'task_rework') {
      const task = world.tasks.find((t) => t.id === event.taskId);
      if (!task || task.source !== 'user') continue;
    }
    out.push({
      kind: def.kind,
      icon: def.icon,
      title: `toast.${event.kind}`,
      text: translate(world, event),
      ...(event.taskId ? { taskId: event.taskId } : {}),
      ...(event.agentId ? { agentId: event.agentId } : {}),
    });
  }
  return out;
}
