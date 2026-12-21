import type { Database } from "vael:db";
import { v7 } from "vael:uuid";
import { decryptField, encryptField } from "@vaelworks/shared/crypto";
import {
  type Todo,
  type TodoFilter,
  todoNoteAad,
  type TodoPatch,
} from "@vaelworks/shared/schema";
import type { AppDb, TodoRow } from "./types.ts";

function rowToTodo(row: TodoRow, encryptionKey: Uint8Array): Todo {
  const id = String(row.id);
  const userId = String(row.user_id);
  return {
    id,
    userId,
    title: String(row.title),
    note: row.encrypted_note
      ? decryptField(encryptionKey, String(row.encrypted_note), todoNoteAad(userId, id))
      : null,
    done: Boolean(Number(row.done)),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/** Async todo repository using `vael:db`'s typed fluent query builder + AES-256-GCM note encryption. */
export class TodoRepository {
  readonly db: Database<AppDb>;
  readonly encryptionKey: Uint8Array;

  constructor(db: Database<AppDb>, encryptionKey: Uint8Array) {
    this.db = db;
    this.encryptionKey = encryptionKey;
  }

  async list(userId: string, filter: TodoFilter = "all"): Promise<Todo[]> {
    let query = this.db
      .from("todos")
      .select(
        "id",
        "user_id",
        "title",
        "encrypted_note",
        "done",
        "created_at",
        "updated_at",
      )
      .where("user_id", userId);

    if (filter === "open" || filter === "done") {
      query = query.where("done", filter === "done" ? 1 : 0);
    }

    const rows = await query.orderDesc("created_at").orderDesc("id").all();
    return rows.map((row) => rowToTodo(row, this.encryptionKey));
  }

  async get(userId: string, todoId: string): Promise<Todo | null> {
    const row = await this.db
      .from("todos")
      .select(
        "id",
        "user_id",
        "title",
        "encrypted_note",
        "done",
        "created_at",
        "updated_at",
      )
      .where("id", todoId)
      .where("user_id", userId)
      .first();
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

    await this.db
      .insertInto("todos")
      .values({
        id,
        user_id: userId,
        title,
        encrypted_note: encryptedNote,
        done: 0,
        created_at: now,
        updated_at: now,
      })
      .execute();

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
      const row = await tx
        .from("todos")
        .select(
          "id",
          "user_id",
          "title",
          "encrypted_note",
          "done",
          "created_at",
          "updated_at",
        )
        .where("id", todoId)
        .where("user_id", userId)
        .first();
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

      await tx
        .update("todos")
        .set("title", nextTitle)
        .set("encrypted_note", encryptedNote)
        .set("done", nextDone ? 1 : 0)
        .set("updated_at", now)
        .where("id", todoId)
        .where("user_id", userId)
        .execute();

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
    const result = await this.db
      .deleteFrom("todos")
      .where("id", todoId)
      .where("user_id", userId)
      .execute();
    return result.rowsAffected > 0;
  }
}
