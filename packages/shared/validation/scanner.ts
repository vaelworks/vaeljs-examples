import {
  isAscii,
  isChar,
  isControl,
  isDigit,
  isLetter,
  isSpace,
} from "vael:chars";
import { readonlyCharSlice } from "vael:slices";

/** Typed error thrown by custom input parsers so HTTP/CLI layers can handle it cleanly. */
export class ValidationError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = "ValidationError";
    this.field = field;
  }
}

/**
 * Bidirectional override & isolate code points (Trojan Source / UI spoofing).
 * Rejecting these in untrusted text prevents visual spoofing attacks.
 */
export function isBidiControl(cp: number): boolean {
  return (
    cp === 0x061c || // ARABIC LETTER MARK
    cp === 0x200e || // LEFT-TO-RIGHT MARK
    cp === 0x200f || // RIGHT-TO-LEFT MARK
    (cp >= 0x202a && cp <= 0x202e) || // LRE, RLE, PDF, LRO, RLO
    (cp >= 0x2066 && cp <= 0x2069) // LRI, RLI, FSI, PDI
  );
}

/** True for ASCII `a-z`, `A-Z`. */
export function isAsciiLetter(cp: number): boolean {
  return isAscii(cp) && isLetter(cp);
}

/** True for ASCII `0-9`. */
export function isAsciiDigit(cp: number): boolean {
  return isAscii(cp) && isDigit(cp);
}

/** True for ASCII `a-z`, `A-Z`, `0-9`. */
export function isAsciiAlphaNum(cp: number): boolean {
  return isAsciiLetter(cp) || isAsciiDigit(cp);
}

/** True for ASCII hex digits `0-9`, `a-f`, `A-F`. */
export function isHexDigit(cp: number): boolean {
  return (
    isAsciiDigit(cp) ||
    (cp >= 0x61 && cp <= 0x66) ||
    (cp >= 0x41 && cp <= 0x46)
  );
}

/**
 * Guard against oversized raw inputs *before* allocating code-point slices.
 * Prevents CPU/memory DoS when untrusted clients send megabyte-long strings.
 */
export function assertRawString(
  field: string,
  raw: unknown,
  maxRawCodeUnits: number,
): string {
  if (typeof raw !== "string") {
    throw new ValidationError(field, `${field} must be a string`);
  }
  if (raw.length > maxRawCodeUnits) {
    throw new ValidationError(
      field,
      `${field} exceeds maximum allowed length`,
    );
  }
  return raw;
}

/**
 * Scan every Unicode scalar value in `text` via `vael:slices` `readonlyCharSlice`,
 * rejecting lone surrogates, NUL bytes, control chars, and bidi spoofing chars.
 */
export function assertSafeText(
  field: string,
  text: string,
  options: { allowNewlines?: boolean } = {},
): number {
  const allowNewlines = options.allowNewlines ?? false;
  const view = readonlyCharSlice(text);

  for (let i = 0; i < view.length; i++) {
    const cp = view.at(i);
    if (!isChar(cp)) {
      throw new ValidationError(field, `${field} contains an invalid Unicode surrogate`);
    }
    if (cp === 0x00) {
      throw new ValidationError(field, `${field} must not contain NUL bytes`);
    }
    if (isBidiControl(cp)) {
      throw new ValidationError(
        field,
        `${field} must not contain bidirectional control characters`,
      );
    }
    if (isControl(cp)) {
      if (allowNewlines && (cp === 0x0a || cp === 0x09)) {
        continue;
      }
      throw new ValidationError(
        field,
        `${field} must not contain control characters`,
      );
    }
  }
  return view.length;
}

/**
 * Collapse runs of horizontal/Unicode whitespace into a single ASCII space
 * using `vael:slices` + `vael:chars` (no regex).
 */
export function collapseWhitespace(text: string): string {
  const view = readonlyCharSlice(text);
  const out: number[] = [];
  let inSpace = false;

  for (let i = 0; i < view.length; i++) {
    const cp = view.at(i);
    if (isSpace(cp)) {
      if (!inSpace && out.length > 0) {
        out.push(0x20);
      }
      inSpace = true;
    } else {
      out.push(cp);
      inSpace = false;
    }
  }
  if (out.length > 0 && out[out.length - 1] === 0x20) {
    out.pop();
  }
  return String.fromCodePoint(...out);
}
