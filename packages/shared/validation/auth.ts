import {
  isAscii,
  isControl,
  isDigit,
  isLetter,
  isLower,
  isPunc,
  isSpace,
  isSymbol,
  isUpper,
  toLower,
} from "vael:chars";
import { charSlice, readonlyCharSlice } from "vael:slices";
import { equalFold, trim } from "vael:strings";
import {
  assertRawString,
  assertSafeText,
  isAsciiAlphaNum,
  isAsciiLetter,
  ValidationError,
} from "./scanner.ts";

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 32;
export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_BYTES = 72; // bcrypt hard limit; never silently truncate

const RESERVED_USERNAMES: readonly string[] = [
  "admin",
  "administrator",
  "root",
  "system",
  "support",
  "null",
  "undefined",
  "me",
];

const DOT = 0x2e; // '.'
const HYPHEN = 0x2d; // '-'
const UNDERSCORE = 0x5f; // '_'
const AT = 0x40; // '@'

function isEmailLocalExtra(cp: number): boolean {
  // RFC 5322 dot-atom safe subset (no quotes/backslashes/spaces)
  return (
    cp === DOT ||
    cp === HYPHEN ||
    cp === UNDERSCORE ||
    cp === 0x2b // '+'
  );
}

/**
 * Custom parser for usernames using `vael:strings`, `vael:slices`, and `vael:chars`
 * (zero regexes):
 * - Trims surrounding whitespace via `vael:strings` `trim`
 * - Rejects control/bidi/non-ASCII chars
 * - Normalizes ASCII letters to lowercase in-place on a `CharSlice`
 * - Enforces 3..32 chars, alphanumeric start/end, allowed `._-`, no consecutive `..`
 * - Blocks reserved names case-insensitively with `vael:strings` `equalFold`
 */
export function validateUsername(raw: unknown): string {
  const input = trim(assertRawString("username", raw, USERNAME_MAX_LENGTH * 2));
  assertSafeText("username", input);

  const cs = charSlice(input);
  if (cs.length < USERNAME_MIN_LENGTH || cs.length > USERNAME_MAX_LENGTH) {
    throw new ValidationError(
      "username",
      `Username must be between ${USERNAME_MIN_LENGTH} and ${USERNAME_MAX_LENGTH} characters`,
    );
  }

  let prevDot = false;
  for (let i = 0; i < cs.length; i++) {
    const rawCp = cs.at(i);
    if (!isAscii(rawCp)) {
      throw new ValidationError(
        "username",
        "Username must contain only ASCII letters, digits, '.', '_', or '-'",
      );
    }
    const cp = toLower(rawCp);
    cs.set(i, cp);

    const isAlphaNum = isAsciiAlphaNum(cp);
    const isSep = cp === DOT || cp === HYPHEN || cp === UNDERSCORE;
    if (!isAlphaNum && !isSep) {
      throw new ValidationError(
        "username",
        "Username may contain only letters, numbers, '.', '_', and '-'",
      );
    }
    if ((i === 0 || i === cs.length - 1) && !isAlphaNum) {
      throw new ValidationError(
        "username",
        "Username must start and end with a letter or number",
      );
    }
    if (cp === DOT && prevDot) {
      throw new ValidationError("username", "Username must not contain consecutive dots");
    }
    prevDot = cp === DOT;
  }

  const normalized = cs.toString();
  for (const reserved of RESERVED_USERNAMES) {
    if (equalFold(normalized, reserved)) {
      throw new ValidationError("username", `Username "${normalized}" is reserved`);
    }
  }
  return normalized;
}

/**
 * Custom zero-regex email parser using `CharSlice` sub-slicing (`local` and `domain`).
 * Avoids catastrophic backtracking (ReDoS) completely while strictly validating
 * local-part, domain labels, and TLD.
 */
export function validateOptionalEmail(raw: unknown): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  const trimmed = trim(assertRawString("email", raw, EMAIL_MAX_LENGTH * 2));
  if (trimmed.length === 0) {
    return null;
  }
  assertSafeText("email", trimmed);

  const cs = charSlice(trimmed);
  if (cs.length > EMAIL_MAX_LENGTH) {
    throw new ValidationError(
      "email",
      `Email must be at most ${EMAIL_MAX_LENGTH} characters`,
    );
  }

  // Locate single '@'
  let atIndex = -1;
  for (let i = 0; i < cs.length; i++) {
    const cp = cs.at(i);
    if (!isAscii(cp) || isSpace(cp)) {
      throw new ValidationError("email", "Email must contain only non-whitespace ASCII characters");
    }
    if (cp === AT) {
      if (atIndex !== -1) {
        throw new ValidationError("email", "Email must contain exactly one '@'");
      }
      atIndex = i;
    }
  }
  if (atIndex <= 0 || atIndex >= cs.length - 1) {
    throw new ValidationError("email", "Email must have a local part and domain separated by '@'");
  }

  // Slice views into the same backing CharSlice (zero-copy sub-slices)
  const local = cs.slice(0, atIndex);
  const domain = cs.slice(atIndex + 1, cs.length);

  if (local.length > 64) {
    throw new ValidationError("email", "Email local part must be at most 64 characters");
  }
  let prevDot = false;
  for (let i = 0; i < local.length; i++) {
    const cp = local.at(i);
    if (!isAsciiAlphaNum(cp) && !isEmailLocalExtra(cp)) {
      throw new ValidationError("email", "Email local part contains an invalid character");
    }
    if ((i === 0 || i === local.length - 1) && cp === DOT) {
      throw new ValidationError("email", "Email local part cannot start or end with '.'");
    }
    if (cp === DOT && prevDot) {
      throw new ValidationError("email", "Email local part cannot contain consecutive dots");
    }
    prevDot = cp === DOT;
  }

  // Normalize domain to lowercase in place and validate DNS labels
  domain.toLower();
  let labelStart = 0;
  let labelCount = 0;
  let lastLabelLen = 0;
  let lastLabelAllLetters = true;

  for (let i = 0; i <= domain.length; i++) {
    const isEnd = i === domain.length;
    const cp = isEnd ? DOT : domain.at(i);
    if (cp === DOT) {
      const labelLen = i - labelStart;
      if (labelLen === 0 || labelLen > 63) {
        throw new ValidationError("email", "Email domain contains an empty or oversized label");
      }
      if (domain.at(labelStart) === HYPHEN || domain.at(i - 1) === HYPHEN) {
        throw new ValidationError("email", "Email domain labels cannot start or end with '-'");
      }
      labelCount++;
      lastLabelLen = labelLen;
      if (isEnd) {
        lastLabelAllLetters = true;
        for (let j = labelStart; j < i; j++) {
          if (!isAsciiLetter(domain.at(j))) {
            lastLabelAllLetters = false;
            break;
          }
        }
      }
      labelStart = i + 1;
    } else if (!isAsciiAlphaNum(cp) && cp !== HYPHEN) {
      throw new ValidationError("email", "Email domain contains an invalid character");
    }
  }

  if (labelCount < 2 || lastLabelLen < 2 || !lastLabelAllLetters) {
    throw new ValidationError("email", "Email must include a valid domain and TLD (e.g. alice@example.com)");
  }

  return cs.toString();
}

/**
 * Custom password validator using `readonlyCharSlice` + `vael:chars`:
 * - Rejects NUL and control characters
 * - Enforces 8+ chars and <= 72 UTF-8 bytes (exact bcrypt limit, no silent truncation)
 * - Rejects whitespace-only or single-character repeated passwords
 */
export function validatePassword(raw: unknown): string {
  const password = assertRawString("password", raw, PASSWORD_MAX_BYTES * 2);
  const byteLen = new TextEncoder().encode(password).byteLength;
  if (byteLen > PASSWORD_MAX_BYTES) {
    throw new ValidationError(
      "password",
      `Password must be at most ${PASSWORD_MAX_BYTES} UTF-8 bytes`,
    );
  }

  const view = readonlyCharSlice(password);
  if (view.length < PASSWORD_MIN_LENGTH) {
    throw new ValidationError(
      "password",
      `Password must be at least ${PASSWORD_MIN_LENGTH} characters`,
    );
  }

  let hasNonSpace = false;
  let allSame = true;
  const firstCp = view.at(0);
  let classes = 0;

  for (let i = 0; i < view.length; i++) {
    const cp = view.at(i);
    if (cp === 0x00 || isControl(cp)) {
      throw new ValidationError("password", "Password must not contain control characters");
    }
    if (!isSpace(cp)) {
      hasNonSpace = true;
    }
    if (cp !== firstCp) {
      allSame = false;
    }
    if (isLower(cp)) classes |= 1;
    else if (isUpper(cp)) classes |= 2;
    else if (isDigit(cp)) classes |= 4;
    else if (isPunc(cp) || isSymbol(cp) || isLetter(cp)) classes |= 8;
  }

  if (!hasNonSpace) {
    throw new ValidationError("password", "Password cannot be only whitespace");
  }
  if (allSame || classes === 0) {
    throw new ValidationError("password", "Password cannot repeat a single character");
  }
  return password;
}
