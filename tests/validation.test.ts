import assert from "vael:assert";
import test from "vael:test";
import {
  parseTodoFilter,
  parseUuid,
  parseUuidPrefix,
  validateOptionalEmail,
  validatePassword,
  validateTodoNote,
  validateTodoTitle,
  validateUsername,
  ValidationError,
} from "@vaelworks/shared/validation";

test("validateUsername: normalizes ASCII case and blocks reserved, bidi, and control chars", () => {
  assert.strictEquals(validateUsername("  Alice.Dev_1  "), "alice.dev_1");

  // Reserved names blocked case-insensitively via vael:strings equalFold
  assert.throws(() => validateUsername("Admin"), ValidationError);
  assert.throws(() => validateUsername("ROOT"), ValidationError);

  // Leading/trailing separators and consecutive dots rejected
  assert.throws(() => validateUsername(".alice"), ValidationError);
  assert.throws(() => validateUsername("alice-"), ValidationError);
  assert.throws(() => validateUsername("al..ice"), ValidationError);

  // Control chars, NUL bytes, non-ASCII lookalikes, and bidi overrides rejected
  assert.throws(() => validateUsername("alice\x00bob"), ValidationError);
  assert.throws(() => validateUsername("alice\r\nbob"), ValidationError);
  assert.throws(() => validateUsername("аlice"), ValidationError); // Cyrillic 'а'
  assert.throws(() => validateUsername("alice\u202ebob"), ValidationError);
});

test("validateOptionalEmail: zero-regex CharSlice parser validates local, domain, and TLD", () => {
  assert.strictEquals(validateOptionalEmail(""), null);
  assert.strictEquals(validateOptionalEmail(null), null);
  assert.strictEquals(
    validateOptionalEmail("  Alice+Tag@Example.COM  "),
    "Alice+Tag@example.com",
  );

  // Malformed emails rejected
  assert.throws(() => validateOptionalEmail("not-an-email"), ValidationError);
  assert.throws(() => validateOptionalEmail("a@@b.com"), ValidationError);
  assert.throws(() => validateOptionalEmail(".alice@example.com"), ValidationError);
  assert.throws(() => validateOptionalEmail("al..ice@example.com"), ValidationError);
  assert.throws(() => validateOptionalEmail("alice@-example.com"), ValidationError);
  assert.throws(() => validateOptionalEmail("alice@localhost"), ValidationError);
  assert.throws(() => validateOptionalEmail("alice@example.123"), ValidationError);
  assert.throws(() => validateOptionalEmail("alice@example.com\r\nBcc:evil@x.com"), ValidationError);
});

test("validatePassword: enforces 8+ chars, bcrypt 72-byte ceiling, and rejects weak/control input", () => {
  assert.strictEquals(validatePassword("correct-horse-battery"), "correct-horse-battery");

  // Too short, whitespace-only, single repeated char
  assert.throws(() => validatePassword("short"), ValidationError);
  assert.throws(() => validatePassword("        "), ValidationError);
  assert.throws(() => validatePassword("aaaaaaaaaa"), ValidationError);

  // Control / NUL characters rejected
  assert.throws(() => validatePassword("validpass\x00extra"), ValidationError);
  assert.throws(() => validatePassword("valid\npass123"), ValidationError);

  // Multi-byte UTF-8 exceeding bcrypt's 72-byte limit rejected (no silent truncation)
  assert.throws(() => validatePassword("🔒".repeat(19)), ValidationError);
});

test("validateTodoTitle & validateTodoNote: sanitize whitespace and block injection/spoofing", () => {
  assert.strictEquals(
    validateTodoTitle("  Ship   vaeljs   workspaces  "),
    "Ship vaeljs workspaces",
  );

  // Control chars (tab, CRLF / log injection) and Trojan Source bidi override rejected in title
  assert.throws(() => validateTodoTitle("Ship\tvaeljs"), ValidationError);
  assert.throws(() => validateTodoTitle("Line1\r\nFakeLog: ok"), ValidationError);
  assert.throws(() => validateTodoTitle("Safe \u202e gnifoops"), ValidationError);

  // Multi-line notes normalize CRLF -> LF, but still reject NUL / bidi / ESC
  assert.strictEquals(validateTodoNote("line 1\r\nline 2"), "line 1\nline 2");
  assert.throws(() => validateTodoNote("secret\x1b[31mred"), ValidationError);
  assert.throws(() => validateTodoNote("secret\u2066override"), ValidationError);
});

test("parseTodoFilter, parseUuid, and parseUuidPrefix reject malformed parameters", () => {
  assert.strictEquals(parseTodoFilter("  DONE "), "done");
  assert.strictEquals(parseTodoFilter("Open"), "open");
  assert.strictEquals(parseTodoFilter(""), "all");
  assert.throws(() => parseTodoFilter("archived"), ValidationError);

  assert.strictEquals(
    parseUuid("01961A2B-3C4D-7E5F-8A9B-0C1D2E3F4A5B"),
    "01961a2b-3c4d-7e5f-8a9b-0c1d2e3f4a5b",
  );
  assert.throws(() => parseUuid("not-a-uuid"), ValidationError);
  assert.throws(() => parseUuid("01961a2b-3c4d-7e5f-8a9b-0c1d2e3f4a5b' OR '1'='1"), ValidationError);

  assert.strictEquals(parseUuidPrefix("0196A2B3"), "0196a2b3");
  assert.throws(() => parseUuidPrefix("abc"), ValidationError); // too short
  assert.throws(() => parseUuidPrefix("0196;DROP"), ValidationError);
});
