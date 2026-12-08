import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  AgentEventSink,
  AgentJob,
  AgentLimit,
  AgentQuestion,
  AgentResult,
  AgentRunner,
  PlannedSubtask,
  TokenUsage,
} from './types';

/** Token counts in the ballpark of a real run of that many turns, so the ledger has numbers. */
function tokens(turns: number): TokenUsage {
  return {
    inputTokens: 1200 * turns,
    outputTokens: 300 * turns,
    cacheReadTokens: 800 * turns,
    cacheWriteTokens: 200,
  };
}

export interface FakeRunnerOptions {
  /** Delay between scripted steps, in ms. Tests use 0. */
  stepMs?: number;
  /** Make review jobs ask for rework on the first pass. */
  reworkFirst?: boolean;
  /** Make every review job ask for rework (tests of the review dispute, decision 55). */
  reworkAlways?: boolean;
  /** Stops a job as if a usage limit ran out (tests of the limit pause); null lets it run. */
  limit?: (job: AgentJob) => AgentLimit | null;
  /** Makes a job ask the owner and stop, as an agent's `ask_owner` tool does; null lets it run. */
  ask?: (job: AgentJob) => AgentQuestion | null;
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (ms <= 0 || signal.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });

/**
 * A scripted stand-in for the real agent. It performs plausible, visible work
 * (reads, writes a file, runs a command, commits) so the office, the task
 * board and the git flow can be exercised without an API key.
 */
export class FakeAgentRunner implements AgentRunner {
  readonly kind = 'fake';
  private reviews = new Map<string, number>();

  constructor(private options: FakeRunnerOptions = {}) {}

  async run(job: AgentJob, sink: AgentEventSink, signal: AbortSignal): Promise<AgentResult> {
    const step = async (ms = this.options.stepMs ?? 800) => sleep(ms, signal);
    // A stopped job says nothing more (a fired agent, a cancelled task).
    const emit: AgentEventSink = (event) => {
      if (!signal.aborted) sink(event);
    };
    const limit = this.options.limit?.(job) ?? null;
    if (limit) {
      emit({ type: 'tool', tool: 'Read', summary: 'read README.md', file: 'README.md' });
      await step();
      return {
        ok: false,
        summary: '',
        costUsd: 0.002,
        turns: 1,
        usage: tokens(1),
        error: `limit: ${limit.kind}`,
        limit,
        sessionId: job.resume ?? `fake-${job.id}`,
      };
    }
    const question = this.options.ask?.(job) ?? null;
    if (question) {
      emit({ type: 'tool', tool: 'Read', summary: 'read README.md', file: 'README.md' });
      await step();
      return {
        ok: false,
        summary: '',
        costUsd: 0.002,
        turns: 1,
        usage: tokens(1),
        error: 'asked',
        question,
        sessionId: job.resume ?? `fake-${job.id}`,
      };
    }
    const title =
      job.prompt
        .split('\n')
        .find((l) => l.startsWith('# '))
        ?.slice(2, 62) ?? job.taskId;
    // Like a real agent, it answers in the language the task is written in: its title and
    // description, up to the prompt's own (English) instructions.
    const task =
      /^# [\s\S]*?(?=\n\n(?:Implement this|Explore the repository|The author reported)|$(?![\s\S]))/m.exec(
        job.prompt,
      )?.[0];
    const ru = /\p{Script=Cyrillic}/u.test(task ?? title);
    const say = (inRussian: string, inEnglish: string) => (ru ? inRussian : inEnglish);
    switch (job.kind) {
      case 'plan': {
        emit({ type: 'tool', tool: 'Glob', summary: 'glob **/*' });
        await step();
        emit({ type: 'tool', tool: 'Read', summary: 'read README.md', file: 'README.md' });
        await step();
        emit({ type: 'text', text: say('Делю задачу на подзадачи.', 'Splitting the task into subtasks.') });
        const subtasks: PlannedSubtask[] = [
          {
            title: `${say('Дизайн', 'Design')}: ${title}`,
            description: say('Набросать интерфейс и тексты.', 'Sketch the UI and copy.'),
            role: 'designer',
            effort: 60,
          },
          {
            title: `${say('Реализация', 'Implement')}: ${title}`,
            description: say('Написать код и тесты.', 'Write the code and tests.'),
            role: 'developer',
            effort: 120,
          },
        ];
        return {
          ok: !signal.aborted,
          // Under an output schema the run's text is only what the agent said on the way.
          summary: say('Делю задачу на подзадачи.', 'Splitting the task into subtasks.'),
          structured: {
            summary: say('Сначала дизайн, потом реализация.', 'Design first, then the implementation.'),
            subtasks,
          },
          costUsd: 0,
          turns: 3,
          usage: tokens(3),
          ...(signal.aborted ? { error: 'cancelled' } : {}),
        };
      }
      case 'implement': {
        emit({ type: 'tool', tool: 'Read', summary: 'read README.md', file: 'README.md' });
        await step();
        emit({ type: 'thinking' });
        await step();
        const dir = join(job.cwd, 'agent-tycoon');
        const file = join(dir, `${job.taskId}.md`);
        emit({ type: 'tool', tool: 'Write', summary: `write agent-tycoon/${job.taskId}.md`, file });
        if (!signal.aborted) {
          await mkdir(dir, { recursive: true });
          await writeFile(file, `# ${title}\n\nDone by ${job.role} (${job.id}).\n`);
        }
        await step();
        emit({ type: 'tool', tool: 'Bash', summary: 'pnpm test', command: 'pnpm test' });
        emit({ type: 'tool_result', tool: 'Bash', ok: true });
        await step();
        emit({ type: 'text', text: say('Готово, изменения внесены.', 'Done, the changes are in.') });
        return {
          ok: !signal.aborted,
          summary: say(
            `Добавил agent-tycoon/${job.taskId}.md с описанием работы.`,
            `Added agent-tycoon/${job.taskId}.md describing the work.`,
          ),
          costUsd: 0.01,
          turns: 5,
          usage: tokens(5),
          ...(signal.aborted ? { error: 'cancelled' } : {}),
        };
      }
      case 'review': {
        emit({ type: 'tool', tool: 'Bash', summary: 'git diff --stat', command: 'git diff --stat' });
        await step();
        emit({ type: 'tool', tool: 'Bash', summary: 'pnpm test', command: 'pnpm test' });
        await step();
        const pass = (this.reviews.get(job.taskId) ?? 0) + 1;
        this.reviews.set(job.taskId, pass);
        const rework =
          Boolean(this.options.reworkAlways) || (Boolean(this.options.reworkFirst) && pass === 1);
        if (rework) emit({ type: 'tool_result', tool: 'Bash', ok: false });
        return {
          ok: !signal.aborted,
          summary: rework
            ? say('Нашёл баг: нет тестов.', 'Found a bug: no tests.')
            : say('Всё проверил, замечаний нет.', 'Checked everything, no remarks.'),
          structured: rework
            ? { verdict: 'rework', notes: 'Add a unit test for the new behaviour.', bugs: 1 }
            : { verdict: 'approve', notes: '', bugs: 0 },
          costUsd: 0.005,
          turns: 3,
          usage: tokens(3),
          ...(signal.aborted ? { error: 'cancelled' } : {}),
        };
      }
    }
  }
}
