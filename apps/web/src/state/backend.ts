import {
  pushFounder,
  quickCommand,
  report,
  setFounder,
  adoptSave,
  cancelTask,
  carryLimits,
  ClientMessage,
  CommandError,
  createTask,
  createWorld,
  diff,
  emptyResult,
  fire,
  hire,
  setProfile,
  train,
  forget,
  research,
  isWorldLike,
  leaveRepository,
  migrateWorld,
  readSave,
  renameCompany,
  setBudget,
  setPaused,
  setSpeed,
  Simulator,
  TICK_MS,
  WorldVersionError,
} from '@agent-tycoon/shared';
import type { Effect, GameEvent, ServerMessage, World } from '@agent-tycoon/shared';

export type BackendKind = 'server' | 'local';

export interface Backend {
  readonly kind: BackendKind;
  send(message: ClientMessage): void;
  /** The current world as the text of a save file. */
  exportSave(): Promise<string>;
  /**
   * Replaces the world with a save file's text (any earlier version); the new world arrives as
   * a snapshot. Resolves to a refusal code (`save_invalid`, `save_too_new`, `save_too_big`,
   * `save_failed`, `busy`, and in the browser `save_no_room`) or null.
   */
  importSave(text: string): Promise<string | null>;
  close(): void;
}

type OnMessage = (message: ServerMessage) => void;

const SERVER_MESSAGE_TYPES: ReadonlySet<string> = new Set<ServerMessage['type']>([
  'snapshot',
  'tick',
  'error',
]);

/** Parses a frame from the server; null when it is not JSON or not a message we know. */
export function parseServerMessage(data: unknown): ServerMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(data));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const type = (parsed as { type?: unknown }).type;
  return typeof type === 'string' && SERVER_MESSAGE_TYPES.has(type) ? (parsed as ServerMessage) : null;
}

/** Commands kept while the socket is not open; a long outage must not grow the queue without bound. */
const OUTBOX_LIMIT = 50;

/** Where the offline office keeps its company between visits. */
export const WORLD_KEY = 'agent-tycoon.world';
const SAVE_EVERY_MS = 5000;

/** Where a save this build cannot read yet (made by a newer version) is set aside. */
export const NEWER_WORLD_KEY = `${WORLD_KEY}.newer`;

/** Where the office replaced by an imported save is kept. */
export const REPLACED_WORLD_KEY = `${WORLD_KEY}.replaced`;

/** The office saved by a previous visit, or null when there is none or it cannot be read. */
export function loadLocalWorld(): World | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(WORLD_KEY);
    if (!raw) return null;
    const world: unknown = JSON.parse(raw);
    // Older saves are brought up to date; a save missing the core of the world is unreadable.
    if (!isWorldLike(world)) return null;
    return migrateWorld(world);
  } catch (err) {
    // A save from a newer build is not corrupt: it is moved aside so the fresh office that
    // starts now cannot overwrite it, and the newer build finds it again under its own key.
    if (err instanceof WorldVersionError && raw) {
      try {
        localStorage.setItem(NEWER_WORLD_KEY, raw);
        localStorage.removeItem(WORLD_KEY);
      } catch {
        // Storage refused: nothing more can be done for the save.
      }
    }
    // Otherwise broken JSON, unavailable storage, or a save missing the core of the world.
    return null;
  }
}

/** Stores the text under the key; false when storage is full or unavailable. */
function store(key: string, text: string): boolean {
  try {
    localStorage.setItem(key, text);
    return true;
  } catch {
    return false;
  }
}

/** Talks to the game server over WebSocket. */
export class WsBackend implements Backend {
  readonly kind = 'server';
  private socket: WebSocket | null = null;
  private closed = false;
  private attempts = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Commands issued while the socket is (re)connecting, sent as soon as it opens. */
  private outbox: ClientMessage[] = [];
  /** Longest wait between reconnects; a probe for a server that may never come waits longer. */
  retryCapMs = 10_000;

  constructor(
    private url: string,
    private onMessage: OnMessage,
    private onStatus: (connected: boolean) => void,
  ) {
    this.connect();
  }

  private connect(): void {
    this.retryTimer = null;
    if (this.closed) return;
    const socket = new WebSocket(withToken(this.url));
    this.socket = socket;
    socket.onopen = () => {
      if (this.closed) return;
      this.attempts = 0;
      this.onStatus(true);
      const queued = this.outbox;
      this.outbox = [];
      for (const message of queued) socket.send(JSON.stringify(message));
    };
    socket.onmessage = (event) => {
      if (this.closed) return;
      const message = parseServerMessage(event.data);
      if (message) this.onMessage(message);
    };
    socket.onclose = () => {
      if (this.closed) return;
      this.onStatus(false);
      // Exponential backoff with jitter so many tabs do not reconnect in lockstep.
      const base = Math.min(this.retryCapMs, 500 * 2 ** this.attempts++);
      const delay = base / 2 + Math.random() * (base / 2);
      this.retryTimer = setTimeout(() => this.connect(), delay);
    };
    socket.onerror = () => socket.close();
  }

  send(message: ClientMessage): void {
    if (this.closed) return;
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
      return;
    }
    // Keep the newest commands: the oldest are the least likely to still matter.
    this.outbox.push(message);
    if (this.outbox.length > OUTBOX_LIMIT) this.outbox.shift();
  }

  /** The server's `/api/save`, next to its WebSocket. */
  private saveUrl(): string {
    const url = new URL(this.url, location.href);
    url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
    url.pathname = url.pathname.replace(/\/ws$/, '') + '/api/save';
    return url.toString();
  }

  async exportSave(): Promise<string> {
    const response = await fetch(this.saveUrl(), signed());
    if (!response.ok) throw new Error(`save export failed: ${response.status}`);
    return response.text();
  }

  async importSave(text: string): Promise<string | null> {
    let world: unknown;
    try {
      world = JSON.parse(text);
    } catch {
      return 'save_invalid';
    }
    const response = await fetch(
      this.saveUrl(),
      signed({
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(world),
      }),
    );
    if (response.ok) return null;
    if (response.status === 413) return 'save_too_big';
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
    // Only a refusal code is shown (translated); anything else, say a proxy's page, is a failure.
    return typeof body?.error === 'string' && /^[a-z_]+$/.test(body.error) ? body.error : 'save_failed';
  }

  /** Stops for good: no more status callbacks, messages or reconnects, even from a socket still connecting. */
  close(): void {
    this.closed = true;
    this.outbox = [];
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    socket.close();
  }
}

/**
 * Runs the simulation inside the browser: used when no server is reachable
 * (static demo, GitHub Pages) so the office is always alive. The world is kept
 * in localStorage, so a reload continues the same company.
 */
export class LocalBackend implements Backend {
  readonly kind = 'local';
  private sim: Simulator;
  private timer: ReturnType<typeof setInterval>;
  private last = performance.now();
  private lastSave = this.last;
  /** A failed save was reported; the next one is reported only after a save succeeds again. */
  private storageWarned = false;
  private readonly save = () => {
    if (store(WORLD_KEY, JSON.stringify(this.sim.world))) {
      this.storageWarned = false;
    } else if (!this.storageWarned) {
      // Full or blocked storage loses the company on reload: say so once instead of every 5 s.
      this.storageWarned = true;
      this.onMessage({ type: 'error', message: 'storage_full' });
    }
  };
  /** Revision counter and the copy of the world the UI holds, exactly like the server keeps them. */
  private rev = 0;
  private lastSent: World;

  constructor(
    private onMessage: OnMessage,
    seed = Date.now(),
  ) {
    this.sim = new Simulator(loadLocalWorld() ?? createWorld({ seed }));
    this.lastSent = structuredClone(this.sim.world);
    onMessage({ type: 'snapshot', rev: this.rev, world: this.lastSent });
    this.timer = setInterval(() => this.tick(), TICK_MS);
    window.addEventListener('pagehide', this.save);
    window.addEventListener('beforeunload', this.save);
  }

  /** Events and effects of commands, delivered with the next tick as the server does. */
  private pendingEvents: GameEvent[] = [];
  private pendingEffects: Effect[] = [];

  /** The simulation mutates one world in place; the UI gets a copy, as it would from the server. */
  private snapshot(): void {
    this.rev += 1;
    this.lastSent = structuredClone(this.sim.world);
    this.onMessage({ type: 'snapshot', rev: this.rev, world: this.lastSent });
  }

  /**
   * Sends what changed since the last message, with these events and effects, in the same wire
   * format as the server. Nothing goes out when nothing changed.
   */
  private publish(events: GameEvent[], effects: Effect[]): void {
    // The patch is made from a copy: its values end up in the UI's world, and the simulation
    // goes on mutating its own objects in place (a hired agent's knowledge, say). The copy is
    // never changed afterwards, so the UI and the next diff can share it.
    const next = structuredClone(this.sim.world);
    const patch = diff(this.lastSent, next);
    if (patch.length === 0 && events.length === 0 && effects.length === 0) return;
    const base = this.rev;
    this.rev += 1;
    this.lastSent = next;
    this.onMessage({ type: 'tick', rev: this.rev, base, patch, events, effects });
  }

  private tick(): void {
    const now = performance.now();
    const { events, effects } = this.sim.advance(now - this.last);
    this.last = now;
    events.unshift(...this.pendingEvents);
    effects.push(...this.pendingEffects);
    this.pendingEvents = [];
    this.pendingEffects = [];
    // Asked to report everything, the founder tells of the owner's finished tasks here as the
    // server does (nothing waits for the owner in the demo, so there is nothing to announce).
    const world = this.sim.world;
    if (world.founder.persona.reportAll)
      for (const event of events) {
        const line = report(world, event);
        if (line)
          pushFounder(world, {
            at: Date.now(),
            from: 'founder',
            text: null,
            line,
            via: 'announce',
            taskId: event.taskId ?? null,
          });
      }
    // A paused office does not move and commands publish their own changes, so there is nothing
    // to send; skipping it saves copying the whole world four times a second.
    if (!this.sim.world.clock.paused || events.length > 0 || effects.length > 0)
      this.publish(events, effects);
    if (now - this.lastSave >= SAVE_EVERY_MS) {
      this.lastSave = now;
      this.save();
    }
  }

  send(message: ClientMessage): void {
    // Validate exactly like the server does, so both backends accept the same commands.
    const parsed = ClientMessage.safeParse(message);
    if (!parsed.success) {
      this.onMessage({ type: 'error', message: 'invalid_command' });
      return;
    }
    if (parsed.data.type === 'resync') {
      this.snapshot();
      return;
    }
    const res = emptyResult();
    const seed = this.sim.world.seed;
    try {
      this.apply(parsed.data, res);
    } catch (err) {
      if (err instanceof CommandError) this.onMessage({ type: 'error', message: err.code });
      else throw err;
    } finally {
      this.pendingEvents.push(...res.events);
      this.pendingEffects.push(...res.effects);
    }
    // As on the server: a new company arrives whole, any other change as a patch at once (its
    // events follow with the next tick). Copying the whole world for every click is what the
    // patches are there to avoid.
    if (this.sim.world.seed !== seed) this.snapshot();
    else this.publish([], []);
  }

  exportSave(): Promise<string> {
    return Promise.resolve(JSON.stringify(this.sim.world));
  }

  importSave(text: string): Promise<string | null> {
    try {
      const world = adoptSave(this.sim.world, readSave(JSON.parse(text)), Date.now());
      // The browser has no repository: a save from real agents continues as a simulation.
      if (world.settings.mode === 'real') leaveRepository(world, []);
      // The office it replaces stays in the browser under its own key, as the server backs it up;
      // like the server, nothing is replaced when that copy cannot be kept.
      if (!store(REPLACED_WORLD_KEY, JSON.stringify(this.sim.world))) return Promise.resolve('save_no_room');
      this.pendingEvents = [];
      this.pendingEffects = [];
      this.sim.world = world;
      this.save();
    } catch (err) {
      if (err instanceof CommandError) return Promise.resolve(err.code);
      if (err instanceof SyntaxError) return Promise.resolve('save_invalid');
      throw err;
    }
    this.snapshot();
    return Promise.resolve(null);
  }

  private apply(message: ClientMessage, res: ReturnType<typeof emptyResult>): void {
    const world = this.sim.world;
    switch (message.type) {
      case 'create_task': {
        // These commands log their own events; forward them like the other commands' results.
        const mark = world.log.length;
        createTask(world, {
          title: message.title,
          ...(message.description !== undefined ? { description: message.description } : {}),
          ...(message.role ? { role: message.role } : {}),
        });
        res.events.push(...world.log.slice(mark));
        break;
      }
      case 'cancel_task': {
        const mark = world.log.length;
        cancelTask(world, message.taskId);
        res.events.push(...world.log.slice(mark));
        break;
      }
      case 'retry_task':
      case 'wake_agents':
      case 'dismiss_attention':
      case 'approve_plan':
      case 'reject_plan':
      case 'accept_work':
      case 'request_changes':
      case 'answer_question':
      case 'settle_dispute':
      case 'resync':
        // Only real agents (on the server) retry, wait for limits or leave work for the owner to
        // look at; resync was answered above.
        break;
      case 'configure':
      case 'set_api_key':
        // Real agents need the server: the browser cannot reach a local repository, nor keep a key.
        throw new CommandError('needs_server');
      case 'founder_say': {
        // Without the server the founder has no model: quick commands only.
        const now = Date.now();
        pushFounder(world, {
          at: now,
          from: 'owner',
          text: message.text,
          line: null,
          via: null,
          taskId: null,
        });
        const quick = quickCommand(world, message.text, now);
        let line = quick?.line ?? { key: 'founder.only_quick' };
        if (quick?.command) {
          try {
            this.apply(quick.command, res);
          } catch (err) {
            if (!(err instanceof CommandError)) throw err;
            line = { key: 'founder.refused', params: { code: err.code } };
          }
        }
        pushFounder(world, {
          at: now,
          from: 'founder',
          text: null,
          line,
          via: 'quick',
          taskId: quick?.taskId ?? null,
        });
        break;
      }
      case 'set_founder':
        setFounder(world, message);
        break;
      case 'rename_company':
        renameCompany(world, message.name);
        break;
      case 'set_budget':
        setBudget(world, message);
        break;
      case 'new_game': {
        // The same as the server: a fresh company with the same settings, in place of the old one.
        // What the old company's last commands produced goes away with it.
        this.pendingEvents = [];
        this.pendingEffects = [];
        // Always a different seed: the scene tells a replaced world from a changed one by it.
        // createWorld keeps the seed as an unsigned 32-bit number, so compare in that form.
        const now = Date.now() >>> 0;
        this.sim.world = createWorld({
          seed: now === world.seed ? (now + 1) >>> 0 : now,
          settings: structuredClone(world.settings),
          ...(message.companyName ? { companyName: message.companyName } : {}),
        });
        // Starting over must not lift the daily limits, today's spend or a pause in force.
        carryLimits(world, this.sim.world, Date.now());
        break;
      }
      case 'pause':
        setPaused(world, true);
        break;
      case 'resume':
        setPaused(world, false);
        break;
      case 'speed':
        setSpeed(world, message.speed);
        break;
      case 'hire': {
        const { type: _type, ...input } = message;
        hire(world, input, res);
        break;
      }
      case 'set_profile': {
        const { type: _type, agentId, ...input } = message;
        setProfile(world, agentId, input);
        break;
      }
      case 'train':
        train(world, message.agentId, message, res);
        break;
      case 'forget':
        forget(world, message.agentId, message.noteId);
        break;
      case 'research':
        // Only real agents use tools; the demo remembers the choice for when they come.
        research(world, message.tool, message.enabled);
        break;
      case 'fire':
        fire(world, message.agentId, res);
        break;
    }
  }

  close(): void {
    clearInterval(this.timer);
    window.removeEventListener('pagehide', this.save);
    window.removeEventListener('beforeunload', this.save);
    this.save();
  }
}

/** An HTTP address of the server, next to its WebSocket (`/api/save`, `/api/readiness`). */
export function serverUrl(path: string): string {
  const url = new URL(wsUrl(), location.href);
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  url.pathname = url.pathname.replace(/\/ws$/, '') + path;
  return url.toString();
}

/** Where this page keeps the game server's password (milestone 20). */
const TOKEN_KEY = 'agent-tycoon.token';
/** The token when the page has no storage (a private window): it lasts as long as the page. */
let remembered: string | null = null;

/**
 * Signs this page in to the game server when it was opened with `?token=` (the address the
 * server prints when it starts by hand, or the desktop app's window): the page keeps the token
 * in its own origin's storage, which no other page or port can read, unlike a cookie for this
 * host, and takes it out of the address bar, so it stays out of the history.
 */
export function signInFromAddress(): void {
  const url = new URL(location.href);
  const token = url.searchParams.get('token');
  if (!token) return;
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    remembered = token;
  }
  url.searchParams.delete('token');
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
}

/** The game server's password this page keeps, if any. */
export function serverToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? remembered;
  } catch {
    return remembered;
  }
}

/** A request to the game server, with the password this page keeps. */
export function signed(init: RequestInit = {}): RequestInit {
  const token = serverToken();
  if (!token) return init;
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${token}`);
  return { ...init, headers };
}

/** The WebSocket's address with the password: a browser's WebSocket cannot send headers. */
export function withToken(url: string): string {
  const token = serverToken();
  if (!token) return url;
  const signedUrl = new URL(url, location.href);
  signedUrl.searchParams.set('token', token);
  return signedUrl.toString();
}

export function wsUrl(): string {
  const explicit = import.meta.env.VITE_WS_URL;
  if (explicit) return explicit;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.host}/ws`;
}
