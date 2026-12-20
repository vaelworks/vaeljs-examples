export {
  EMAIL_MAX_LENGTH,
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_LENGTH,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  validateOptionalEmail,
  validatePassword,
  validateUsername,
} from "./auth.ts";
export {
  assertRawString,
  assertSafeText,
  collapseWhitespace,
  isAsciiAlphaNum,
  isAsciiDigit,
  isAsciiLetter,
  isBidiControl,
  isHexDigit,
  ValidationError,
} from "./scanner.ts";
export {
  parseTodoFilter,
  parseUuid,
  parseUuidPrefix,
  TODO_NOTE_MAX_LENGTH,
  TODO_TITLE_MAX_LENGTH,
  validateTodoNote,
  validateTodoTitle,
} from "./todo.ts";

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
