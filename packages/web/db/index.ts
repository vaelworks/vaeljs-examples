import { type Database, openSqlite } from "vael:db";
import { DEFAULT_BCRYPT_COST } from "@vaelworks/shared/crypto";
import { SCHEMA_STATEMENTS } from "@vaelworks/shared/schema";
import { TodoRepository } from "./todos.ts";
import { UserRepository } from "./users.ts";

export interface WebStoreOptions {
  db: Database;
  encryptionKey: Uint8Array;
  bcryptCost?: number;
}

/** Initialize tables and indexes on `db`. */
export async function initSchema(db: Database): Promise<void> {
  await db.execute("PRAGMA foreign_keys = ON");
  for (const sql of SCHEMA_STATEMENTS) {
    await db.execute(sql);
  }
}

/** Open a SQLite database via `vael:db` and ensure the schema exists. */
export async function openAppDb(database = "./todo.db"): Promise<Database> {
  const db = await openSqlite(database);
  try {
    await initSchema(db);
    return db;
  } catch (err) {
    await db.close();
    throw err;
  }
}

/** Grouped async repositories for the web app. */
export class WebStore {
  readonly db: Database;
  readonly users: UserRepository;
  readonly todos: TodoRepository;

  constructor(options: WebStoreOptions) {
    this.db = options.db;
    const cost = options.bcryptCost ?? DEFAULT_BCRYPT_COST;
    this.users = new UserRepository(options.db, options.encryptionKey, cost);
    this.todos = new TodoRepository(options.db, options.encryptionKey);
  }
}
