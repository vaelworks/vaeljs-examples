import { DatabaseSync, type Row } from "node:sqlite";
import { readTextFileSync } from "vael:fs";
import { dirname, join } from "vael:path";
import { v7 } from "vael:uuid";
import { fileURLToPath } from "node:url";
import {
  decryptField,
  DEFAULT_BCRYPT_COST,
  encryptField,
  hashPasswordSync,
  verifyPasswordSync,
} from "@vaelworks/shared/crypto";
import {
  type Todo,
  type TodoFilter,
  todoNoteAad,
  type User,
  userEmailAad,
  type UserWithHash,
} from "@vaelworks/shared/schema";

const WORKSPACE_ROOT = dirname(
  dirname(dirname(fileURLToPath(import.meta.url))),
);
const INIT_MIGRATION_SQL_PATH = join(
  WORKSPACE_ROOT,
  "migrations",
  "0001_init.up.sql",
);

export interface RawEncryptedRow {
  id: string;
  username: string;
  title: string;
  encryptedNote: string | null;
  decryptedNote: string | null;
  done: boolean;
}

export interface CliStoreOptions {
  dbPath: string;
  encryptionKey: Uint8Array;
  bcryptCost?: number;
}

function rowToUserWithHash(row: Row, encryptionKey: Uint8Array): UserWithHash {
  const id = String(row.id);
  const encryptedEmail =
    row.encrypted_email === null || row.encrypted_email === undefined
      ? null
      : String(row.encrypted_email);
  return {
    id,
    username: String(row.username),
    passwordHash: String(row.password_hash),
    email: encryptedEmail
      ? decryptField(encryptionKey, encryptedEmail, userEmailAad(id))
      : null,
    tokenVersion: Number(row.token_version),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function stripPasswordHash(user: UserWithHash): User {
  const { passwordHash: _ignored, ...safe } = user;
  return safe;
}

function rowToTodo(row: Row, encryptionKey: Uint8Array): Todo {
  const id = String(row.id);
  const userId = String(row.user_id);
  const encryptedNote =
    row.encrypted_note === null || row.encrypted_note === undefined
      ? null
      : String(row.encrypted_note);
  return {
    id,
    userId,
    title: String(row.title),
    note: encryptedNote
      ? decryptField(encryptionKey, encryptedNote, todoNoteAad(userId, id))
      : null,
    done: Boolean(Number(row.done)),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/**
 * Synchronous SQLite store built on `node:sqlite` + `vael:crypto`.
 * Runs identically on both `vjs` (V8) and `vjs-lite` (QuickJS) and shares
 * the exact same schema and NEO1 AES-256-GCM encryption as `web/db.ts`.
 */
export class CliStore {
  readonly db: DatabaseSync;
  readonly encryptionKey: Uint8Array;
  readonly bcryptCost: number;

  constructor(options: CliStoreOptions) {
    this.db = new DatabaseSync(options.dbPath);
    this.encryptionKey = options.encryptionKey;
    this.bcryptCost = options.bcryptCost ?? DEFAULT_BCRYPT_COST;
    this.db.exec("PRAGMA foreign_keys = ON");
    const hasUsersTable = this.db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'",
      )
      .get();
    if (!hasUsersTable) {
      this.db.exec(readTextFileSync(INIT_MIGRATION_SQL_PATH));
    }
  }

  close(): void {
    this.db.close();
  }

  findUserById(id: string): User | null {
    const row = this.db
      .prepare(
        "SELECT id, username, password_hash, encrypted_email, token_version, created_at, updated_at FROM users WHERE id = ?",
      )
      .get(id);
    return row ? stripPasswordHash(rowToUserWithHash(row, this.encryptionKey)) : null;
  }

  findUserByUsername(username: string): UserWithHash | null {
    const row = this.db
      .prepare(
        "SELECT id, username, password_hash, encrypted_email, token_version, created_at, updated_at FROM users WHERE username = ?",
      )
      .get(username);
    return row ? rowToUserWithHash(row, this.encryptionKey) : null;
  }

  registerUser(
    username: string,
    password: string,
    email?: string | null,
  ): User | null {
    if (this.findUserByUsername(username)) {
      return null;
    }
    const id = v7();
    const now = new Date().toISOString();
    const passwordHash = hashPasswordSync(password, this.bcryptCost);
    const cleanEmail = email && email.trim() !== "" ? email.trim() : null;
    const encryptedEmail = cleanEmail
      ? encryptField(this.encryptionKey, cleanEmail, userEmailAad(id))
      : null;

    this.db
      .prepare(
        `INSERT INTO users (id, username, password_hash, encrypted_email, token_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(id, username, passwordHash, encryptedEmail, now, now);

    return {
      id,
      username,
      email: cleanEmail,
      tokenVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
  }

  authenticateUser(username: string, password: string): User | null {
    const user = this.findUserByUsername(username);
    if (!user) {
      return null;
    }
    if (!verifyPasswordSync(password, user.passwordHash)) {
      return null;
    }
    return stripPasswordHash(user);
  }

  revokeUserTokens(userId: string): number | null {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        "UPDATE users SET token_version = token_version + 1, updated_at = ? WHERE id = ?",
      )
      .run(now, userId);
    if (Number(res.changes) === 0) {
      return null;
    }
    const row = this.db
      .prepare("SELECT token_version FROM users WHERE id = ?")
      .get(userId);
    return row ? Number(row.token_version) : null;
  }

  changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): User | null {
    const row = this.db
      .prepare(
        "SELECT id, username, password_hash, encrypted_email, token_version, created_at, updated_at FROM users WHERE id = ?",
      )
      .get(userId);
    if (!row) {
      return null;
    }
    const existing = rowToUserWithHash(row, this.encryptionKey);
    if (!verifyPasswordSync(currentPassword, existing.passwordHash)) {
      return null;
    }
    const nextHash = hashPasswordSync(newPassword, this.bcryptCost);
    const nextVersion = existing.tokenVersion + 1;
    const now = new Date().toISOString();

    this.db
      .prepare(
        "UPDATE users SET password_hash = ?, token_version = ?, updated_at = ? WHERE id = ?",
      )
      .run(nextHash, nextVersion, now, userId);

    return {
      id: existing.id,
      username: existing.username,
      email: existing.email,
      tokenVersion: nextVersion,
      createdAt: existing.createdAt,
      updatedAt: now,
    };
  }

  listTodos(userId: string, filter: TodoFilter = "all"): Todo[] {
    if (filter === "open" || filter === "done") {
      const rows = this.db
        .prepare(
          `SELECT id, user_id, title, encrypted_note, done, created_at, updated_at
             FROM todos
            WHERE user_id = ? AND done = ?
            ORDER BY created_at DESC, id DESC`,
        )
        .all(userId, filter === "done" ? 1 : 0);
      return rows.map((row) => rowToTodo(row, this.encryptionKey));
    }
    const rows = this.db
      .prepare(
        `SELECT id, user_id, title, encrypted_note, done, created_at, updated_at
           FROM todos
          WHERE user_id = ?
          ORDER BY created_at DESC, id DESC`,
      )
      .all(userId);
    return rows.map((row) => rowToTodo(row, this.encryptionKey));
  }

  createTodo(userId: string, title: string, note: string | null = null): Todo {
    const id = v7();
    const now = new Date().toISOString();
    const encryptedNote =
      note !== null
        ? encryptField(this.encryptionKey, note, todoNoteAad(userId, id))
        : null;

    this.db
      .prepare(
        `INSERT INTO todos (id, user_id, title, encrypted_note, done, created_at, updated_at)
         VALUES (?, ?, ?, ?, 0, ?, ?)`,
      )
      .run(id, userId, title, encryptedNote, now, now);

    return {
      id,
      userId,
      title,
      note,
      done: false,
      createdAt: now,
      updatedAt: now,
    };
  }

  toggleTodo(userId: string, todoId: string): Todo | null {
    const row = this.db
      .prepare(
        `SELECT id, user_id, title, encrypted_note, done, created_at, updated_at
           FROM todos
          WHERE id = ? AND user_id = ?`,
      )
      .get(todoId, userId);
    if (!row) {
      return null;
    }
    const existing = rowToTodo(row, this.encryptionKey);
    const nextDone = !existing.done;
    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE todos SET done = ?, updated_at = ? WHERE id = ? AND user_id = ?")
      .run(nextDone ? 1 : 0, now, todoId, userId);
    return {
      ...existing,
      done: nextDone,
      updatedAt: now,
    };
  }

  deleteTodo(userId: string, todoId: string): boolean {
    const res = this.db
      .prepare("DELETE FROM todos WHERE id = ? AND user_id = ?")
      .run(todoId, userId);
    return Number(res.changes) > 0;
  }

  /**
   * Inspect raw encrypted note ciphertext stored in SQLite alongside the
   * decrypted plaintext to demonstrate encryption-at-rest.
   */
  inspectEncryptedTodos(userId: string): RawEncryptedRow[] {
    const rows = this.db
      .prepare(
        `SELECT t.id, u.username, t.title, t.encrypted_note, t.done
           FROM todos t
           JOIN users u ON u.id = t.user_id
          WHERE t.user_id = ?
          ORDER BY t.created_at DESC, t.id DESC`,
      )
      .all(userId);
    return rows.map((row) => {
      const id = String(row.id);
      const encryptedNote =
        row.encrypted_note === null || row.encrypted_note === undefined
          ? null
          : String(row.encrypted_note);
      return {
        id,
        username: String(row.username),
        title: String(row.title),
        encryptedNote,
        decryptedNote: encryptedNote
          ? decryptField(this.encryptionKey, encryptedNote, todoNoteAad(userId, id))
          : null,
        done: Boolean(Number(row.done)),
      };
    });
  }
}
