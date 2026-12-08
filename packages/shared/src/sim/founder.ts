/**
 * The founder (milestone 26, «The founder speaks»): the owner's own character in the office,
 * which took over from the assistant of milestone 18. The owner talks to the office through it
 * in plain words. The frequent requests (pause, status, a task's status, what waits, the budget,
 * approve the only plan, a new task) are answered here by fixed rules, at once and for free;
 * anything else goes to the founder's own light Claude session on the server, which can use the
 * office's commands and nothing else. When something starts waiting for the owner the founder
 * says so by template, with no model; it reminds about what has waited long, and, when asked to
 * report everything, tells about finished work, failed checks and agents' errors too.
 *
 * Everything here is pure: the server applies the commands, books the model's cost and keeps
 * the conversation in `world.founder.conversation`. The manner the founder speaks in is the
 * client's: a template line is shown in the owner's language and in the manner's wording
 * (`founder_manner.<manner>.<key>` in the i18n files, falling back to the plain line).
 */
import type { ClientMessage } from '../protocol';
import { MAX_FOUNDER_CUSTOM, MAX_FOUNDER_MESSAGES, MAX_FOUNDER_NAME, MAX_FOUNDER_TEXT } from '../types';
import type { EventKind, FounderMessage, GameEvent, Line, Task, World } from '../types';
import { attentionItems } from './attention';
import type { AttentionItem } from './attention';
import { copyOutfit } from '../wardrobe';
import { awaitsAnswer } from './question';
import { totalTokens, usageToday, usdLimitApplies } from './usage';

/** What a quick command came to: the command to apply (if any) and the answer to show. */
export interface QuickAnswer {
  command: ClientMessage | null;
  /** The answer, an i18n key under `founder.`; when `command` is refused the caller says so instead. */
  line: Line;
  taskId: string | null;
}

/** Words that only address the founder ("Jarvis, pause") and are left out before matching. */
const ADDRESS = /^(?:эй|hey|ok|окей|слушай|джарвис|jarvis)[\s,]+/;

/** The owner's words, ready to match: lower case, `ё` as `е`, no outer punctuation or address. */
export function normalizeCommand(text: string, name: string | null = null): string {
  let out = text.toLowerCase().replace(/ё/g, 'е').trim();
  out = out.replace(/^[\s.,!?:;«»"']+|[\s.,!?;«»"']+$/g, '');
  const own = name?.toLowerCase().replace(/ё/g, 'е').trim();
  for (let i = 0; i < 2; i++) {
    // Only the whole name: «А» must not cut the first letter off «approve».
    if (own && out.startsWith(own) && /^(?:$|[\s.,!?:;—-])/.test(out.slice(own.length)))
      out = out.slice(own.length).replace(/^[\s.,!?:;—-]+/, '');
    out = out.replace(ADDRESS, '');
  }
  return out.trim();
}

const HELP = /^(?:помощь|помоги|справка|что ты умеешь|что умеешь|команды|help|commands|what can you do)$/;
const PAUSE = /^(?:пауза|стоп|стой|останови(?:сь)?|поставь на паузу|pause|stop|hold on)$/;
const RESUME =
  /^(?:продолжай|продолжить|продолжаем|дальше|поехали|работаем|снять паузу|resume|continue|go on|go)$/;
const STATUS =
  /^(?:статус|что нового|как дела|что там|как там|отчет|доклад|status|what's up|whats up|what's new|report)$/;
const WAITING =
  /^(?:кто ждет|что ждет|ждут|кто меня ждет|что от меня нужно|что нужно от меня|что я должен|waiting|who is waiting|what needs me|what do you need)$/;
const TASK = /^(?:статус |как )?(?:задач[аиуе]|task)\s*(?:номер |№ ?|#)?(\d{1,6})$/;
const BUDGET =
  /^(?:бюджет|лимит|budget|limit)(?:\s+(?:на день\s+)?\$?\s*(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:\$|долларов|доллара|доллар|usd)?)?$/;
const APPROVE = /^(?:одобр(?:и|яю|ить)|утверд(?:и|ить|ждаю)|approve)(?: план(?:а)?| plan)?$/;
const ACCEPT = /^(?:прими(?:ть)?|прин(?:имаю|ять)|accept)(?: работу| work)?$/;
// A bare «задача» / «task» needs a colon or dash: «задача в бэклоге, бери в работу» is about a task.
const NEW_TASK_PREFIX =
  /(?:(?:новая задача|поставь задачу|добавь задачу|создай задачу|сделай задачу|new task|add task|create task)\s*[:\-—]?|(?:задача|task)\s*[:\-—])\s+/;
const NEW_TASK = new RegExp(`^${NEW_TASK_PREFIX.source}(.+)$`, 's');

/**
 * Answers the owner's words by a fixed rule, or null when none fits (the model takes them).
 * `now`: wall-clock ms, for today's spend.
 */
export function quickCommand(world: World, text: string, now: number): QuickAnswer | null {
  const said = normalizeCommand(text, world.founder.name);
  if (!said) return null;
  const answer = (key: string, params?: Line['params'], taskId: string | null = null): QuickAnswer => ({
    command: null,
    line: { key: `founder.${key}`, ...(params ? { params } : {}) },
    taskId,
  });
  if (HELP.test(said)) return answer('help');
  if (PAUSE.test(said)) return { ...answer('paused'), command: { type: 'pause' } };
  if (RESUME.test(said)) return { ...answer('resumed'), command: { type: 'resume' } };
  if (STATUS.test(said)) return { command: null, line: statusLine(world, now), taskId: null };
  if (WAITING.test(said)) return { command: null, ...waitingLine(world) };
  const task = TASK.exec(said);
  if (task) {
    const found = world.tasks.find((t) => t.id === `t${task[1]}`);
    if (!found) return answer('no_task', { n: Number(task[1]) });
    return { command: null, line: taskLine(world, found), taskId: found.id };
  }
  const budget = BUDGET.exec(said);
  if (budget) {
    // On the subscription no money is charged, so a dollar limit holds nothing: tell the tokens.
    if (!usdLimitApplies(world)) {
      if (budget[1] !== undefined) return answer('budget_subscription');
      const limit = world.budget.dailyTokens;
      const used = totalTokens(usageToday(world, now));
      return answer(limit === null ? 'budget_tokens_none' : 'budget_tokens', { used, limit: limit ?? -1 });
    }
    if (budget[1] === undefined)
      return answer(world.budget.dailyUsd === null ? 'budget_none' : 'budget', budgetParams(world, now));
    const dailyUsd = Number(budget[1].replace(',', '.'));
    // A zero budget would remove the limit, the opposite of what the owner means: pause stops work.
    if (!(dailyUsd > 0)) return answer('budget_zero');
    return { ...answer('budget_set', { limit: dailyUsd }), command: { type: 'set_budget', dailyUsd } };
  }
  if (APPROVE.test(said)) {
    const plans = waitingPlans(world);
    if (plans.length === 0) return answer('no_plan');
    if (plans.length > 1) return answer('which_plan', { count: plans.length });
    const plan = plans[0]!;
    return {
      ...answer('approved', { task: plan.title }, plan.id),
      command: { type: 'approve_plan', taskId: plan.id },
    };
  }
  if (ACCEPT.test(said)) {
    const ready = waitingReviews(world);
    if (ready.length === 0) return answer('no_review');
    if (ready.length > 1) return answer('which_review', { count: ready.length });
    const work = ready[0]!;
    return {
      ...answer('accepted', { task: work.title }, work.id),
      command: { type: 'accept_work', taskId: work.id },
    };
  }
  if (NEW_TASK.test(said)) {
    // The title as the owner wrote it: lower-casing and `ё` keep every character in its place.
    const prefix = NEW_TASK_PREFIX.exec(text.toLowerCase().replace(/ё/g, 'е'));
    const title = prefix
      ? text
          .slice(prefix.index + prefix[0].length)
          .trim()
          .replace(/[.!]+$/, '')
          .slice(0, 140)
      : '';
    if (title) return { ...answer('created', { task: title }), command: { type: 'create_task', title } };
  }
  return null;
}

/** The tasks whose plan waits for the owner's approval. */
export function waitingPlans(world: World): Task[] {
  return world.tasks.filter((t) => t.parentId === null && t.plan !== null && t.status !== 'done');
}

/** The tasks whose finished work waits for the owner's review. */
export function waitingReviews(world: World): Task[] {
  return world.tasks.filter((t) => t.parentId === null && t.ownerReview === 'waiting');
}

/** «3 tasks open, 2 agents working, 1 waits for you, $0.40 today»; a pause says so first. */
export function statusLine(world: World, now: number): Line {
  // On a repository only the owner's tasks are work; the demo's generated ones count there.
  const real = world.settings.mode === 'real';
  const open = world.tasks.filter(
    (t) => t.parentId === null && t.status !== 'done' && (!real || t.source === 'user'),
  );
  const working = world.agents.filter(
    (a) => a.taskId !== null && a.activity !== 'idle' && a.activity !== 'waiting',
  );
  const waiting = attentionItems(world).length;
  const params = {
    open: open.length,
    working: working.length,
    waiting,
    spent: round2(usageToday(world, now).costUsd),
  };
  if (world.agentPause) return { key: 'founder.status_limit', params };
  if (world.clock.paused) return { key: 'founder.status_paused', params };
  return { key: 'founder.status', params };
}

/** How many things wait for the owner, and the first of them. */
function waitingLine(world: World): { line: Line; taskId: string | null } {
  const items = attentionItems(world);
  const first = items[0];
  if (!first) return { line: { key: 'founder.waiting_none' }, taskId: null };
  return {
    line: { key: 'founder.waiting', params: { count: items.length, ...itemParams(world, first) } },
    taskId: first.taskId,
  };
}

/** A task's state in one line: its own keys under `founder.task_`. */
export function taskLine(world: World, task: Task): Line {
  const top = task.parentId ? (world.tasks.find((t) => t.id === task.parentId) ?? task) : task;
  const children = world.tasks.filter((t) => t.parentId === top.id);
  const done = children.filter((c) => c.status === 'done').length;
  const asking = [top, ...children].find(awaitsAnswer);
  const agentId = asking?.question?.agentId ?? children.find((c) => c.status !== 'done')?.assigneeId ?? null;
  const params = {
    task: top.title,
    n: taskNumber(top),
    done,
    total: children.length,
    agent: world.agents.find((a) => a.id === agentId)?.name ?? '',
  };
  const state =
    top.status === 'done'
      ? top.prUrl
        ? 'done_pr'
        : 'done'
      : asking
        ? 'question'
        : top.plan
          ? 'plan'
          : top.ownerReview === 'waiting'
            ? 'review'
            : children.some((c) => c.blocked)
              ? 'blocked'
              : children.length === 0
                ? 'planning'
                : 'working';
  return { key: `founder.task_${state}`, params };
}

function taskNumber(task: Task): number {
  return Number(task.id.replace(/^\D+/, '')) || 0;
}

function budgetParams(world: World, now: number): { spent: number; limit: number; founder: number } {
  return {
    spent: round2(usageToday(world, now).costUsd),
    limit: world.budget.dailyUsd ?? -1,
    founder: round2(world.stats.founder.costUsd),
  };
}

/** What the founder says on its own when something starts waiting: `announce.<kind>`. */
export function announcement(world: World, item: AttentionItem): Line {
  return { key: `announce.${item.kind}`, params: itemParams(world, item) };
}

/**
 * The founder's reminder of an item that has waited for the owner a while (`FOUNDER_REMIND_MS`):
 * what it is, and for how many minutes.
 */
export function reminder(world: World, item: AttentionItem, now: number): Line {
  const minutes = item.since === null ? 0 : Math.max(1, Math.round((now - item.since) / 60_000));
  return { key: 'founder.remind', params: { ...itemParams(world, item), minutes } };
}

function itemParams(world: World, item: AttentionItem): Record<string, string | number> {
  const task = world.tasks.find((t) => t.id === item.taskId);
  const agent = world.agents.find((a) => a.id === item.agentId);
  return {
    ...item.reason.params,
    kind: item.kind,
    task: task?.title ?? '',
    agent: agent?.name ?? '',
  };
}

/** The events the founder reports when asked to report everything (`persona.reportAll`). */
export const REPORTED_EVENTS: readonly EventKind[] = ['task_done', 'check_failed', 'agent_error', 'run_lost'];

/**
 * What the founder says about an event when it reports everything: one of the owner's tasks is
 * done (with or without a pull request), a check failed, an agent ran into an error, the app's
 * stop lost a run (decision 53). Null for
 * every other event, for the demo's generated work and for a part of a task finishing (the task
 * itself says so when it is done).
 */
export function report(world: World, event: GameEvent): Line | null {
  if (!REPORTED_EVENTS.includes(event.kind) || !event.taskId) return null;
  const task = world.tasks.find((t) => t.id === event.taskId);
  if (!task) return null;
  const top = task.parentId ? world.tasks.find((t) => t.id === task.parentId) : task;
  if (!top || top.source !== 'user') return null;
  if (event.kind === 'task_done' && task.parentId !== null) return null;
  const agent = world.agents.find((a) => a.id === event.agentId);
  const key =
    event.kind === 'task_done'
      ? top.prUrl
        ? 'founder_report.task_done_pr'
        : 'founder_report.task_done'
      : `founder_report.${event.kind}`;
  return { key, params: { task: top.title, n: taskNumber(top), agent: agent?.name ?? '' } };
}

/**
 * The needs-you items that appeared since the last look, given the ids seen then (updated in
 * place: an item that leaves and comes back is new again).
 */
export function newAttention(world: World, seen: Set<string>): AttentionItem[] {
  const items = attentionItems(world);
  const fresh = items.filter((i) => !seen.has(i.id));
  seen.clear();
  for (const item of items) seen.add(item.id);
  return fresh;
}

/** Adds a line to the conversation, keeping the newest `MAX_FOUNDER_MESSAGES`. */
export function pushFounder(world: World, message: Omit<FounderMessage, 'id'>): FounderMessage {
  const full: FounderMessage = {
    ...message,
    id: world.nextId++,
    text: message.text === null ? null : message.text.slice(0, MAX_FOUNDER_TEXT),
  };
  const list = world.founder.conversation.messages;
  list.push(full);
  if (list.length > MAX_FOUNDER_MESSAGES) list.splice(0, list.length - MAX_FOUNDER_MESSAGES);
  return full;
}

export type SetFounderMessage = Extract<ClientMessage, { type: 'set_founder' }>;

/**
 * Names the founder, dresses it and/or changes its persona (`set_founder`): a field left out keeps
 * its value, an empty name goes back to the default, texts are cut to their limits.
 */
export function setFounder(world: World, change: Omit<SetFounderMessage, 'type'>): void {
  const founder = world.founder;
  if (change.name !== undefined) founder.name = change.name?.trim().slice(0, MAX_FOUNDER_NAME) || null;
  if (change.look !== undefined) founder.look = copyOutfit(change.look);
  const p = change.persona;
  if (!p) return;
  if (p.manner !== undefined) founder.persona.manner = p.manner;
  if (p.custom !== undefined) founder.persona.custom = p.custom.trim().slice(0, MAX_FOUNDER_CUSTOM);
  if (p.address !== undefined) founder.persona.address = p.address;
  if (p.reportAll !== undefined) founder.persona.reportAll = p.reportAll;
  if (p.remind !== undefined) founder.persona.remind = p.remind;
  if (p.brain !== undefined) founder.persona.brain = p.brain;
}

/**
 * What the founder is doing right now, for the scene and the conversation's head: answering the
 * owner (its model is thinking), standing by the agent whose work waits for the owner (the most
 * urgent needs-you item), or at its own desk.
 */
export type FounderFocus = { kind: 'talking' } | { kind: 'waiting'; item: AttentionItem } | { kind: 'desk' };

export function founderFocus(world: World): FounderFocus {
  if (world.founder.conversation.busy) return { kind: 'talking' };
  const item = attentionItems(world)[0];
  return item ? { kind: 'waiting', item } : { kind: 'desk' };
}

/**
 * The office as the founder's model sees it before each answer: the mode, pauses, budget,
 * the open tasks with their state and ids, what waits for the owner, and the team. Plain text,
 * cut at `max` characters.
 */
export function founderContext(world: World, now: number, max = 8000): string {
  const lines: string[] = [];
  const s = world.settings;
  lines.push(`Company: ${world.company.name}.`);
  lines.push(
    s.mode === 'real'
      ? `Agents work on the repository ${s.repoName ?? s.repoPath ?? '?'}.`
      : 'Demo office: the work is simulated, nothing real is built.',
  );
  if (world.clock.paused) lines.push('The office is paused by the owner.');
  if (world.agentPause) lines.push(`Agents are held by a limit: ${world.agentPause.kind}.`);
  const b = budgetParams(world, now);
  if (usdLimitApplies(world))
    lines.push(
      `Spent today: $${b.spent}${b.limit >= 0 ? ` of a $${b.limit} daily budget` : ' (no daily budget set)'}; your own answers: $${b.founder} in total.`,
    );
  else {
    const tokens = totalTokens(usageToday(world, now));
    const limit = world.budget.dailyTokens;
    lines.push(
      `Agents sign in with the owner's Claude subscription: no money is charged per token, so a daily budget in dollars does not apply (the owner limits tokens in Settings → Budget). Tokens today: ${tokens}${limit !== null ? ` of a ${limit} daily limit` : ' (no daily token limit set)'}.`,
    );
  }
  const open = world.tasks.filter((t) => t.parentId === null && t.status !== 'done' && t.source === 'user');
  lines.push(open.length > 0 ? 'Open tasks:' : 'No open tasks.');
  for (const task of open) {
    const children = world.tasks.filter((t) => t.parentId === task.id);
    const done = children.filter((c) => c.status === 'done').length;
    let state = children.length > 0 ? `${done}/${children.length} parts done` : 'being planned';
    if (task.plan) state = `plan of ${task.plan.steps.length} steps waits for the owner's approval`;
    if (task.ownerReview === 'waiting') state = "finished, waits for the owner's review";
    if (children.some((c) => c.blocked)) state += ', stuck';
    const asking = [task, ...children].find(awaitsAnswer);
    if (asking?.question)
      state += `, the agent asked the owner: ${quote(asking.question.text.slice(0, 200))}${
        asking.question.options.length > 0
          ? ` (options: ${asking.question.options.map((o) => quote(o)).join(' / ')})`
          : ''
      }`;
    lines.push(`- ${task.id} ${quote(task.title)}: ${state}`);
  }
  const done = world.tasks.filter((t) => t.parentId === null && t.status === 'done' && t.source === 'user');
  for (const task of done.slice(-5))
    lines.push(`- done: ${task.id} ${quote(task.title)}${task.prUrl ? ` (PR ${task.prUrl})` : ''}`);
  const items = attentionItems(world);
  if (items.length > 0) {
    lines.push('Waiting for the owner:');
    for (const item of items) lines.push(`- ${item.kind}${item.taskId ? ` on ${item.taskId}` : ''}`);
  }
  lines.push(
    `Team: ${world.agents.map((a) => `${a.name} (${a.role}, ${a.taskId ? 'busy' : a.activity})`).join(', ')}.`,
  );
  const text = lines.join('\n');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Text others wrote, quoted so that it cannot pass for the office's own lines. */
function quote(text: string): string {
  return JSON.stringify(text);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
