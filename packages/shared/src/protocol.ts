import { z } from 'zod';
import {
  API_KEY_PATTERN,
  AGENT_TOOLS,
  AUTH_MODES,
  EFFORTS,
  FOUNDER_ADDRESSES,
  FOUNDER_BRAINS,
  FOUNDER_MANNERS,
  MAX_FOUNDER_CUSTOM,
  MAX_FOUNDER_NAME,
  MAX_FOUNDER_TEXT,
  MAX_DISPUTE_NOTES,
  MAX_PLAN_STEPS,
  ROLES,
  SPEEDS,
} from './types';
import type { Effect, GameEvent, World } from './types';
import { isOutfit } from './wardrobe';
import type { Outfit } from './wardrobe';
import type { Patch } from './patch';

/**
 * The bounds of the agent settings, shared by the protocol, the server's environment and the
 * settings form, so a value one of them accepts is never refused by another.
 */
export const AGENT_LIMITS = {
  maxBudgetUsd: { min: 0.5, max: 1000 },
  maxParallel: { min: 1, max: 8 },
} as const;

/** `value` brought into `limit`; `fallback` when it is not a number at all. */
export function withinLimit(value: number, limit: { min: number; max: number }, fallback: number): number {
  return Number.isFinite(value) ? Math.min(limit.max, Math.max(limit.min, value)) : fallback;
}

/** Entity ids (`t12`, `a3`, `c40`) are short; anything longer is not one of ours. */
const Id = z.string().min(1).max(64);

/** A plan step as the owner edits it (`approve_plan`); the server keeps it within the plan's rules. */
const PlanStepEdit = z.object({
  title: z.string().trim().min(1).max(140),
  description: z.string().max(4000).optional(),
  role: z.enum(ROLES).exclude(['pm']),
  effort: z.number().optional(),
});

/** Messages the browser sends to the server over the WebSocket. */
export const ClientMessage = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('create_task'),
    title: z.string().trim().min(1).max(140),
    description: z.string().max(4000).optional(),
    role: z.enum(ROLES).optional(),
  }),
  z.object({ type: z.literal('cancel_task'), taskId: Id }),
  z.object({ type: z.literal('retry_task'), taskId: Id }),
  /** The owner has seen a finished task's pull request: it leaves the needs-you list (`attentionItems`). */
  z.object({ type: z.literal('dismiss_attention'), taskId: Id }),
  /**
   * Starts the PM's waiting plan (`task.plan`); `steps`, when given, replaces its steps: edited,
   * reordered or fewer. Refused with `no_plan` when no plan waits on the task.
   */
  z.object({
    type: z.literal('approve_plan'),
    taskId: Id,
    steps: z.array(PlanStepEdit).min(1).max(MAX_PLAN_STEPS).optional(),
  }),
  /** Sends the waiting plan back: the PM plans again with the reason. */
  z.object({ type: z.literal('reject_plan'), taskId: Id, reason: z.string().trim().min(1).max(2000) }),
  /**
   * The owner accepts a task waiting for their review (`task.ownerReview`): it ships and is done.
   * Refused with `no_review` when nothing of that task waits for one.
   */
  z.object({ type: z.literal('accept_work'), taskId: Id }),
  /**
   * The owner sends a task waiting for their review back, with comments on lines of the diff
   * and/or a note (at least one; refused with `empty_review` otherwise, `no_review` when nothing
   * waits). A comment's `line` is a line of the file's new version; null for the whole file.
   */
  z.object({
    type: z.literal('request_changes'),
    taskId: Id,
    comments: z
      .array(
        z.object({
          path: z.string().trim().min(1).max(500),
          line: z.number().int().min(1).nullable(),
          text: z.string().trim().min(1).max(2000),
        }),
      )
      .max(50)
      .optional(),
    note: z.string().max(2000).optional(),
  }),
  /**
   * Answers the question an agent asked (`task.question`): `taskId` is the task holding it or the
   * top-level task it belongs to. Refused with `no_question` when no question waits there.
   */
  z.object({ type: z.literal('answer_question'), taskId: Id, answer: z.string().trim().min(1).max(2000) }),
  /**
   * Settles a review dispute (decision 55): QA sent the subtask back `MAX_REVIEW_ROUNDS` times
   * and still objects. `accept` finishes it as it is, `rework` gives its author another round;
   * `note` is the owner's word for the author or the record. `taskId` is the subtask holding the
   * dispute or the top-level task it belongs to. Refused with `no_dispute` when none waits there.
   */
  z.object({
    type: z.literal('settle_dispute'),
    taskId: Id,
    decision: z.enum(['accept', 'rework']),
    note: z.string().trim().max(MAX_DISPUTE_NOTES).optional(),
  }),
  /**
   * Says something to the founder, the owner's own character in the office (milestone 26). A
   * quick command is answered at once; anything else goes to the founder's model, which answers
   * one question at a time (a second one meanwhile gets `founder.busy`).
   */
  z.object({ type: z.literal('founder_say'), text: z.string().trim().min(1).max(MAX_FOUNDER_TEXT) }),
  /**
   * Names the founder (null or an empty name: the default) and/or changes its persona; a field
   * left out keeps its value (`setFounder`).
   */
  z.object({
    type: z.literal('set_founder'),
    name: z.string().trim().max(MAX_FOUNDER_NAME).nullable().optional(),
    persona: z
      .object({
        manner: z.enum(FOUNDER_MANNERS).optional(),
        custom: z.string().trim().max(MAX_FOUNDER_CUSTOM).optional(),
        address: z.enum(FOUNDER_ADDRESSES).optional(),
        reportAll: z.boolean().optional(),
        remind: z.boolean().optional(),
        brain: z.enum(FOUNDER_BRAINS).optional(),
      })
      .optional(),
    /** A whole outfit from the wardrobe (milestone 27): known variants and `#rrggbb` colours. */
    look: z.custom<Outfit>(isOutfit).optional(),
  }),
  /**
   * Keeps an Anthropic API key on the server for signing in by key (decision 25), or forgets it
   * (null). The key is never part of the world. Refused with `key_from_env` while
   * ANTHROPIC_API_KEY is set on the server, which wins.
   */
  z.object({ type: z.literal('set_api_key'), key: z.string().trim().regex(API_KEY_PATTERN).nullable() }),
  /** Ends a limit pause early: the agents try again now (e.g. after logging in to Claude again). */
  z.object({ type: z.literal('wake_agents') }),
  z.object({
    type: z.literal('configure'),
    /** A local git repository for real agents; null switches back to the simulation. */
    repoPath: z.string().trim().max(1024).nullable().optional(),
    runner: z.enum(['sdk', 'fake']).optional(),
    auth: z.enum(AUTH_MODES).optional(),
    model: z.string().trim().min(1).max(100).optional(),
    effort: z.enum(EFFORTS).optional(),
    maxBudgetUsd: z.number().min(AGENT_LIMITS.maxBudgetUsd.min).max(AGENT_LIMITS.maxBudgetUsd.max).optional(),
    maxParallel: z
      .number()
      .int()
      .min(AGENT_LIMITS.maxParallel.min)
      .max(AGENT_LIMITS.maxParallel.max)
      .optional(),
    push: z.boolean().optional(),
    openPr: z.boolean().optional(),
    autoApprovePlans: z.boolean().optional(),
    /** The command that checks the agents' work; null finds one in the repository, '' runs none. */
    checkCommand: z.string().trim().max(500).nullable().optional(),
    autoAccept: z.boolean().optional(),
  }),
  /** Hires an agent with a profile (decision 16); null model or effort means the office's setting. */
  z.object({
    type: z.literal('hire'),
    role: z.enum(ROLES),
    name: z.string().trim().max(40).optional(),
    model: z.string().trim().min(1).max(100).nullable().optional(),
    effort: z.enum(EFFORTS).nullable().optional(),
    notes: z.string().max(2000).optional(),
  }),
  /** Changes an agent's profile; a field left out keeps its value, null returns to the office's setting. */
  z.object({
    type: z.literal('set_profile'),
    agentId: Id,
    model: z.string().trim().min(1).max(100).nullable().optional(),
    effort: z.enum(EFFORTS).nullable().optional(),
    notes: z.string().max(2000).optional(),
  }),
  /** Teaches an agent a note it reads before every real run (decision 16: train = knowledge). */
  z.object({
    type: z.literal('train'),
    agentId: Id,
    title: z.string().trim().min(1).max(80),
    text: z.string().trim().min(1).max(2000),
  }),
  z.object({ type: z.literal('forget'), agentId: Id, noteId: Id }),
  /** Lets the agents use a tool or takes it away (decision 16: research = tools). */
  z.object({ type: z.literal('research'), tool: z.enum(AGENT_TOOLS), enabled: z.boolean() }),
  z.object({ type: z.literal('fire'), agentId: Id }),
  z.object({ type: z.literal('rename_company'), name: z.string().trim().min(1).max(40) }),
  /** The office's own daily limits (see `Budget`); null lifts one, a field left out keeps its value. */
  z.object({
    type: z.literal('set_budget'),
    dailyUsd: z.number().positive().max(100_000).nullable().optional(),
    dailyTokens: z.number().int().positive().max(1_000_000_000).nullable().optional(),
  }),
  /**
   * Starts over: a fresh company in the same workspace with the same settings (repository,
   * runner, sign-in, model, budget). Running agents are stopped and their worktrees removed.
   */
  z.object({ type: z.literal('new_game'), companyName: z.string().trim().min(1).max(40).optional() }),
  z.object({ type: z.literal('pause') }),
  z.object({ type: z.literal('resume') }),
  z.object({ type: z.literal('speed'), speed: z.literal(SPEEDS) }),
  /** The client lost track of the world (a missed tick): asks for a fresh snapshot. */
  z.object({ type: z.literal('resync') }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

/**
 * Messages the server pushes to every connected browser.
 *
 * `rev` numbers the server's published world states. A `snapshot` carries the whole world at
 * `rev`; a `tick` carries only the ops that turn state `base` into state `rev` (see
 * `applyPatch`). A client whose world is not at `base` sends `resync` and gets a snapshot.
 */
export type ServerMessage =
  | { type: 'snapshot'; rev: number; world: World }
  | { type: 'tick'; rev: number; base: number; patch: Patch; events: GameEvent[]; effects: Effect[] }
  | { type: 'error'; message: string };

/**
 * Version of the WebSocket / HTTP protocol. Bumped on every incompatible change to
 * `ClientMessage` or `ServerMessage`; the server reports it on `/api/health`.
 */
export const PROTOCOL_VERSION = 18;

export const DEFAULT_SERVER_PORT = 8787;
export const TICK_MS = 250;
