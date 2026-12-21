/**
 * Shared SQLite schema and domain types used by both:
 *   - `web/` (async `vael:db` on `vjs`)
 *   - `cli/` (sync `node:sqlite` on both `vjs` and `vjs-lite`)
 *
 * Both applications read and write the exact same SQLite database file and
 * use identical NEO1 AES-256-GCM encryption for `todos.encrypted_note` and
 * `users.encrypted_email`.
 */

export type TodoFilter = "all" | "open" | "done";

export interface User {
  id: string;
  username: string;
  /** Decrypted email (stored encrypted in SQLite as `encrypted_email`). */
  email: string | null;
  /** Incremented on password change and sign-out to invalidate older JWTs. */
  tokenVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface UserWithHash extends User {
  passwordHash: string;
}

export interface Todo {
  id: string;
  userId: string;
  title: string;
  /** Decrypted secret note (stored encrypted in SQLite as `encrypted_note`). */
  note: string | null;
  done: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TodoPatch {
  title?: string;
  note?: string | null;
  done?: boolean;
}

/** Associated Authenticated Data (AAD) binding a user's encrypted email to their ID. */
export function userEmailAad(userId: string): string {
  return `user:${userId}:email`;
}

/** Associated Authenticated Data (AAD) binding a todo's encrypted note to its owner + ID. */
export function todoNoteAad(userId: string, todoId: string): string {
  return `user:${userId}:todo:${todoId}:note`;
}
