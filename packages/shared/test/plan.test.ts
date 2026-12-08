import { describe, expect, it } from 'vitest';
import {
  approvePlan,
  attentionItems,
  createTask,
  createWorld,
  emptyResult,
  estimateStepUsd,
  migrateWorld,
  proposePlan,
  readSave,
  rejectPlan,
} from '../src';
import type { Task, World } from '../src';

function realWorld(): World {
  return createWorld({
    seed: 7,
    settings: { mode: 'real', repoPath: '/tmp/repo', repoName: 'repo', runner: 'fake' },
  });
}

const pmOf = (world: World) => world.agents.find((a) => a.role === 'pm')!;
const childrenOf = (world: World, task: Task) => world.tasks.filter((t) => t.parentId === task.id);

const STEPS = [
  { title: 'Draw the form', description: 'Fields and errors', role: 'designer' as const, effort: 80 },
  { title: ' Wire it up ', role: 'developer' as const, effort: 5000 },
];

function code(run: () => unknown): string | undefined {
  try {
    run();
  } catch (err) {
    return (err as { code?: string }).code;
  }
  return undefined;
}

describe('plan approval', () => {
  it('keeps the PM plan waiting for the owner, with no subtask and on the needs-you list', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Sign-up form' });
    const pm = pmOf(world);
    const res = emptyResult();
    expect(proposePlan(world, task, pm, STEPS, 'Two steps', 5_000, res)).toBe(false);

    expect(task.status).toBe('backlog');
    expect(childrenOf(world, task)).toEqual([]);
    expect(task.plan).toEqual({
      summary: 'Two steps',
      agentId: pm.id,
      steps: [
        {
          title: 'Draw the form',
          description: 'Fields and errors',
          role: 'designer',
          effort: 80,
          estimateUsd: null,
        },
        // Trimmed, and the effort kept within bounds.
        { title: 'Wire it up', description: '', role: 'developer', effort: 600, estimateUsd: null },
      ],
    });
    expect(task.waiting).toEqual({ since: 5_000, agentId: pm.id });
    expect(attentionItems(world)).toEqual([
      {
        id: `plan:${task.id}`,
        kind: 'plan',
        urgency: 'answer',
        taskId: task.id,
        agentId: pm.id,
        since: 5_000,
        reason: { key: 'attention.plan', params: { steps: 2 } },
        until: { key: 'attention.until.plan' },
      },
    ]);
    expect(res.events.map((e) => e.kind)).toEqual(['plan_proposed']);
  });

  it('starts the plan as it is, or as the owner edited it', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Sign-up form' });
    proposePlan(world, task, pmOf(world), STEPS, null, 1, emptyResult());
    const res = emptyResult();
    approvePlan(world, task.id, undefined, res);
    expect(childrenOf(world, task).map((t) => [t.title, t.role, t.effort])).toEqual([
      ['Draw the form', 'designer', 80],
      ['Wire it up', 'developer', 600],
    ]);
    expect(task).toMatchObject({ status: 'in_progress', plan: null, waiting: null, planFeedback: null });
    expect(res.events.map((e) => e.kind)).toEqual(['task_created', 'task_created', 'task_planned']);
    expect(attentionItems(world)).toEqual([]);

    const other = createTask(world, { title: 'Profile page' });
    proposePlan(world, other, pmOf(world), STEPS, null, 1, emptyResult());
    // Reordered, one step dropped, a role changed.
    approvePlan(world, other.id, [{ title: 'Wire it up', role: 'architect', effort: 40 }], emptyResult());
    expect(childrenOf(world, other).map((t) => [t.title, t.role, t.effort])).toEqual([
      ['Wire it up', 'architect', 40],
    ]);
  });

  it('refuses to approve what does not wait, or a plan with no step left', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Sign-up form' });
    expect(code(() => approvePlan(world, task.id, undefined, emptyResult()))).toBe('no_plan');
    expect(code(() => rejectPlan(world, task.id, 'no', emptyResult()))).toBe('no_plan');
    proposePlan(world, task, pmOf(world), STEPS, null, 1, emptyResult());
    expect(code(() => approvePlan(world, task.id, [{ title: '  ', role: 'qa' }], emptyResult()))).toBe(
      'plan_invalid',
    );
    expect(task.plan).not.toBeNull();
    expect(childrenOf(world, task)).toEqual([]);
  });

  it('sends a plan back with the reason, for the PM to plan again', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Sign-up form' });
    proposePlan(world, task, pmOf(world), STEPS, null, 1, emptyResult());
    const res = emptyResult();
    rejectPlan(world, task.id, '  Tests first  ', res);
    expect(task).toMatchObject({ status: 'backlog', plan: null, waiting: null, planFeedback: 'Tests first' });
    expect(res.events.map((e) => e.kind)).toEqual(['plan_rejected']);
    expect(attentionItems(world)).toEqual([]);
    // The next plan is approved: the reason has done its job.
    proposePlan(world, task, pmOf(world), STEPS, null, 2, emptyResult());
    approvePlan(world, task.id, undefined, emptyResult());
    expect(task.planFeedback).toBeNull();
  });

  it('starts plans at once for an owner who turned approval off', () => {
    const world = realWorld();
    world.settings.agents.autoApprovePlans = true;
    const task = createTask(world, { title: 'Sign-up form' });
    expect(proposePlan(world, task, pmOf(world), STEPS, null, 1, emptyResult())).toBe(true);
    expect(task.plan).toBeNull();
    expect(childrenOf(world, task)).toHaveLength(2);
  });

  it('estimates a step from what finished subtasks cost per work unit', () => {
    const world = realWorld();
    expect(estimateStepUsd(world, 'developer', 100)).toBeNull();
    const parent = createTask(world, { title: 'Earlier work' });
    const done = (role: 'developer' | 'designer', effort: number, costUsd: number) => {
      const t = createTask(world, { title: 'Done', role, effort, parentId: parent.id });
      Object.assign(t, { status: 'done', costUsd });
    };
    done('developer', 100, 1);
    done('developer', 300, 3);
    done('designer', 100, 4);
    expect(estimateStepUsd(world, 'developer', 50)).toBe(0.5);
    expect(estimateStepUsd(world, 'designer', 50)).toBe(2);
    // No architect has finished anything yet: every role's average.
    expect(estimateStepUsd(world, 'architect', 100)).toBe(1.6);
  });

  it('comes up from a version 12 save with nothing waiting and approval on', () => {
    const world = realWorld();
    createTask(world, { title: 'Old' });
    const old = JSON.parse(JSON.stringify(world)) as World;
    old.version = 12;
    for (const t of old.tasks) {
      delete (t as Partial<Task>).plan;
      delete (t as Partial<Task>).planFeedback;
    }
    delete (old.settings.agents as Partial<World['settings']['agents']>).autoApprovePlans;
    const migrated = migrateWorld(old);
    expect(migrated.tasks.every((t) => t.plan === null && t.planFeedback === null)).toBe(true);
    expect(migrated.settings.agents.autoApprovePlans).toBe(false);
  });

  it('loads a save with a waiting plan, and refuses one whose plan the office could not start', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Sign-up form' });
    proposePlan(world, task, pmOf(world), STEPS, null, 1, emptyResult());
    const file = JSON.parse(JSON.stringify(world)) as World;
    expect(readSave(file).tasks.find((t) => t.id === task.id)?.plan?.steps).toHaveLength(2);
    const broken = (change: (t: Record<string, unknown>) => void) => {
      const copy = JSON.parse(JSON.stringify(file)) as World;
      change(copy.tasks.find((t) => t.id === task.id) as unknown as Record<string, unknown>);
      return code(() => readSave(copy));
    };
    expect(broken((t) => (t.plan = { steps: [], summary: null, agentId: null }))).toBe('save_invalid');
    expect(broken((t) => ((t.plan as { steps: { role: string }[] }).steps[0]!.role = 'pm'))).toBe(
      'save_invalid',
    );
    expect(broken((t) => (t.planFeedback = 3))).toBe('save_invalid');
  });
});
