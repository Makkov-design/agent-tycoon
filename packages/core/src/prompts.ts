import type { Role, Task } from '@agent-tycoon/shared';

const COMMON = `You are an employee of a small software studio run through Agent Tycoon.
Work only inside the current working directory, which is a git worktree dedicated to your task.
Never push, never switch branches, never touch files outside this directory.
Keep changes focused on the task. Follow the repository's existing conventions, lint and test setup.
If you cannot go on without the owner's decision (a choice the task leaves open, missing information, a risky step), ask with the ask_owner tool instead of guessing; do not ask what you can find out yourself.
When you are done, answer with a short summary of what you did and what you checked, written in the language the task is written in (it goes into the commit message and the pull request).`;

export const ROLE_PROMPTS: Record<Role, string> = {
  pm: `${COMMON}
Your role: project manager. You do not write code. You read the repository to understand it and split work into clear, independent subtasks for the team.`,
  architect: `${COMMON}
Your role: software architect. You design module boundaries, data models and interfaces, and write the scaffolding and documentation that developers build on.`,
  developer: `${COMMON}
Your role: software developer. Implement the task end to end: code, tests, and docs if the repo has them. Run the project's tests before finishing.`,
  qa: `${COMMON}
Your role: QA engineer. You review changes critically, run tests and linters, and report concrete bugs with file references.`,
  designer: `${COMMON}
Your role: product designer. You work on UI, UX copy, styles, layouts and visual assets. Keep the result consistent with the existing look.`,
};

export const PLAN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'subtasks'],
  properties: {
    summary: {
      type: 'string',
      description:
        'One or two plain sentences for the owner on how the work is split and why, in the language of the task. Not JSON.',
    },
    subtasks: {
      type: 'array',
      minItems: 1,
      maxItems: 6,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'description', 'role', 'effort'],
        properties: {
          title: { type: 'string', description: 'Short imperative title, in the language of the task.' },
          description: { type: 'string', description: 'What exactly to do and how to verify it.' },
          role: { type: 'string', enum: ['architect', 'developer', 'qa', 'designer'] },
          effort: { type: 'integer', minimum: 20, maximum: 600, description: 'Rough size in work units.' },
        },
      },
    },
  },
} as const;

export const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'notes', 'bugs'],
  properties: {
    verdict: { type: 'string', enum: ['approve', 'rework'] },
    notes: {
      type: 'string',
      description: 'Concrete problems to fix, with file references. Empty when approving.',
    },
    bugs: { type: 'integer', minimum: 0, description: 'How many real defects were found.' },
  },
} as const;

export function planPrompt(task: Task): string {
  const feedback = task.planFeedback
    ? `\nThe owner sent your previous plan for this task back. Plan again, taking this into account:\n${task.planFeedback}\n`
    : '';
  return `Task from the product owner:

# ${task.title}
${task.description || '(no further description)'}
${feedback}
Explore the repository (read-only) just enough to understand where this work lands.
Then split the task into 1–6 subtasks that one person each can finish independently and in order.
Order them so earlier subtasks unblock later ones. Prefer fewer, meatier subtasks.
Assign each subtask to the right role: architect (structure, interfaces), developer (code and tests), designer (UI, styles, copy), qa (test plans, regression).
Return the plan as JSON matching the required schema, with a one- or two-sentence summary of it for the owner.`;
}

/**
 * The last line of a tester's report when the subtask was only to check the others' work and
 * needed no edits: without it, a run that changed nothing is a failed attempt like any other.
 */
export const CHECK_ONLY = 'Agent Tycoon: check only';

/** The report without its check-only line, or null when the report does not end with one. */
export function checkOnlyReport(summary: string): string | null {
  const lines = summary.trimEnd().split('\n');
  const last = lines.pop()?.replace(/[`*_]/g, '').trim().toLowerCase();
  if (last !== CHECK_ONLY.toLowerCase()) return null;
  return lines.join('\n').trim() || null;
}

/**
 * `interrupted`: the worktree holds uncommitted edits of an earlier run that was cut short.
 * `branchBase`: the commit the task's branch started from, so a tester can see the team's work.
 */
export function implementPrompt(
  task: Task,
  parent: Task | null,
  interrupted = false,
  branchBase: string | null = null,
): string {
  const context = parent
    ? `\n\nThis is part of the larger task "${parent.title}":\n${parent.description}`
    : '';
  const rework = task.reviewNotes
    ? `\n\nA previous version was reviewed and sent back. Fix these review notes first:\n${task.reviewNotes}`
    : '';
  const check =
    task.check?.state === 'failed'
      ? `\n\nThe repository's check \`${task.check.command}\` failed on your last version (${task.check.exitCode === null ? 'it did not finish' : `exit code ${task.check.exitCode}`}). Make it pass. The end of its output:\n\`\`\`\n${task.check.output}\n\`\`\``
      : '';
  const resume = interrupted
    ? '\n\nAn earlier run on this task was interrupted (a usage limit or a restart) and left uncommitted changes in this worktree. Check `git status` and `git diff`, keep what is good, and finish the work from there.'
    : '';
  // A tester's subtask is often only to check the others' work: that needs no edits (see
  // `Orchestrator.onImplemented`), and the branch's start says what "the others' work" is.
  const tester =
    task.role === 'qa'
      ? `\n\n${branchBase ? `The team's work on this task so far is on this branch since commit ${branchBase}: see it with \`git diff ${branchBase} HEAD\` and \`git log ${branchBase}..HEAD\`. ` : ''}If your task is only to check that work and you find no defects, you do not have to change any files: finish with a report of what you checked, and make \`${CHECK_ONLY}\` its last line. If you find defects, fix them in this worktree and report what you fixed; your fix then goes to review like any other change. Never write that line when you found defects or when the task asks you to create or change something (tests, a test plan, fixes). Keep screenshots and other scratch files outside this worktree.`
      : '';
  return `# ${task.title}
${task.description || '(no further description)'}${context}${rework}${check}${resume}${tester}

Implement this in the current worktree. Make real, working changes. Run the relevant tests or checks.
Do not commit; Agent Tycoon commits for you when you finish.`;
}

/** `base` is the commit the task started from, so the diff covers every attempt, reworks included. */
export function reviewPrompt(task: Task, branch: string, diff: string, base: string): string {
  return `Review the work on branch ${branch} for the task:

# ${task.title}
${task.description || '(no further description)'}

The author reported: ${task.summary ?? '(no summary)'}
${task.check?.state === 'passed' ? `The repository's check \`${task.check.command}\` passed on this version.\n` : ''}
Changed files (git diff --stat ${base} HEAD):
${diff || '(nothing changed)'}

Inspect the changes for this task (git diff ${base} HEAD, git log ${base}..HEAD), run the project's tests and linters, and look for real defects:
broken behaviour, missing tests the repo would expect, unhandled edge cases, style violations the linter reports.
Be concrete and fair: approve when the work does what the task asks and the checks pass.
Do not fix anything yourself: whatever you change in the worktree is discarded after the review.
Return your verdict as JSON matching the required schema.`;
}
