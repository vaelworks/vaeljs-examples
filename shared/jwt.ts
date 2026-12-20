import { SignJWT, jwtVerify, type JWTPayload } from "jose";

const encoder = new TextEncoder();

export const JWT_ISSUER = "vaeljs-examples";
export const JWT_AUDIENCE = "vaeljs-examples-todo";

export interface AuthTokenClaims {
  sub: string;
  username: string;
  /** Monotonic per-user counter incremented on sign-out / password change. */
  ver: number;
}

export interface VerifiedAuthToken extends AuthTokenClaims {
  iat?: number;
  exp?: number;
}

function toSecretBytes(secret: Uint8Array | string): Uint8Array {
  if (secret instanceof Uint8Array) {
    if (secret.byteLength < 16) {
      throw new Error("JWT secret must be at least 16 bytes");
    }
    return secret;
  }
  const bytes = encoder.encode(secret);
  if (bytes.byteLength < 16) {
    throw new Error("JWT secret must be at least 16 bytes");
  }
  return bytes;
}

/**
 * Sign an HS256 JWT using `npm:jose` (works on both `vjs` and `vjs-lite`).
 */
export async function signAuthToken(
  claims: AuthTokenClaims,
  secret: Uint8Array | string,
  expiresIn = "24h",
): Promise<string> {
  return new SignJWT({
    username: claims.username,
    ver: claims.ver,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.sub)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(toSecretBytes(secret));
}

/**
 * Verify an HS256 JWT and extract validated auth claims.
 * Returns `null` if the token is missing, malformed, expired, or has an invalid signature.
 */
export async function verifyAuthToken(
  token: string | undefined,
  secret: Uint8Array | string,
): Promise<VerifiedAuthToken | null> {
  if (!token || token.trim() === "") {
    return null;
  }
  try {
    const { payload } = await jwtVerify(token, toSecretBytes(secret), {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithms: ["HS256"],
    });
    return parseClaims(payload);
  } catch {
    return null;
  }
}

function parseClaims(payload: JWTPayload): VerifiedAuthToken | null {
  if (
    typeof payload.sub !== "string" ||
    payload.sub.length === 0 ||
    typeof payload.username !== "string" ||
    payload.username.length === 0 ||
    typeof payload.ver !== "number" ||
    !Number.isInteger(payload.ver)
  ) {
    return null;
  }
  return {
    sub: payload.sub,
    username: payload.username,
    ver: payload.ver,
    iat: payload.iat,
    exp: payload.exp,
  };
}
