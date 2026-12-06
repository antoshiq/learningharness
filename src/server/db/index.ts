import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import fs from "node:fs";
import path from "node:path";
import { ROOT, userDataDir, userDataDirById } from "../paths";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

const g = globalThis as unknown as { __tutorDbs?: Map<string, Db> };
const dbs = (g.__tutorDbs ??= new Map());

export function openDb(file: string): Db {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(ROOT, "drizzle") });
  return db;
}

function getDbAt(file: string): Db {
  let db = dbs.get(file);
  if (!db) {
    db = openDb(file);
    dbs.set(file, db);
  }
  return db;
}

/** One connection per database file per server process (survives Next's per-route module instances). */
export function getDb(): Db {
  return getDbAt(path.join(userDataDir(), "tutor.db"));
}

/** Open or reuse the database belonging to a specific user id (used to read admin shared settings). */
export function getDbForUser(userId: number): Db {
  return getDbAt(path.join(userDataDirById(userId), "tutor.db"));
}

/** Close the current user's connection (before the database file is replaced); the next getDb() reopens it. */
export function closeDb() {
  const file = path.join(userDataDir(), "tutor.db");
  const db = dbs.get(file);
  if (db) {
    db.$client.close();
    dbs.delete(file);
  }
}

/** Close a specific user's cached connection (e.g. before deleting that user's directory). */
export function closeDbForUser(userId: number) {
  const file = path.join(userDataDirById(userId), "tutor.db");
  const db = dbs.get(file);
  if (db) {
    db.$client.close();
    dbs.delete(file);
  }
}

/** Close all cached connections (used in tests). */
export function closeAllDbs() {
  for (const db of dbs.values()) db.$client.close();
  dbs.clear();
}

export { schema };
