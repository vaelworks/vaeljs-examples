/** Typed SQLite table row definitions for `vael:db`'s fluent query builder. */

export interface UserRow {
  id: string;
  username: string;
  password_hash: string;
  encrypted_email: string | null;
  token_version: number;
  created_at: string;
  updated_at: string;
}

export interface TodoRow {
  id: string;
  user_id: string;
  title: string;
  encrypted_note: string | null;
  done: number;
  created_at: string;
  updated_at: string;
}

export interface AppDb {
  users: UserRow;
  todos: TodoRow;
}
