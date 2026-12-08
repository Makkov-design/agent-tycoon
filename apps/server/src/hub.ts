import {
  cancelRoot,
  cancelTask,
  CommandError,
  createTask,
  createWorld,
  DEFAULT_WORKSPACE_ID,
  diff,
  dismissAttention,
  approvePlan,
  recoverRuns,
  rejectPlan,
  acceptWork,
  requestChanges,
  answerQuestion,
  emptyResult,
  fire,
  hire,
  setProfile,
  train,
  forget,
  research,
  migrateWorld,
  renameCompany,
  budgetReached,
  carryLimits,
  setBudget,
  setPaused,
  setSpeed,
  Simulator,
  startRepoProject,
  TICK_MS,
  adoptSave,
  leaveRepository,
  readSave,
  resetOpenWork,
  retryTask,
  settleDispute,
  startFresh,
  addUsage,
  announcement,
  attentionItems,
  FOUNDER_REMIND_MS,
  founderContext,
  newAttention,
  pushFounder,
  quickCommand,
  recordUsage,
  reminder,
  report,
  setFounder,
  spend,
  usageDay,
  usdLimitApplies,
} from '@agent-tycoon/shared';
import { resolve } from 'node:path';
import type {
  ApiKeySource,
  ClientMessage,
  FounderMessage,
  GameEvent,
  Line,
  ServerMessage,
  StepResult,
  World,
  WorldSettings,
} from '@agent-tycoon/shared';
import { Orchestrator, assistantMay, isGitRepo, repoName } from '@agent-tycoon/core';
import type { AssistantBrain, AssistantReply, OrchestratorOptions } from '@agent-tycoon/core';
import type { WorldStore } from './store';

/** Receives every server message already serialized: one JSON string shared by all clients. */
export type Listener = (data: string) => void;

export interface HubOptions {
  /** Where tick failures go (a failed tick never stops the timer). Defaults to console.error. */
  onError?: (error: unknown) => void;
  store?: WorldStore;
  /** Which workspace's world this hub owns; defaults to the local single-user workspace. */
  workspaceId?: string;
  seed?: number;
  tickMs?: number;
  saveEveryMs?: number;
  /** Overrides applied to the world settings (mode, repository, runner). */
  settings?: Partial<WorldSettings>;
  /** When set, user tasks are executed by real agents. */
  agents?: OrchestratorOptions;
  /** Builds the agent setup for the current settings; lets the repository change at runtime. */
  agentFactory?: (settings: WorldSettings) => OrchestratorOptions;
  /** The saved world when the caller already read it (null: none), so it is not read twice. */
  saved?: World | null;
  /** How long a reconfiguration waits for the agents to stop before going on without them. */
  stopTimeoutMs?: number;
  /**
   * The founder's brain for the current settings (milestone 26); null or absent: the founder
   * answers quick commands only. Asked on a repository only.
   */
  founderFactory?: (settings: WorldSettings) => AssistantBrain | null;
  /** Where the API key is kept, outside the world (decision 25); absent: it cannot be set here. */
  secrets?: { setApiKey(key: string | null): void; apiKeySource(): ApiKeySource };
}

/** Agents stop within seconds; a push or `gh` still running may take up to two minutes. */
const STOP_TIMEOUT_MS = 15_000;

export type ConfigureMessage = Extract<ClientMessage, { type: 'configure' }>;
export type NewGameMessage = Extract<ClientMessage, { type: 'new_game' }>;

/**
 * Owns the authoritative world, advances it on a timer and fans updates out to
 * every connected client. In real mode the orchestrator runs alongside the
 * simulation and writes what the agents actually do into the same world.
 */
export class GameHub {
  readonly sim: Simulator;
  readonly workspaceId: string;
  orchestrator: Orchestrator | null;
  private configuring = false;
  private listeners = new Set<Listener>();
  private timer: NodeJS.Timeout | null = null;
  private lastTick = 0;
  private lastSave = 0;
  /** Events not persisted yet. */
  private pendingEvents: World['log'] = [];
  /** Events produced by commands, delivered to clients with the next tick. */
  private commandEvents: World['log'] = [];
  /** Effects produced by commands, delivered with the next tick. */
  private pendingEffects: StepResult['effects'] = [];
  /** Number of the last published world state; every `tick` or `snapshot` moves it on. */
  private rev = 0;
  /** A private copy of the world as the clients last saw it, the base for the next diff. */
  private lastSent: World | null = null;
  /** The needs-you items the founder has already announced (or found waiting at start). */
  private announced = new Set<string>();
  /** The needs-you items the founder has reminded the owner of, while they last. */
  private reminded = new Set<string>();
  /** The founder's model answering now, so a shutdown can stop it. */
  private asking: AbortController | null = null;
  /** That answer's booking, so a shutdown saves what it cost. */
  private answering: Promise<void> | null = null;
  /** Moves on with each new company or loaded save: an answer from an earlier one is dropped. */
  private era = 0;

  constructor(private options: HubOptions = {}) {
    this.workspaceId = options.workspaceId ?? DEFAULT_WORKSPACE_ID;
    const saved = options.saved !== undefined ? options.saved : options.store?.loadWorld(this.workspaceId);
    // A run the stop lost is told like any other event: saved, sent with the first tick, reported.
    const recovered: World['log'] = [];
    const world = saved
      ? applySettings(migrateWorld(saved), options.settings, recovered)
      : createWorld({
          seed: options.seed ?? Date.now(),
          workspaceId: this.workspaceId,
          ...(options.settings ? { settings: options.settings } : {}),
        });
    this.sim = new Simulator(world);
    this.pendingEvents.push(...recovered);
    this.commandEvents.push(...recovered);
    world.settings.apiKeySource = options.secrets?.apiKeySource() ?? null;
    this.orchestrator = this.makeOrchestrator(options.agents);
    this.freshFounder();
  }

  /**
   * A world the founder has not looked at yet: an answer still on its way is dropped, and
   * what already waits for the owner is not announced again.
   */
  private freshFounder(): void {
    this.dropAnswer();
    this.announced.clear();
    this.reminded.clear();
    newAttention(this.world, this.announced);
  }

  /** Stops the founder's model answering now; what it still says or does is dropped. */
  private dropAnswer(): void {
    this.asking?.abort();
    this.asking = null;
    this.era += 1;
    this.world.founder.conversation.busy = false;
  }

  /**
   * Stops the agents for a reconfiguration, waiting at most `stopTimeoutMs`: a push or `gh`
   * still running must not keep every command refused as `busy` for minutes. What it leaves
   * running finishes on its own and can no longer start anything; the office goes on with a
   * copy of the world, so that work cannot change the world the next agents get either.
   */
  private async stopAgents(orchestrator: Orchestrator): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>((done) => {
      timer = setTimeout(() => {
        this.report(new Error('agents did not stop in time; going on without waiting for them'));
        // Its worktrees may go to the next agents (same repository, another runner).
        orchestrator.abandon();
        this.sim.world = structuredClone(this.sim.world);
        done();
      }, this.options.stopTimeoutMs ?? STOP_TIMEOUT_MS);
    });
    try {
      await Promise.race([orchestrator.stop(), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private makeOrchestrator(agents?: OrchestratorOptions): Orchestrator | null {
    const settings = this.world.settings;
    if (settings.mode !== 'real' || !settings.repoPath) return null;
    // Settings decide when a factory is given; a fixed setup serves every world of this hub.
    const options = agents ?? this.options.agentFactory?.(settings) ?? this.options.agents;
    return options ? new Orchestrator(this.world, options) : null;
  }

  /**
   * Applies settings from the settings dialog. Switching the repository or the runner
   * stops the current agents (their tasks go back to the board) and starts new ones;
   * everything else applies to the next agent runs without interrupting anyone.
   */
  async configure(message: ConfigureMessage): Promise<string | null> {
    if (this.configuring) return 'busy';
    // Held across the repository check too, so two requests never restart the agents at once.
    this.configuring = true;
    try {
      const settings = this.world.settings;
      const repoPath =
        message.repoPath === undefined
          ? settings.repoPath
          : message.repoPath
            ? resolve(message.repoPath)
            : null;
      const runner = message.runner ?? settings.runner ?? 'sdk';
      const authBefore = settings.agents.auth;
      // An answer being written for the old repository, runner or sign-in is not given here: it is
      // dropped before anything is awaited, so it cannot land while the agents stop.
      if (
        repoPath !== settings.repoPath ||
        runner !== settings.runner ||
        (message.auth !== undefined && message.auth !== authBefore)
      )
        this.dropAnswer();
      if (repoPath && !(await isGitRepo(repoPath))) return 'repo_invalid';
      for (const key of [
        'auth',
        'model',
        'effort',
        'maxBudgetUsd',
        'maxParallel',
        'push',
        'openPr',
        'autoApprovePlans',
        'checkCommand',
        'autoAccept',
      ] as const) {
        if (message[key] !== undefined) Object.assign(settings.agents, { [key]: message[key] });
      }
      if (settings.agents.auth !== authBefore || runner !== settings.runner) {
        // Another way to sign in, or another runner: the old limit and usage say nothing about it.
        this.world.agentPause = null;
        this.world.agentQuota = null;
      }
      const repoChanged = repoPath !== settings.repoPath;
      const restart = repoChanged || (repoPath !== null && runner !== settings.runner);
      if (!restart) {
        // Without a repository the runner is only remembered for the next one.
        settings.runner = runner;
        this.orchestrator?.configure(settings.agents);
      } else {
        if (this.orchestrator) await this.stopAgents(this.orchestrator);
        // A new runner in the same repository keeps the tasks' worktrees, but not the ones
        // opened while stopping that no task recorded yet.
        await this.orchestrator?.detach(!repoChanged);
        // What the old agents finished while stopping still reaches the log and the clients.
        const last = this.orchestrator?.drain();
        if (last) {
          this.pendingEvents.push(...last.events);
          this.commandEvents.push(...last.events);
          this.pendingEffects.push(...last.effects);
        }
        this.orchestrator = null;
        if (repoPath) {
          const events: World['log'] = [];
          applySettings(this.world, { mode: 'real', repoPath, repoName: repoName(repoPath), runner }, events);
          this.pendingEvents.push(...events);
          this.commandEvents.push(...events);
        } else {
          // Not `settings`: a stop that timed out left the office a copy of the world.
          this.world.settings.runner = runner;
          const events: World['log'] = [];
          leaveRepository(this.world, events);
          this.pendingEvents.push(...events);
          this.commandEvents.push(...events);
        }
        this.orchestrator = this.makeOrchestrator();
      }
    } finally {
      this.configuring = false;
    }
    this.save();
    this.publishSnapshot();
    return null;
  }

  /**
   * Starts a new company in place of the current one: same workspace, owner and settings, a
   * fresh world otherwise. The old world goes to the store's backups first (refused with
   * `backup_failed` when that fails). Running agents are then stopped and their worktrees removed
   * (the branches and commits stay in the repository); what they log while stopping is dropped
   * with the old world. Ids carry on from the old world: the event history of the workspace
   * keeps the old company's rows, and a repeated id would be ignored there. Every client gets
   * a snapshot.
   */
  async newGame(message: NewGameMessage): Promise<string | null> {
    if (this.configuring) return 'busy';
    try {
      // The company it replaces stays restorable from the store's backups; without that copy
      // nothing is replaced.
      this.options.store?.appendEvents(this.workspaceId, this.pendingEvents);
      this.pendingEvents = [];
      this.options.store?.backupWorld(this.world);
    } catch (err) {
      this.report(err);
      return 'backup_failed';
    }
    this.configuring = true;
    try {
      const old = this.world;
      if (this.orchestrator) {
        await this.stopAgents(this.orchestrator);
        await this.orchestrator.detach();
        this.orchestrator.drain();
        this.orchestrator = null;
      }
      this.pendingEvents = [];
      this.commandEvents = [];
      this.pendingEffects = [];
      this.sim.world = createWorld({
        // Always a different seed: the scene tells a replaced world from a changed one by it.
        seed: freshSeed(old.seed),
        workspaceId: old.workspaceId,
        ownerId: old.ownerId,
        settings: structuredClone(old.settings),
        ...(message.companyName ? { companyName: message.companyName } : {}),
      });
      this.world.nextId = Math.max(this.world.nextId, old.nextId);
      // Starting over must not lift the daily limits, today's spend or a pause in force.
      carryLimits(old, this.world, Date.now());
      this.orchestrator = this.makeOrchestrator();
      this.freshFounder();
    } finally {
      this.configuring = false;
    }
    this.save();
    this.publishSnapshot();
    return null;
  }

  /**
   * Replaces the world with a save file's (`readSave`: any earlier version; `adoptSave`: this
   * installation's settings and limits kept), after stopping the agents as a new game does.
   * Everything that can fail runs first, while the old office still works: reading the file,
   * a dry run of moving it in, and keeping the world it replaces in the store's backups.
   * Every client gets a snapshot. Resolves to a refusal code (`busy`, `save_invalid`,
   * `save_too_new`, `save_failed`) or null.
   */
  async importSave(raw: unknown): Promise<string | null> {
    if (this.configuring) return 'busy';
    let saved: World;
    try {
      saved = readSave(raw);
      // A dry run on a copy: the save must move in cleanly before the agents are stopped for
      // it. What the move writes is thrown away with the copy; the real move writes it again.
      this.moveIn(this.world, JSON.parse(JSON.stringify(saved)) as World);
      this.options.store?.appendEvents(this.workspaceId, this.pendingEvents);
      this.pendingEvents = [];
      this.options.store?.backupWorld(this.world);
    } catch (err) {
      if (err instanceof CommandError) return err.code;
      this.report(err);
      return 'save_failed';
    }
    this.configuring = true;
    try {
      const old = this.world;
      if (this.orchestrator) {
        await this.stopAgents(this.orchestrator);
        await this.orchestrator.detach();
        this.pendingEvents.push(...this.orchestrator.drain().events);
        this.orchestrator = null;
      }
      try {
        // After the agents stopped, so what they spent meanwhile still counts today.
        const { world, events } = this.moveIn(old, saved);
        // What they logged while stopping belongs to the old office's history.
        this.options.store?.appendEvents(this.workspaceId, this.pendingEvents);
        this.pendingEvents = [];
        this.commandEvents = [];
        this.pendingEffects = [];
        this.sim.world = world;
        // What the move wrote (a run the save lost) opens the new office's history, and the
        // founder reports on it with the next tick.
        this.pendingEvents.push(...events);
        this.commandEvents.push(...events);
      } catch (err) {
        // The old office stays, and its agents start again below.
        this.report(err);
        return 'save_failed';
      } finally {
        this.orchestrator = this.makeOrchestrator();
        this.freshFounder();
      }
    } finally {
      this.configuring = false;
    }
    this.save();
    this.publishSnapshot();
    return null;
  }

  /**
   * A save's world made this installation's and moved to its repository, or off one. The move
   * writes into the world's log (a run the save lost); the caller decides whether those events
   * reach the history and the founder, since a dry run's must not.
   */
  private moveIn(old: World, saved: World): { world: World; events: World['log'] } {
    const world = adoptSave(old, saved, Date.now());
    const { mode, repoPath, repoName, runner } = old.settings;
    const events: World['log'] = [];
    if (mode === 'real') applySettings(world, { mode, repoPath, repoName, runner }, events);
    else if (world.settings.mode === 'real') leaveRepository(world, events);
    return { world, events };
  }

  get world(): World {
    return this.sim.world;
  }

  /**
   * Adds a client. It gets a snapshot of the current world; from then on every change reaches
   * it as a patch, so the others are first brought up to date with whatever changed since
   * the last publication (the snapshot's `rev` must mean the same thing to everyone).
   */
  subscribe(listener: Listener): () => void {
    this.flush();
    this.listeners.add(listener);
    listener(this.snapshotJson());
    return () => this.listeners.delete(listener);
  }

  /**
   * A file of a task's result as committed on its branch (decision 31); null without agents
   * (simulation) or when there is no such file.
   */
  async readResult(taskId: string, path: string): Promise<Buffer | null> {
    return this.orchestrator ? this.orchestrator.readResult(taskId, path) : null;
  }

  /** The current world as a snapshot message, for a client that asked to resync. */
  snapshotJson(): string {
    this.flush();
    return JSON.stringify({ type: 'snapshot', rev: this.rev, world: this.world } satisfies ServerMessage);
  }

  /** Publishes the changes since the last publication, with nothing else attached. */
  private flush(): void {
    this.publish([], []);
  }

  /**
   * Sends every client the ops that turn the state they have into the current world, plus the
   * events and effects of this round. Nothing goes out when nothing changed (a paused office
   * costs no traffic). With no clients the baseline simply moves on.
   */
  private publish(events: World['log'], effects: StepResult['effects']): void {
    const patch = this.lastSent ? diff(this.lastSent, this.world) : null;
    if (patch === null) {
      this.publishSnapshot();
      return;
    }
    if (patch.length === 0 && events.length === 0 && effects.length === 0) return;
    const base = this.rev;
    this.rev += 1;
    this.lastSent = structuredClone(this.world);
    this.broadcast({ type: 'tick', rev: this.rev, base, patch, events, effects });
  }

  /** Publishes the whole world (after a reconfiguration, or to the very first client). */
  private publishSnapshot(): void {
    this.rev += 1;
    this.lastSent = structuredClone(this.world);
    this.broadcast({ type: 'snapshot', rev: this.rev, world: this.world });
  }

  start(): void {
    if (this.timer) return;
    this.lastTick = Date.now();
    this.lastSave = this.lastTick;
    this.timer = setInterval(() => {
      // One bad tick (a simulation bug, a busy database) must not take the server down.
      try {
        this.tick(Date.now());
      } catch (err) {
        this.report(err);
      }
    }, this.options.tickMs ?? TICK_MS);
  }

  private report(error: unknown): void {
    (this.options.onError ?? console.error)(error);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.save();
  }

  async shutdown(): Promise<void> {
    this.asking?.abort();
    // What the stopped answer cost is booked before the last save (a model that ignores the
    // stop is not waited for long).
    if (this.answering)
      await Promise.race([this.answering, new Promise((done) => setTimeout(done, STOP_TIMEOUT_MS).unref())]);
    this.stop();
    await this.orchestrator?.stop();
    // Agents may have committed while stopping: persist what the world looks like now.
    this.save();
  }

  tick(now: number): void {
    const { events, effects } = this.sim.advance(now - this.lastTick);
    this.lastTick = now;
    if (this.orchestrator) {
      try {
        this.orchestrator.tick();
      } catch (err) {
        this.report(err);
      }
      const real = this.orchestrator.drain();
      events.push(...real.events);
      effects.push(...real.effects);
    }
    if (this.pendingEffects.length > 0) {
      effects.push(...this.pendingEffects);
      this.pendingEffects = [];
    }
    // Something started waiting for the owner: the founder says so, by template.
    for (const item of newAttention(this.world, this.announced))
      this.founderSays({ line: announcement(this.world, item), via: 'announce', taskId: item.taskId }, now);
    // Command events were persisted when they happened; clients hear about them now, and the
    // founder reports on them along with the tick's own.
    const broadcastEvents = this.commandEvents.length > 0 ? [...this.commandEvents, ...events] : events;
    this.commandEvents = [];
    this.remindAndReport(broadcastEvents, now);
    this.pendingEvents.push(...events);
    this.publish(broadcastEvents, effects);
    if (now - this.lastSave >= (this.options.saveEveryMs ?? 5000)) {
      this.lastSave = now;
      try {
        this.save();
      } catch (err) {
        // The next save retries: unsaved events stay queued.
        this.report(err);
      }
    }
  }

  /**
   * Applies a client command; returns an error code when the command is refused. While the
   * office is being reconfigured or replaced the command is refused rather than applied to a
   * world that is about to go away.
   */
  handle(message: ClientMessage): string | null {
    if (this.configuring) return 'busy';
    const res = emptyResult();
    try {
      this.apply(message, res);
    } catch (err) {
      if (err instanceof CommandError) return err.code;
      throw err;
    } finally {
      this.pendingEvents.push(...res.events);
      this.commandEvents.push(...res.events);
      this.pendingEffects.push(...res.effects);
      // The command's own events and effects follow with the next tick, as before.
      this.flush();
    }
    return null;
  }

  private apply(message: ClientMessage, res: StepResult): void {
    switch (message.type) {
      case 'create_task': {
        // A task can also open a new project (real mode), so take every event it logged.
        const mark = this.world.log.length;
        createTask(this.world, {
          title: message.title,
          ...(message.description !== undefined ? { description: message.description } : {}),
          ...(message.role ? { role: message.role } : {}),
        });
        res.events.push(...this.world.log.slice(mark));
        break;
      }
      case 'retry_task':
        retryTask(this.world, message.taskId);
        break;
      case 'dismiss_attention':
        dismissAttention(this.world, message.taskId);
        break;
      case 'approve_plan':
        approvePlan(this.world, message.taskId, message.steps, res);
        break;
      case 'reject_plan':
        rejectPlan(this.world, message.taskId, message.reason, res);
        break;
      case 'accept_work':
        acceptWork(this.world, message.taskId, res);
        break;
      case 'request_changes':
        requestChanges(this.world, message.taskId, message, res);
        break;
      case 'answer_question':
        answerQuestion(this.world, message.taskId, message.answer, res);
        break;
      case 'settle_dispute':
        settleDispute(this.world, message.taskId, message, res);
        break;
      case 'founder_say':
        this.say(message.text, res);
        break;
      case 'set_founder':
        setFounder(this.world, message);
        break;
      case 'set_api_key': {
        const secrets = this.options.secrets;
        if (!secrets) throw new CommandError('needs_server', 'The API key is kept by the server');
        if (secrets.apiKeySource() === 'env')
          throw new CommandError('key_from_env', 'ANTHROPIC_API_KEY is set on the server and wins');
        secrets.setApiKey(message.key);
        this.world.settings.apiKeySource = secrets.apiKeySource();
        // A sign-in pause may have been waiting for exactly this (on a subscription the key is
        // not used, so the pause waits for the Claude login instead).
        if (
          message.key &&
          this.world.agentPause?.kind === 'auth' &&
          this.world.settings.agents.auth === 'apiKey'
        ) {
          if (this.orchestrator) this.orchestrator.wake();
          else this.world.agentPause = null;
        }
        break;
      }
      case 'wake_agents':
        if (this.orchestrator) this.orchestrator.wake();
        else this.world.agentPause = null;
        break;
      case 'configure':
        // Asynchronous (the repository is checked on disk): the app calls `configure()` directly.
        break;
      case 'new_game':
        // Asynchronous (the agents are stopped first): the app calls `newGame()` directly.
        break;
      case 'resync':
        // Answered per client by the app with `snapshotJson()`; nothing changes in the world.
        break;
      case 'cancel_task': {
        // The task, or its parent when nothing else of that would be left.
        this.orchestrator?.cancel(cancelRoot(this.world, message.taskId));
        if (cancelTask(this.world, message.taskId)) res.events.push(this.world.log.at(-1)!);
        break;
      }
      case 'rename_company':
        renameCompany(this.world, message.name);
        break;
      case 'set_budget':
        setBudget(this.world, message);
        // A pause the old cap caused ends with it, without waiting for midnight or "Check now".
        if (this.world.agentPause?.kind === 'budget' && !budgetReached(this.world, Date.now())) {
          if (this.orchestrator) this.orchestrator.wake();
          else this.world.agentPause = null;
        }
        break;
      case 'pause':
        setPaused(this.world, true);
        break;
      case 'resume':
        setPaused(this.world, false);
        break;
      case 'speed':
        setSpeed(this.world, message.speed);
        break;
      case 'hire': {
        const { type: _type, ...input } = message;
        hire(this.world, input, res);
        break;
      }
      case 'set_profile': {
        const { type: _type, agentId, ...input } = message;
        setProfile(this.world, agentId, input);
        break;
      }
      case 'train':
        train(this.world, message.agentId, message, res);
        break;
      case 'forget':
        forget(this.world, message.agentId, message.noteId);
        break;
      case 'research':
        research(this.world, message.tool, message.enabled);
        this.orchestrator?.configure(this.world.settings.agents);
        break;
      case 'fire':
        fire(this.world, message.agentId, res);
        // Only after the command was accepted: stop whatever the agent was running.
        this.orchestrator?.abortAgent(message.agentId);
        break;
    }
  }

  /**
   * The founder's own words beyond announcements: a reminder of an item that has waited for the
   * owner `FOUNDER_REMIND_MS` (once per item, while the persona asks for reminders), and, when
   * the owner asked to be told everything, a report on finished work, failed checks and agents'
   * errors among this tick's events.
   */
  private remindAndReport(events: GameEvent[], now: number): void {
    const { persona } = this.world.founder;
    const items = attentionItems(this.world);
    for (const id of this.reminded) if (!items.some((i) => i.id === id)) this.reminded.delete(id);
    if (persona.remind)
      for (const item of items) {
        if (item.since === null || now - item.since < FOUNDER_REMIND_MS || this.reminded.has(item.id))
          continue;
        this.reminded.add(item.id);
        this.founderSays(
          { line: reminder(this.world, item, now), via: 'announce', taskId: item.taskId },
          now,
        );
      }
    if (persona.reportAll)
      for (const event of events) {
        const line = report(this.world, event);
        if (line) this.founderSays({ line, via: 'announce', taskId: event.taskId ?? null }, now);
      }
  }

  /**
   * The owner said something to the founder. A quick command is applied and answered at once;
   * anything else goes to the founder's model, one question at a time, unless there is none
   * (the demo), the budget is spent or the agents wait for a limit.
   */
  private say(text: string, res: StepResult): void {
    const world = this.world;
    const now = Date.now();
    pushFounder(world, { at: now, from: 'owner', text, line: null, via: null, taskId: null });
    const quick = quickCommand(world, text, now);
    if (quick) {
      let line = quick.line;
      if (quick.command) {
        try {
          this.apply(quick.command, res);
        } catch (err) {
          if (!(err instanceof CommandError)) throw err;
          line = { key: 'founder.refused', params: { code: err.code } };
        }
      }
      this.founderSays({ line, via: 'quick', taskId: quick.taskId }, now);
      return;
    }
    const brain =
      world.settings.mode === 'real' ? (this.options.founderFactory?.(world.settings) ?? null) : null;
    const refusal = !brain
      ? 'only_quick'
      : world.founder.conversation.busy
        ? 'busy'
        : budgetReached(world, now)
          ? 'no_budget'
          : world.agentPause
            ? 'limit'
            : null;
    if (refusal || !brain) {
      const params = refusal === 'limit' && world.agentPause ? { kind: world.agentPause.kind } : undefined;
      this.founderSays(
        {
          line: { key: `founder.${refusal ?? 'only_quick'}`, ...(params ? { params } : {}) },
          via: 'quick',
        },
        now,
      );
      return;
    }
    world.founder.conversation.busy = true;
    const answering = this.ask(brain, text)
      .catch((err: unknown) => this.report(err))
      .finally(() => {
        if (this.answering === answering) this.answering = null;
      });
    this.answering = answering;
  }

  /** Asks the founder's model and books what it cost on the founder's own line. */
  private async ask(brain: AssistantBrain, text: string): Promise<void> {
    let world = this.world;
    const era = this.era;
    const abort = new AbortController();
    this.asking = abort;
    // Its own template lines too: «yes» answers the plan it just announced.
    const history = world.founder.conversation.messages
      .slice(-13, -1)
      .flatMap((m) => (m.from && (m.text ?? m.line) ? [{ from: m.from, text: turnText(m) }] : []));
    const request = (): Promise<AssistantReply> =>
      brain.reply(
        {
          text,
          name: world.founder.name,
          persona: { ...world.founder.persona },
          context: founderContext(world, Date.now()),
          history,
          status: () => founderContext(this.world, Date.now()),
          // Only the office commands the founder may give, and only in the world it was asked in.
          run: (command) =>
            this.era !== era
              ? 'gone'
              : !assistantMay(command)
                ? 'not_allowed'
                : // On the subscription a dollar budget limits nothing (decision 40): the owner sets tokens.
                  command.type === 'set_budget' && !usdLimitApplies(this.world)
                  ? 'no dollar budget on the Claude subscription; the owner limits tokens in Settings, Budget'
                  : this.handle(command),
        },
        abort.signal,
      );
    // Each try is booked as it ends, in the company's totals and today's ledger (the daily budget
    // counts it) and on the founder's own line; the same company may be on a copy of the world
    // by then (agents that would not stop).
    const book = (tried: AssistantReply, first: boolean): void => {
      const used = {
        inputTokens: tried.usage?.inputTokens ?? 0,
        outputTokens: tried.usage?.outputTokens ?? 0,
        cacheReadTokens: tried.usage?.cacheReadTokens ?? 0,
        cacheWriteTokens: tried.usage?.cacheWriteTokens ?? 0,
        costUsd: tried.costUsd,
        turns: tried.turns,
        runs: first ? 1 : 0,
      };
      recordUsage(this.world, { day: usageDay(Date.now()) }, used);
      addUsage(this.world.stats.founder, used);
      spend(this.world, tried.costUsd);
    };
    let reply: AssistantReply = { ok: false, text: '', costUsd: 0, turns: 0, did: [] };
    try {
      // A failed answer that changed nothing is asked once more: most are a passing hiccup
      // (an empty answer, a busy service), and asking again cannot do anything twice. Not past
      // the daily budget, which the first try may have used up.
      for (let attempt = 0; attempt < ASSISTANT_ATTEMPTS; attempt++) {
        reply = await request().catch((err: unknown) => {
          this.report(err);
          return { ok: false, text: '', costUsd: 0, turns: 0, did: [], error: String(err) };
        });
        book(reply, attempt === 0);
        const again =
          attempt + 1 < ASSISTANT_ATTEMPTS && retryable(reply) && !budgetReached(this.world, Date.now());
        if (!again || abort.signal.aborted || this.era !== era) break;
        this.report(new Error(`founder answer failed: ${reply.error ?? 'unknown'}; asking again`));
      }
    } finally {
      if (this.asking === abort) this.asking = null;
    }
    world = this.world;
    const now = Date.now();
    // A new company, a save, or another repository, runner or sign-in came meanwhile: what it
    // spent still counts, but that conversation is gone.
    if (this.era !== era) {
      this.flush();
      return;
    }
    // The same sign-in as the agents': they wait for the limit too, and so does the next question.
    if (reply.limit) this.orchestrator?.pauseFor(reply.limit);
    world.founder.conversation.busy = false;
    if (reply.ok) this.founderSays({ text: reply.text, via: 'model' }, now);
    else if (reply.error !== 'cancelled') {
      // Kept in the server's log: the owner sees only a line, and the cause is otherwise lost.
      if (!reply.limit)
        this.report(
          new Error(
            `founder answer failed: ${reply.error ?? 'unknown'}; did: ${reply.did.join(', ') || 'nothing'}`,
          ),
        );
      this.founderSays({ line: failedLine(reply), via: 'model' }, now);
    }
    this.flush();
  }

  private founderSays(
    message: Partial<Pick<FounderMessage, 'text' | 'line' | 'taskId'>> & Pick<FounderMessage, 'via'>,
    now: number,
  ): void {
    pushFounder(this.world, {
      at: now,
      from: 'founder',
      text: message.text ?? null,
      line: message.line ?? null,
      via: message.via,
      taskId: message.taskId ?? null,
    });
  }

  save(): void {
    const store = this.options.store;
    if (!store) return;
    store.appendEvents(this.workspaceId, this.pendingEvents);
    this.pendingEvents = [];
    store.saveWorld(this.world);
  }

  /** Serializes the message once and hands the same string to every client. */
  private broadcast(message: ServerMessage): void {
    if (this.listeners.size === 0) return;
    const data = JSON.stringify(message);
    for (const listener of this.listeners) {
      try {
        listener(data);
      } catch (err) {
        this.report(err);
      }
    }
  }
}

/** A seed for the world that replaces one with `previous`, never the same one. */
export function freshSeed(previous: number): number {
  // createWorld keeps the seed as an unsigned 32-bit number, so compare in that form.
  const now = Date.now() >>> 0;
  return now === previous ? (now + 1) >>> 0 : now;
}

/** A saved world keeps its team and history, but the mode and repository follow the current config. */
/**
 * Applies the settings a saved world is started with, then settles what was running when the
 * server stopped (`recoverRuns`, decision 53): a lost run is said so, its session kept for the
 * agent to go on in, and every job's task starts over from the board. The recovery's events go
 * to `out`, so the hub saves, sends and reports them like any other.
 */
function applySettings(
  world: World,
  settings: Partial<WorldSettings> | undefined,
  out?: World['log'],
): World {
  if (settings) applyMode(world, settings);
  recoverRuns(world, Date.now(), out);
  return world;
}

function applyMode(world: World, settings: Partial<WorldSettings>): void {
  const wasReal = world.settings.mode === 'real';
  const prevRepo = world.settings.repoPath;
  Object.assign(world.settings, settings);
  // A world saved in a repository, started without one (AGENT_TYCOON_MODE=sim, or the
  // repository is gone): the office makes up its own work again, as when leaving it in ⚙.
  if (wasReal && world.settings.mode !== 'real') leaveRepository(world, []);
  if (world.settings.mode === 'real') {
    world.settings.autoProjects = false;
    // A repository runs in real time; a demo's ×2 or ×4 does not come along.
    world.clock.speed = 1;
    if (!wasReal || prevRepo !== world.settings.repoPath) {
      // From the demo: what the simulation earned does not pass for real work.
      if (!wasReal) startFresh(world);
      // Switching to a repository: generated demo work is dropped, unfinished work starts over there.
      resetOpenWork(world);
      world.tasks = world.tasks.filter((t) => t.source === 'user');
      for (const agent of world.agents) {
        if (!world.tasks.some((t) => t.id === agent.taskId)) {
          agent.taskId = null;
          agent.activity = 'idle';
        }
      }
      startRepoProject(world);
      // Finished tasks stay with the project they shipped in; only open work moves over.
      for (const task of world.tasks) if (task.status !== 'done') task.projectId = world.project.id;
    }
  }
}

/**
 * What the founder says when its model gave no answer: the limit it met, that it already did
 * some of what was asked (the owner checks before asking again, or it would be done twice; the
 * rest may not have run), that Claude declined, or that it failed.
 */
function failedLine(reply: AssistantReply): Line {
  if (reply.limit) return { key: 'founder.limit', params: { kind: reply.limit.kind } };
  if (reply.did.length > 0) return { key: 'founder.did_silent' };
  if (reply.error?.startsWith('refusal')) return { key: 'founder.declined' };
  const error = reply.error ?? '';
  // What went wrong, in a word the owner reads, and the error itself for whoever fixes it.
  const why =
    error === 'empty answer'
      ? 'empty'
      : error.startsWith('error_max_turns')
        ? 'turns'
        : error.startsWith('error result') || error.startsWith('error_')
          ? 'service'
          : error && error !== 'failed'
            ? 'start'
            : 'other';
  const detail =
    why === 'empty' || why === 'other'
      ? ''
      : error
          .replace(/^error result:\s*/, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, MAX_FAILED_DETAIL);
  return detail
    ? { key: 'founder.failed_detail', params: { why, detail } }
    : { key: 'founder.failed_why', params: { why } };
}

/** How many times the founder's model is asked for one answer that keeps failing. */
const ASSISTANT_ATTEMPTS = 2;
/** How much of the error a failed answer shows the owner. */
const MAX_FAILED_DETAIL = 160;

/** A failed answer worth asking again: nothing was done, and no limit, refusal or stop is behind it. */
function retryable(reply: AssistantReply): boolean {
  return (
    !reply.ok &&
    !reply.limit &&
    reply.did.length === 0 &&
    reply.error !== 'cancelled' &&
    !reply.error?.startsWith('refusal')
  );
}

/**
 * One line of the conversation as the model is reminded of it: the words, or a template line as
 * its key, parameters and task (the model knows no translations, but reads what it was about).
 */
function turnText(message: FounderMessage): string {
  if (message.text !== null) return message.text;
  const line = message.line!;
  const params = line.params ? ` ${JSON.stringify(line.params)}` : '';
  return `[${line.key}${params}${message.taskId ? ` task ${message.taskId}` : ''}]`;
}
