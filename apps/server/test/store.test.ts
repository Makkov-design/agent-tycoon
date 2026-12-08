import { mkdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WORKSPACE_ID, WORLD_VERSION, createWorld } from '@agent-tycoon/shared';
import type { GameEvent, World } from '@agent-tycoon/shared';
import { GameHub } from '../src/hub';
import { MAX_REPLACED_BACKUPS, SCHEMA_VERSION, SqliteWorldStore, Store } from '../src/store';
import type { WorldStore } from '../src/store';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  vi.restoreAllMocks();
});

async function tempDb(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'agent-tycoon-store-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return join(dir, 'nested', 'agent-tycoon.sqlite');
}

function open(path: string): SqliteWorldStore {
  const store = new SqliteWorldStore(path);
  cleanups.push(() => store.close());
  return store;
}

/** A save as the version-1 code wrote it: no workspace, no version-2 fields. */
function v1Json(seed: number): string {
  const world = JSON.parse(JSON.stringify(createWorld({ seed }))) as Partial<World>;
  world.version = 1;
  delete world.workspaceId;
  delete world.ownerId;
  // Version 1 had a candidate market; version 8 drops it without drawing a new one.
  return JSON.stringify({ ...world, candidates: [{ id: 'c9', name: 'Ken', role: 'qa' }] });
}

/** The schema the pre-workspace code created, with one world and its events. */
function createLegacyDb(path: string, worldJson: string, events: GameEvent[], withBackupTable = true): void {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE world (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE events (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, json TEXT NOT NULL);
  `);
  if (withBackupTable)
    db.exec(
      'CREATE TABLE world_backup (id INTEGER PRIMARY KEY AUTOINCREMENT, json TEXT NOT NULL, failed_at TEXT NOT NULL)',
    );
  db.prepare('INSERT INTO world (id, json, updated_at) VALUES (1, ?, ?)').run(worldJson, '2026-01-01');
  const insert = db.prepare('INSERT INTO events (id, at, kind, json) VALUES (?, ?, ?, ?)');
  for (const e of events) insert.run(e.id, e.at, e.kind, JSON.stringify(e));
  db.close();
}

function columns(path: string, table: string): string[] {
  const db = new DatabaseSync(path);
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  db.close();
  return rows.map((r) => r.name);
}

function storedSchemaVersion(path: string): number {
  const db = new DatabaseSync(path);
  const row = db.prepare('SELECT version FROM schema_version WHERE id = 1').get() as { version: number };
  db.close();
  return row.version;
}

describe('SqliteWorldStore', () => {
  it('round-trips a world through a fresh in-memory database', () => {
    const store = open(':memory:');
    expect(store.loadWorld()).toBeNull();
    const world = createWorld({ seed: 1 });
    store.saveWorld(world);
    expect(store.loadWorld()).toEqual(world);
    expect(store.loadWorld(DEFAULT_WORKSPACE_ID)).toEqual(world);
    expect(store.loadWorld('elsewhere')).toBeNull();
    world.company.name = 'Renamed';
    store.saveWorld(world);
    expect(store.loadWorld()?.company.name).toBe('Renamed');
  });

  it('creates a brand-new file database at the current schema version', async () => {
    const path = await tempDb();
    const store = open(path);
    store.saveWorld(createWorld({ seed: 2, workspaceId: 'ws-a' }));
    store.close();
    cleanups.pop();
    expect(storedSchemaVersion(path)).toBe(SCHEMA_VERSION);
    expect(columns(path, 'world')).toEqual(['workspace_id', 'json', 'updated_at']);
    expect(columns(path, 'events')).toContain('workspace_id');
    expect(columns(path, 'world_backup')).toContain('workspace_id');
    // Reopening a current database is a no-op.
    expect(open(path).loadWorld('ws-a')?.seed).toBe(2);
  });

  it('upgrades a database made by the pre-workspace code and keeps its world and events', async () => {
    const path = await tempDb();
    const events: GameEvent[] = [
      { id: 7, at: 1, kind: 'company_founded', key: 'ev.company_founded' },
      { id: 9, at: 2, kind: 'task_created', key: 'ev.task_created' },
    ];
    createLegacyDb(path, v1Json(3), events);
    const store = open(path);
    expect(storedSchemaVersion(path)).toBe(SCHEMA_VERSION);
    const world = store.loadWorld();
    expect(world).not.toBeNull();
    expect(world).toMatchObject({ version: WORLD_VERSION, workspaceId: 'local', ownerId: null, seed: 3 });
    // The same office as a fresh one, but for the founder's one line offering to dress up, which
    // the migration to version 20 adds to every older save (with an id of its own).
    const fresh = createWorld({ seed: 3 });
    expect(world!.founder.conversation.messages.map((m) => m.line?.key)).toEqual(['founder.dress_up']);
    expect({
      ...world,
      nextId: fresh.nextId,
      founder: { ...world!.founder, conversation: fresh.founder.conversation },
    }).toEqual(fresh);
    expect(store.countEvents()).toBe(2);
    expect(store.countEvents('local')).toBe(2);
    expect(store.countEvents('other')).toBe(0);
    // The old ids keep working alongside new ones.
    store.appendEvents('local', [{ id: 7, at: 1, kind: 'company_founded', key: 'dup' }]);
    store.appendEvents('local', [{ id: 11, at: 3, kind: 'hired', key: 'ev.hired' }]);
    expect(store.countEvents('local')).toBe(3);
    // Saving writes the migrated world back under the local workspace.
    store.saveWorld(world!);
    expect(columns(path, 'world')).toEqual(['workspace_id', 'json', 'updated_at']);
    expect(store.loadWorld('local')?.version).toBe(WORLD_VERSION);
  });

  it('upgrades the oldest databases, made before world_backup existed', async () => {
    const path = await tempDb();
    createLegacyDb(path, v1Json(5), [], false);
    const store = open(path);
    expect(storedSchemaVersion(path)).toBe(SCHEMA_VERSION);
    expect(store.loadWorld()?.seed).toBe(5);
    expect(columns(path, 'world_backup')).toContain('workspace_id');
    expect(store.countBackups()).toBe(0);
  });

  it('keeps worlds and events apart per workspace', () => {
    const store = open(':memory:');
    const a = createWorld({ seed: 1, workspaceId: 'a', ownerId: 'alice' });
    const b = createWorld({ seed: 2, workspaceId: 'b', ownerId: 'bob' });
    store.saveWorld(a);
    store.saveWorld(b);
    expect(store.loadWorld('a')).toEqual(a);
    expect(store.loadWorld('b')).toEqual(b);
    expect(store.loadWorld()).toBeNull();
    const event: GameEvent = { id: 1, at: 0, kind: 'hired', key: 'ev.hired' };
    store.appendEvents('a', [event, { ...event, id: 2 }]);
    // The same event id in another workspace is a different event, not a duplicate.
    store.appendEvents('b', [event]);
    store.appendEvents('b', [event]);
    expect(store.countEvents('a')).toBe(2);
    expect(store.countEvents('b')).toBe(1);
    expect(store.countEvents()).toBe(3);
    expect(store.countEvents('c')).toBe(0);
  });

  it('backs up a world from a newer version instead of loading it', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = open(':memory:');
    const future = { ...createWorld({ seed: 4 }), version: WORLD_VERSION + 1 };
    store.saveWorld(future);
    expect(store.loadWorld()).toBeNull();
    expect(store.countBackups('local')).toBe(1);
    expect(store.loadWorld()).toBeNull();
    expect(store.countBackups()).toBe(1);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('too new'), expect.anything());
    // The slot is free for a fresh world, as after a corrupt save.
    const fresh = createWorld({ seed: 5 });
    store.saveWorld(fresh);
    expect(store.loadWorld()).toEqual(fresh);
  });

  it('backs up a corrupt or unrecognisable save', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = open(':memory:');
    const world = createWorld({ seed: 6 });
    store.saveWorld({ ...world, agents: 'nope' } as unknown as World);
    expect(store.loadWorld()).toBeNull();
    expect(store.countBackups()).toBe(1);
  });

  it('backs up a world an imported save replaces, keeping only the latest few', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = open(':memory:');
    // An unreadable save's backup is kept for good, however many imports follow.
    store.saveWorld({ ...createWorld({ seed: 6 }), agents: 'nope' } as unknown as World);
    expect(store.loadWorld()).toBeNull();
    const world = createWorld({ seed: 7 });
    store.saveWorld(world);
    store.backupWorld(world);
    expect(store.countBackups('local')).toBe(2);
    expect(store.loadWorld()).toEqual(world);
    for (let i = 0; i < MAX_REPLACED_BACKUPS + 3; i++) store.backupWorld({ ...world, nextId: 1000 + i });
    expect(store.countBackups('local')).toBe(MAX_REPLACED_BACKUPS + 1);
    store.backupWorld(createWorld({ seed: 8, workspaceId: 'other' }));
    expect(store.countBackups('local')).toBe(MAX_REPLACED_BACKUPS + 1);
    expect(store.countBackups('other')).toBe(1);
  });

  it('upgrades a version-2 database: its backups count as unreadable saves', async () => {
    const path = await tempDb();
    mkdirSync(dirname(path), { recursive: true });
    const db = new DatabaseSync(path);
    db.exec(`
      CREATE TABLE schema_version (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL);
      INSERT INTO schema_version (id, version) VALUES (1, 2);
      CREATE TABLE world (workspace_id TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE events (workspace_id TEXT NOT NULL DEFAULT 'local', id INTEGER NOT NULL, at INTEGER NOT NULL,
        kind TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (workspace_id, id));
      CREATE TABLE world_backup (id INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT NOT NULL DEFAULT 'local',
        json TEXT NOT NULL, failed_at TEXT NOT NULL);
      INSERT INTO world_backup (workspace_id, json, failed_at) VALUES ('local', '{}', '2026-10-01');
    `);
    db.close();
    const store = open(path);
    expect(storedSchemaVersion(path)).toBe(SCHEMA_VERSION);
    expect(columns(path, 'world_backup')).toContain('reason');
    const world = createWorld({ seed: 9 });
    for (let i = 0; i < MAX_REPLACED_BACKUPS + 1; i++) store.backupWorld(world);
    expect(store.countBackups('local')).toBe(MAX_REPLACED_BACKUPS + 1);
  });

  it('still answers to the deprecated Store name', () => {
    const store: WorldStore = new Store(':memory:');
    cleanups.push(() => store.close());
    expect(store).toBeInstanceOf(SqliteWorldStore);
  });
});

describe('GameHub with workspaces', () => {
  it('loads, saves and logs the workspace it was given', () => {
    const store = open(':memory:');
    const hub = new GameHub({ store, seed: 1, workspaceId: 'team' });
    expect(hub.workspaceId).toBe('team');
    expect(hub.world.workspaceId).toBe('team');
    hub.handle({ type: 'create_task', title: 'Scoped' });
    hub.save();
    expect(store.loadWorld('team')?.tasks.some((t) => t.title === 'Scoped')).toBe(true);
    expect(store.loadWorld()).toBeNull();
    expect(store.countEvents('team')).toBeGreaterThan(0);
    expect(store.countEvents('local')).toBe(0);
    const restored = new GameHub({ store, workspaceId: 'team' });
    expect(restored.world.tasks.some((t) => t.title === 'Scoped')).toBe(true);
    expect(new GameHub({ store, seed: 2 }).world.workspaceId).toBe(DEFAULT_WORKSPACE_ID);
  });
});
