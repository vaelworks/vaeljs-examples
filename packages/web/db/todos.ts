import type { Database } from "vael:db";
import { v7 } from "vael:uuid";
import { decryptField, encryptField } from "@vaelworks/shared/crypto";
import {
  type Todo,
  type TodoFilter,
  todoNoteAad,
  type TodoPatch,
} from "@vaelworks/shared/schema";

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

/** Async todo repository backed by `vael:db` + AES-256-GCM note encryption. */
export class TodoRepository {
  readonly db: Database;
  readonly encryptionKey: Uint8Array;

  constructor(db: Database, encryptionKey: Uint8Array) {
    this.db = db;
    this.encryptionKey = encryptionKey;
  }

  async list(userId: string, filter: TodoFilter = "all"): Promise<Todo[]> {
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

  async get(userId: string, todoId: string): Promise<Todo | null> {
    const row = await this.db.queryOne(
      `SELECT id, user_id, title, encrypted_note, done, created_at, updated_at
         FROM todos
        WHERE id = ? AND user_id = ?`,
      [todoId, userId],
    );
    return row ? rowToTodo(row, this.encryptionKey) : null;
  }

  async create(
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

  async update(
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

  async toggle(userId: string, todoId: string): Promise<Todo | null> {
    const existing = await this.get(userId, todoId);
    if (!existing) {
      return null;
    }
    return this.update(userId, todoId, { done: !existing.done });
  }

  async delete(userId: string, todoId: string): Promise<boolean> {
    const result = await this.db.execute(
      "DELETE FROM todos WHERE id = ? AND user_id = ?",
      [todoId, userId],
    );
    return result.rowsAffected > 0;
  }
}
