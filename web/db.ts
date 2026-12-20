import { type Database, openSqlite } from "vael:db";
import { v7 } from "vael:uuid";
import {
  decryptField,
  DEFAULT_BCRYPT_COST,
  encryptField,
  hashPasswordAsync,
  verifyPasswordAsync,
} from "../shared/crypto.ts";
import {
  SCHEMA_STATEMENTS,
  type Todo,
  type TodoFilter,
  todoNoteAad,
  type TodoPatch,
  type User,
  userEmailAad,
  type UserWithHash,
} from "../shared/schema.ts";

export interface WebStoreOptions {
  db: Database;
  encryptionKey: Uint8Array;
  bcryptCost?: number;
}

function rowToUserWithHash(
  row: Record<string, unknown>,
  encryptionKey: Uint8Array,
): UserWithHash {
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

function rowToTodo(
  row: Record<string, unknown>,
  encryptionKey: Uint8Array,
): Todo {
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

/**
 * Async SQLite data access layer powered by `vael:db` + `vael:crypto`.
 * Encrypts `users.encrypted_email` and `todos.encrypted_note` at rest with
 * NEO1 AES-256-GCM + row-scoped AAD.
 */
export class WebStore {
  readonly db: Database;
  readonly encryptionKey: Uint8Array;
  readonly bcryptCost: number;

  constructor(options: WebStoreOptions) {
    this.db = options.db;
    this.encryptionKey = options.encryptionKey;
    this.bcryptCost = options.bcryptCost ?? DEFAULT_BCRYPT_COST;
  }

  async findUserById(id: string): Promise<User | null> {
    const row = await this.db.queryOne(
      "SELECT id, username, password_hash, encrypted_email, token_version, created_at, updated_at FROM users WHERE id = ?",
      [id],
    );
    return row ? stripPasswordHash(rowToUserWithHash(row, this.encryptionKey)) : null;
  }

  async findUserByUsername(username: string): Promise<UserWithHash | null> {
    const row = await this.db.queryOne(
      "SELECT id, username, password_hash, encrypted_email, token_version, created_at, updated_at FROM users WHERE username = ?",
      [username],
    );
    return row ? rowToUserWithHash(row, this.encryptionKey) : null;
  }

  async registerUser(
    username: string,
    password: string,
    email?: string | null,
  ): Promise<User | null> {
    const existing = await this.findUserByUsername(username);
    if (existing) {
      return null;
    }

    const id = v7();
    const now = new Date().toISOString();
    const passwordHash = await hashPasswordAsync(password, this.bcryptCost);
    const cleanEmail = email && email.trim() !== "" ? email.trim() : null;
    const encryptedEmail = cleanEmail
      ? encryptField(this.encryptionKey, cleanEmail, userEmailAad(id))
      : null;

    await this.db.execute(
      `INSERT INTO users (id, username, password_hash, encrypted_email, token_version, created_at, updated_at)
       VALUES (@id, @username, @password_hash, @encrypted_email, 1, @created_at, @updated_at)`,
      {
        id,
        username,
        password_hash: passwordHash,
        encrypted_email: encryptedEmail,
        created_at: now,
        updated_at: now,
      },
    );

    return {
      id,
      username,
      email: cleanEmail,
      tokenVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
  }

  async authenticateUser(
    username: string,
    password: string,
  ): Promise<User | null> {
    const user = await this.findUserByUsername(username);
    if (!user) {
      return null;
    }
    const ok = await verifyPasswordAsync(password, user.passwordHash);
    if (!ok) {
      return null;
    }
    return stripPasswordHash(user);
  }

  /**
   * Increment `token_version` so any previously issued JWT for this user is
   * immediately rejected on subsequent requests.
   */
  async revokeUserTokens(userId: string): Promise<number | null> {
    const now = new Date().toISOString();
    const res = await this.db.execute(
      "UPDATE users SET token_version = token_version + 1, updated_at = @updated_at WHERE id = @id",
      { id: userId, updated_at: now },
    );
    if (res.rowsAffected === 0) {
      return null;
    }
    const row = await this.db.queryOne(
      "SELECT token_version FROM users WHERE id = ?",
      [userId],
    );
    return row ? Number(row.token_version) : null;
  }

  /**
   * Verify `currentPassword`, replace the bcrypt hash with `newPassword`, and
   * increment `token_version` atomically inside a transaction.
   */
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<User | null> {
    const row = await this.db.queryOne(
      "SELECT id, username, password_hash, encrypted_email, token_version, created_at, updated_at FROM users WHERE id = ?",
      [userId],
    );
    if (!row) {
      return null;
    }
    const existing = rowToUserWithHash(row, this.encryptionKey);
    const matches = await verifyPasswordAsync(currentPassword, existing.passwordHash);
    if (!matches) {
      return null;
    }

    const nextHash = await hashPasswordAsync(newPassword, this.bcryptCost);
    const now = new Date().toISOString();
    const nextVersion = existing.tokenVersion + 1;

    await this.db.execute(
      `UPDATE users
         SET password_hash = @password_hash,
             token_version = @token_version,
             updated_at = @updated_at
       WHERE id = @id`,
      {
        id: userId,
        password_hash: nextHash,
        token_version: nextVersion,
        updated_at: now,
      },
    );

    return {
      id: existing.id,
      username: existing.username,
      email: existing.email,
      tokenVersion: nextVersion,
      createdAt: existing.createdAt,
      updatedAt: now,
    };
  }

  async listTodos(userId: string, filter: TodoFilter = "all"): Promise<Todo[]> {
    if (filter === "open" || filter === "done") {
      const rows = await this.db.query(
        `SELECT id, user_id, title, encrypted_note, done, created_at, updated_at
           FROM todos
          WHERE user_id = ? AND done = ?
          ORDER BY created_at DESC, id DESC`,
        [userId, filter === "done" ? 1 : 0],
      );
      return rows.map((row) => rowToTodo(row, this.encryptionKey));
    }
    const rows = await this.db.query(
      `SELECT id, user_id, title, encrypted_note, done, created_at, updated_at
         FROM todos
        WHERE user_id = ?
        ORDER BY created_at DESC, id DESC`,
      [userId],
    );
    return rows.map((row) => rowToTodo(row, this.encryptionKey));
  }

  async getTodo(userId: string, todoId: string): Promise<Todo | null> {
    const row = await this.db.queryOne(
      `SELECT id, user_id, title, encrypted_note, done, created_at, updated_at
         FROM todos
        WHERE id = ? AND user_id = ?`,
      [todoId, userId],
    );
    return row ? rowToTodo(row, this.encryptionKey) : null;
  }

  async createTodo(
    userId: string,
    title: string,
    note: string | null = null,
  ): Promise<Todo> {
    const id = v7();
    const now = new Date().toISOString();
    const encryptedNote =
      note !== null
        ? encryptField(this.encryptionKey, note, todoNoteAad(userId, id))
        : null;

    await this.db.execute(
      `INSERT INTO todos (id, user_id, title, encrypted_note, done, created_at, updated_at)
       VALUES (@id, @user_id, @title, @encrypted_note, 0, @created_at, @updated_at)`,
      {
        id,
        user_id: userId,
        title,
        encrypted_note: encryptedNote,
        created_at: now,
        updated_at: now,
      },
    );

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

  async updateTodo(
    userId: string,
    todoId: string,
    patch: TodoPatch,
  ): Promise<Todo | null> {
    return this.db.transaction(async (tx) => {
      const row = await tx.queryOne(
        `SELECT id, user_id, title, encrypted_note, done, created_at, updated_at
           FROM todos
          WHERE id = ? AND user_id = ?`,
        [todoId, userId],
      );
      if (!row) {
        return null;
      }
      const existing = rowToTodo(row, this.encryptionKey);
      const nextTitle = patch.title !== undefined ? patch.title : existing.title;
      const nextNote = patch.note !== undefined ? patch.note : existing.note;
      const nextDone = patch.done !== undefined ? patch.done : existing.done;
      const now = new Date().toISOString();
      const encryptedNote =
        nextNote !== null
          ? encryptField(this.encryptionKey, nextNote, todoNoteAad(userId, todoId))
          : null;

      await tx.execute(
        `UPDATE todos
            SET title = @title,
                encrypted_note = @encrypted_note,
                done = @done,
                updated_at = @updated_at
          WHERE id = @id AND user_id = @user_id`,
        {
          id: todoId,
          user_id: userId,
          title: nextTitle,
          encrypted_note: encryptedNote,
          done: nextDone ? 1 : 0,
          updated_at: now,
        },
      );

      return {
        ...existing,
        title: nextTitle,
        note: nextNote,
        done: nextDone,
        updatedAt: now,
      };
    });
  }

  async toggleTodo(userId: string, todoId: string): Promise<Todo | null> {
    const existing = await this.getTodo(userId, todoId);
    if (!existing) {
      return null;
    }
    return this.updateTodo(userId, todoId, { done: !existing.done });
  }

  async deleteTodo(userId: string, todoId: string): Promise<boolean> {
    const result = await this.db.execute(
      "DELETE FROM todos WHERE id = ? AND user_id = ?",
      [todoId, userId],
    );
    return result.rowsAffected > 0;
  }
}
