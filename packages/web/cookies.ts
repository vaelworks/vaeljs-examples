import { createHmac } from "vael:crypto";
import { type HttpRequest, type HttpResponse, setCookie } from "vael:http";

export const AUTH_COOKIE_NAME = "vael_jwt";
export const FLASH_COOKIE_NAME = "vael_flash";
const AUTH_COOKIE_MAX_AGE = 60 * 60 * 24; // 24 hours

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function signFlash(message: string, secret: Uint8Array | string): string {
  const encoded = encodeURIComponent(message);
  const mac = createHmac("sha256", secret).update(encoded).digest("hex");
  return `${encoded}.${mac}`;
}

export function readFlashCookie(
  req: HttpRequest,
  secret: Uint8Array | string,
): { flash: string; hadCookie: boolean } {
  const rawValue = req.cookies[FLASH_COOKIE_NAME];
  if (rawValue === undefined) {
    return { flash: "", hadCookie: false };
  }
  const dot = rawValue.lastIndexOf(".");
  if (dot <= 0) {
    return { flash: "", hadCookie: true };
  }
  const encoded = rawValue.slice(0, dot);
  const mac = rawValue.slice(dot + 1);
  const expected = createHmac("sha256", secret).update(encoded).digest("hex");
  if (!constantTimeEqual(mac, expected)) {
    return { flash: "", hadCookie: true };
  }
  try {
    return { flash: decodeURIComponent(encoded), hadCookie: true };
  } catch {
    return { flash: "", hadCookie: true };
  }
}

export function withFlashCookie(
  res: HttpResponse,
  message: string,
  secret: Uint8Array | string,
  secure: boolean,
): HttpResponse {
  return setCookie(res, {
    name: FLASH_COOKIE_NAME,
    value: signFlash(message, secret),
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    secure,
  });
}

export function clearFlashCookie(res: HttpResponse, secure: boolean): HttpResponse {
  return setCookie(res, {
    name: FLASH_COOKIE_NAME,
    value: "",
    path: "/",
    maxAge: 0,
    httpOnly: true,
    sameSite: "Lax",
    secure,
  });
}

export function withAuthCookie(
  res: HttpResponse,
  token: string,
  secure: boolean,
): HttpResponse {
  return setCookie(res, {
    name: AUTH_COOKIE_NAME,
    value: token,
    path: "/",
    maxAge: AUTH_COOKIE_MAX_AGE,
    httpOnly: true,
    sameSite: "Lax",
    secure,
  });
}

export function clearAuthCookie(res: HttpResponse, secure: boolean): HttpResponse {
  return setCookie(res, {
    name: AUTH_COOKIE_NAME,
    value: "",
    path: "/",
    maxAge: 0,
    httpOnly: true,
    sameSite: "Lax",
    secure,
  });
}

/** Extract a JWT from `Authorization: Bearer <token>` or the `vael_jwt` cookie. */
export function extractRequestToken(req: HttpRequest): string | undefined {
  const authHeader = req.header("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length > 0) {
      return bearer;
    }
  }
  return req.cookies[AUTH_COOKIE_NAME];
}
