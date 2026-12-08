import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_WORKSPACE_ID, WorldVersionError, isWorldLike, migrateWorld } from '@agent-tycoon/shared';
import type { GameEvent, World } from '@agent-tycoon/shared';

/**
 * Where worlds live. One world per workspace; events are appended per workspace so the
 * full history survives even though the in-memory log is trimmed. `loadWorld` returns a
 * world already brought up to the current save version.
 */
export interface WorldStore {
  loadWorld(workspaceId?: string): World | null;
  /** Keyed by `world.workspaceId`. */
  saveWorld(world: World): void;
  appendEvents(workspaceId: string, events: GameEvent[]): void;
  /** Keeps a copy of a world an imported save or a new game replaces (only the latest `MAX_REPLACED_BACKUPS`). */
  backupWorld(world: World): void;
  /** Events of one workspace, or of every workspace when none is given. */
  countEvents(workspaceId?: string): number;
  close(): void;
}

/** Version of the SQLite schema; bumped together with `SCHEMA_MIGRATIONS`. */
export const SCHEMA_VERSION = 3;

/** Worlds replaced by an imported save or a new game that are kept per workspace; older ones go. */
export const MAX_REPLACED_BACKUPS = 10;

interface SchemaMigration {
  from: number;
  to: number;
  migrate(db: DatabaseSync): void;
}

/**
 * v1 -> v2: everything gets a `workspace_id`. The world table is keyed by it (the single
 * world of the old schema becomes the `local` workspace), events are unique per workspace.
 * The oldest databases predate `world_backup`, so it is created before it is widened.
 */
function migrateSchemaV1ToV2(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE world_v2 (
      workspace_id TEXT PRIMARY KEY,
      json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO world_v2 (workspace_id, json, updated_at)
      SELECT '${DEFAULT_WORKSPACE_ID}', json, updated_at FROM world WHERE id = 1;
    DROP TABLE world;
    ALTER TABLE world_v2 RENAME TO world;

    CREATE TABLE events_v2 (
      workspace_id TEXT NOT NULL DEFAULT '${DEFAULT_WORKSPACE_ID}',
      id INTEGER NOT NULL,
      at INTEGER NOT NULL,
      kind TEXT NOT NULL,
      json TEXT NOT NULL,
      PRIMARY KEY (workspace_id, id)
    );
    INSERT INTO events_v2 (workspace_id, id, at, kind, json)
      SELECT '${DEFAULT_WORKSPACE_ID}', id, at, kind, json FROM events;
    DROP TABLE events;
    ALTER TABLE events_v2 RENAME TO events;

    CREATE TABLE IF NOT EXISTS world_backup (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      json TEXT NOT NULL,
      failed_at TEXT NOT NULL
    );
    ALTER TABLE world_backup ADD COLUMN workspace_id TEXT NOT NULL DEFAULT '${DEFAULT_WORKSPACE_ID}';
  `);
}

/**
 * v2 -> v3: a backup says why it was made. A world the build could not read (`unreadable`)
 * is kept for good; one an imported save replaced (`replaced`) only among the latest few.
 */
function migrateSchemaV2ToV3(db: DatabaseSync): void {
  db.exec(`ALTER TABLE world_backup ADD COLUMN reason TEXT NOT NULL DEFAULT 'unreadable'`);
}

const SCHEMA_MIGRATIONS: SchemaMigration[] = [
  { from: 1, to: 2, migrate: migrateSchemaV1ToV2 },
  { from: 2, to: 3, migrate: migrateSchemaV2ToV3 },
];

/** The current schema, as created in an empty database. */
function createSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE world (
      workspace_id TEXT PRIMARY KEY,
      json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE events (
      workspace_id TEXT NOT NULL DEFAULT '${DEFAULT_WORKSPACE_ID}',
      id INTEGER NOT NULL,
      at INTEGER NOT NULL,
      kind TEXT NOT NULL,
      json TEXT NOT NULL,
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE world_backup (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id TEXT NOT NULL DEFAULT '${DEFAULT_WORKSPACE_ID}',
      json TEXT NOT NULL,
      failed_at TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT 'unreadable'
    );
  `);
}

function hasTable(db: DatabaseSync, name: string): boolean {
  return (
    db.prepare(`SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name) !==
    undefined
  );
}

/** 0 for an empty database, 1 for one made before `schema_version` existed, else the stored version. */
function schemaVersion(db: DatabaseSync): number {
  if (hasTable(db, 'schema_version')) {
    const row = db.prepare('SELECT version FROM schema_version WHERE id = 1').get() as
      { version: number } | undefined;
    if (row) return row.version;
  }
  return hasTable(db, 'world') ? 1 : 0;
}

/** Creates or upgrades the schema, in one transaction, and records `SCHEMA_VERSION`. */
function migrateSchema(db: DatabaseSync): void {
  db.exec('BEGIN');
  try {
    let version = schemaVersion(db);
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_version (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        version INTEGER NOT NULL
      );
    `);
    if (version > SCHEMA_VERSION)
      throw new Error(`Database schema is version ${version}; this build supports up to ${SCHEMA_VERSION}`);
    if (version === 0) {
      createSchema(db);
      version = SCHEMA_VERSION;
    }
    for (const step of SCHEMA_MIGRATIONS) {
      if (version !== step.from) continue;
      step.migrate(db);
      version = step.to;
    }
    if (version !== SCHEMA_VERSION)
      throw new Error(`No migration path from database schema version ${version}`);
    db.prepare(
      `INSERT INTO schema_version (id, version) VALUES (1, ?)
       ON CONFLICT(id) DO UPDATE SET version = excluded.version`,
    ).run(version);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Local persistence on SQLite (Node's built-in driver, so there is nothing native to compile).
 * Each workspace's world is stored as a JSON snapshot. Opening a database made by an older
 * build upgrades its schema; a world saved by an older build is migrated when loaded.
 */
export class SqliteWorldStore implements WorldStore {
  private db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL');
    migrateSchema(this.db);
  }

  loadWorld(workspaceId: string = DEFAULT_WORKSPACE_ID): World | null {
    const row = this.db.prepare('SELECT json FROM world WHERE workspace_id = ?').get(workspaceId) as
      { json: string } | undefined;
    if (!row) return null;
    try {
      const parsed: unknown = JSON.parse(row.json);
      if (!isWorldLike(parsed)) throw new Error('not a world');
      return migrateWorld(parsed);
    } catch (err) {
      // A save this build cannot read must not stop the server from starting, and must not be
      // lost either: keep a copy, free the slot, and let the caller start a fresh world.
      const why = err instanceof WorldVersionError ? 'saved world is too new' : 'saved world is corrupt';
      console.error(`[agent-tycoon] ${why}, starting a new one:`, err);
      this.backup(workspaceId, row.json);
      return null;
    }
  }

  private backup(workspaceId: string, json: string): void {
    this.db
      .prepare('INSERT INTO world_backup (workspace_id, json, failed_at) VALUES (?, ?, ?)')
      .run(workspaceId, json, new Date().toISOString());
    this.db.prepare('DELETE FROM world WHERE workspace_id = ?').run(workspaceId);
  }

  backupWorld(world: World): void {
    this.db
      .prepare(
        `INSERT INTO world_backup (workspace_id, json, failed_at, reason) VALUES (?, ?, ?, 'replaced')`,
      )
      .run(world.workspaceId, JSON.stringify(world), new Date().toISOString());
    // A full world per import adds up: only the latest few replaced ones stay.
    this.db
      .prepare(
        `DELETE FROM world_backup WHERE workspace_id = ? AND reason = 'replaced' AND id NOT IN (
           SELECT id FROM world_backup WHERE workspace_id = ? AND reason = 'replaced' ORDER BY id DESC LIMIT ?
         )`,
      )
      .run(world.workspaceId, world.workspaceId, MAX_REPLACED_BACKUPS);
  }

  saveWorld(world: World): void {
    this.db
      .prepare(
        `INSERT INTO world (workspace_id, json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(workspace_id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
      )
      .run(world.workspaceId, JSON.stringify(world), new Date().toISOString());
  }

  appendEvents(workspaceId: string, events: GameEvent[]): void {
    if (events.length === 0) return;
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO events (workspace_id, id, at, kind, json) VALUES (?, ?, ?, ?, ?)',
    );
    this.db.exec('BEGIN');
    try {
      for (const e of events) insert.run(workspaceId, e.id, e.at, e.kind, JSON.stringify(e));
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  countEvents(workspaceId?: string): number {
    const row =
      workspaceId === undefined
        ? this.db.prepare('SELECT COUNT(*) AS n FROM events').get()
        : this.db.prepare('SELECT COUNT(*) AS n FROM events WHERE workspace_id = ?').get(workspaceId);
    return (row as { n: number }).n;
  }

  /** Saves set aside because they could not be read, newest last. */
  countBackups(workspaceId?: string): number {
    const row =
      workspaceId === undefined
        ? this.db.prepare('SELECT COUNT(*) AS n FROM world_backup').get()
        : this.db.prepare('SELECT COUNT(*) AS n FROM world_backup WHERE workspace_id = ?').get(workspaceId);
    return (row as { n: number }).n;
  }

  close(): void {
    this.db.close();
  }
}

/** @deprecated Use `SqliteWorldStore` (or the `WorldStore` interface). */
export const Store = SqliteWorldStore;
/** @deprecated Use `SqliteWorldStore` (or the `WorldStore` interface). */
export type Store = SqliteWorldStore;
