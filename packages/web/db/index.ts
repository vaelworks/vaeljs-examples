import { type Database, openSqlite } from "vael:db";
import { up } from "vael:db/migrate";
import { dirname, join } from "vael:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_BCRYPT_COST } from "@vaelworks/shared/crypto";
import { TodoRepository } from "./todos.ts";
import type { AppDb } from "./types.ts";
import { UserRepository } from "./users.ts";

export type { AppDb, TodoRow, UserRow } from "./types.ts";

const WORKSPACE_ROOT = dirname(
  dirname(dirname(dirname(fileURLToPath(import.meta.url)))),
);

/** Default path to the workspace's `migrations/` directory. */
export const MIGRATIONS_DIR = join(WORKSPACE_ROOT, "migrations");

export const MIGRATION_OPTIONS = {
  module: "todo",
  managedObjects: ["users", "todos"],
} as const;

export interface WebStoreOptions {
  db: Database<AppDb>;
  encryptionKey: Uint8Array;
  bcryptCost?: number;
}

/** Enable foreign keys and apply pending SQL migrations via `vael:db/migrate`. */
export async function initSchema(
  db: Database<AppDb>,
  migrationsDir: string = MIGRATIONS_DIR,
): Promise<void> {
  await db.execute("PRAGMA foreign_keys = ON");
  await up(db, migrationsDir, MIGRATION_OPTIONS);
}

/** Open a typed SQLite database via `vael:db` and apply pending migrations. */
export async function openAppDb(
  database = "./todo.db",
  migrationsDir: string = MIGRATIONS_DIR,
): Promise<Database<AppDb>> {
  const db = await openSqlite<AppDb>(database);
  try {
    await initSchema(db, migrationsDir);
    return db;
  } catch (err) {
    await db.close();
    throw err;
  }
}

/** Grouped async repositories for the web app. */
export class WebStore {
  readonly db: Database<AppDb>;
  readonly users: UserRepository;
  readonly todos: TodoRepository;

  constructor(options: WebStoreOptions) {
    this.db = options.db;
    const cost = options.bcryptCost ?? DEFAULT_BCRYPT_COST;
    this.users = new UserRepository(options.db, options.encryptionKey, cost);
    this.todos = new TodoRepository(options.db, options.encryptionKey);
  }
}
