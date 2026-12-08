import { create } from 'zustand';
import type { ReviewComment } from '@agent-tycoon/shared';

/**
 * The owner's review comments not sent yet (milestone 14), per task: written on diff lines in the
 * changes view, listed on the review card, sent together with «Send back». They live only in this
 * window; sending them or accepting the work clears them.
 */
interface ReviewState {
  drafts: Record<string, ReviewComment[]>;
  add(taskId: string, comment: ReviewComment): void;
  remove(taskId: string, index: number): void;
  clear(taskId: string): void;
}

export const useReview = create<ReviewState>((set, get) => ({
  drafts: {},
  add(taskId, comment) {
    const list = get().drafts[taskId] ?? [];
    set({ drafts: { ...get().drafts, [taskId]: [...list, comment] } });
  },
  remove(taskId, index) {
    const list = get().drafts[taskId] ?? [];
    set({ drafts: { ...get().drafts, [taskId]: list.filter((_, i) => i !== index) } });
  },
  clear(taskId) {
    const { [taskId]: _gone, ...rest } = get().drafts;
    set({ drafts: rest });
  },
}));

const NONE: ReviewComment[] = [];

/** The comments drafted on a task's work, in the order they were written. */
export function useDrafts(taskId: string): ReviewComment[] {
  return useReview((s) => s.drafts[taskId] ?? NONE);
}
