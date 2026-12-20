import type { TodoFilter } from "./schema.ts";

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 32;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72; // bcrypt max byte length
export const TODO_TITLE_MAX_LENGTH = 200;
export const TODO_NOTE_MAX_LENGTH = 2000;

export function validateUsername(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new Error("Username must be a string");
  }
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length < USERNAME_MIN_LENGTH || trimmed.length > USERNAME_MAX_LENGTH) {
    throw new Error(
      `Username must be between ${USERNAME_MIN_LENGTH} and ${USERNAME_MAX_LENGTH} characters`,
    );
  }
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(trimmed)) {
    throw new Error(
      "Username may contain lowercase letters, numbers, '.', '_', and '-' and must start with a letter or number",
    );
  }
  return trimmed;
}

export function validatePassword(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new Error("Password must be a string");
  }
  const byteLen = new TextEncoder().encode(raw).byteLength;
  if (raw.length < PASSWORD_MIN_LENGTH) {
    throw new Error(`Password must be at least ${PASSWORD_MIN_LENGTH} characters`);
  }
  if (byteLen > PASSWORD_MAX_LENGTH) {
    throw new Error(`Password must be at most ${PASSWORD_MAX_LENGTH} bytes`);
  }
  return raw;
}

export function validateTodoTitle(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new Error("Todo title must be a string");
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error("Todo title must not be empty");
  }
  if (Array.from(trimmed).length > TODO_TITLE_MAX_LENGTH) {
    throw new Error(`Todo title must be at most ${TODO_TITLE_MAX_LENGTH} characters`);
  }
  return trimmed;
}

export function validateTodoNote(raw: unknown): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "string") {
    throw new Error("Todo note must be a string");
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (Array.from(trimmed).length > TODO_NOTE_MAX_LENGTH) {
    throw new Error(`Todo note must be at most ${TODO_NOTE_MAX_LENGTH} characters`);
  }
  return trimmed;
}

export function parseTodoFilter(raw: string | null | undefined): TodoFilter {
  const value = (raw ?? "all").trim().toLowerCase();
  if (value === "" || value === "all") {
    return "all";
  }
  if (value === "open" || value === "done") {
    return value;
  }
  throw new Error("Invalid status filter; expected all, open, or done");
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
