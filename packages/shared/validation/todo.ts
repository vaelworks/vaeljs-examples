import { charSlice, readonlyCharSlice } from "vael:slices";
import { equalFold, trim } from "vael:strings";
import type { TodoFilter } from "../schema.ts";
import {
  assertRawString,
  assertSafeText,
  collapseWhitespace,
  isHexDigit,
  ValidationError,
} from "./scanner.ts";

export const TODO_TITLE_MAX_LENGTH = 200;
export const TODO_NOTE_MAX_LENGTH = 2000;

const HYPHEN = 0x2d;
const UUID_HYPHEN_POSITIONS = new Set([8, 13, 18, 23]);

/**
 * Parse and sanitize a single-line todo title:
 * - Rejects control chars (prevents CRLF/log injection) and bidi spoofing chars
 * - Trims & collapses internal whitespace runs via `vael:strings` + `vael:slices`
 * - Enforces 1..200 Unicode scalar values
 */
export function validateTodoTitle(raw: unknown): string {
  const input = trim(assertRawString("title", raw, TODO_TITLE_MAX_LENGTH * 4));
  assertSafeText("title", input, { allowNewlines: false });

  const normalized = collapseWhitespace(input);
  const len = readonlyCharSlice(normalized).length;
  if (len === 0) {
    throw new ValidationError("title", "Todo title must not be empty");
  }
  if (len > TODO_TITLE_MAX_LENGTH) {
    throw new ValidationError(
      "title",
      `Todo title must be at most ${TODO_TITLE_MAX_LENGTH} characters`,
    );
  }
  return normalized;
}

/**
 * Parse an optional multi-line todo note (stored encrypted in SQLite):
 * - Normalizes `\r\n` to `\n`
 * - Rejects NUL, bidi overrides, and non-newline/tab control characters
 * - Enforces max 2000 Unicode scalar values
 */
export function validateTodoNote(raw: unknown): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  const rawStr = assertRawString("note", raw, TODO_NOTE_MAX_LENGTH * 4);
  const normalized = trim(rawStr.replaceAll("\r\n", "\n"));
  if (normalized.length === 0) {
    return null;
  }
  const len = assertSafeText("note", normalized, { allowNewlines: true });
  if (len > TODO_NOTE_MAX_LENGTH) {
    throw new ValidationError(
      "note",
      `Todo note must be at most ${TODO_NOTE_MAX_LENGTH} characters`,
    );
  }
  return normalized;
}

/** Case-insensitive status filter parser using `vael:strings` `trim` + `equalFold`. */
export function parseTodoFilter(raw: string | null | undefined): TodoFilter {
  const value = trim(raw ?? "all");
  if (value.length === 0 || equalFold(value, "all")) {
    return "all";
  }
  if (equalFold(value, "open")) {
    return "open";
  }
  if (equalFold(value, "done")) {
    return "done";
  }
  throw new ValidationError(
    "status",
    "Invalid status filter; expected all, open, or done",
  );
}

/**
 * Strict canonical UUID parser (`8-4-4-4-12` hex) using `vael:slices` + `vael:chars`.
 * Normalizes hex digits to lowercase and rejects any non-UUID path parameters
 * before they ever touch SQLite.
 */
export function parseUuid(raw: unknown, field = "id"): string {
  const input = trim(assertRawString(field, raw, 64));
  const cs = charSlice(input);
  if (cs.length !== 36) {
    throw new ValidationError(field, `Invalid ${field}: expected canonical UUID`);
  }
  for (let i = 0; i < cs.length; i++) {
    const cp = cs.at(i);
    if (UUID_HYPHEN_POSITIONS.has(i)) {
      if (cp !== HYPHEN) {
        throw new ValidationError(field, `Invalid ${field}: expected canonical UUID`);
      }
    } else if (!isHexDigit(cp)) {
      throw new ValidationError(field, `Invalid ${field}: expected canonical UUID`);
    }
  }
  return cs.toLower().toString();
}

/**
 * Strict UUID prefix parser for CLI commands (`toggle <prefix>`, `delete <prefix>`).
 * Accepts 4..36 lowercase/uppercase hex digits and hyphens only.
 */
export function parseUuidPrefix(raw: unknown, field = "id"): string {
  const input = trim(assertRawString(field, raw, 64));
  const cs = charSlice(input);
  if (cs.length < 4 || cs.length > 36) {
    throw new ValidationError(
      field,
      `Invalid ${field} prefix: expected 4 to 36 hex/hyphen characters`,
    );
  }
  for (let i = 0; i < cs.length; i++) {
    const cp = cs.at(i);
    if (!isHexDigit(cp) && cp !== HYPHEN) {
      throw new ValidationError(
        field,
        `Invalid ${field} prefix: only hex digits and hyphens are allowed`,
      );
    }
  }
  return cs.toLower().toString();
}
