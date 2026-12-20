import {
  bcryptHash,
  bcryptHashAsync,
  bcryptVerify,
  bcryptVerifyAsync,
  blake3DeriveKey,
  decrypt,
  encrypt,
  generateEnvelopeKey,
} from "vael:crypto";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Default bcrypt cost factor. Keep moderate for local examples;
 * production deployments typically use 10-12.
 */
export const DEFAULT_BCRYPT_COST = 10;

/** Prefix stored in SQLite so encrypted values are self-identifying. */
export const ENCRYPTED_PREFIX = "neo1:b64:";

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Derive a deterministic 32-byte AES-256-GCM envelope key from an app secret
 * or environment passphrase using `vael:crypto`'s BLAKE3 key derivation.
 *
 * Accepts either a raw 32-byte `Uint8Array` or a UTF-8 passphrase string.
 */
export function deriveEncryptionKey(secret: Uint8Array | string): Uint8Array {
  if (secret instanceof Uint8Array) {
    if (secret.byteLength === 32) {
      return secret;
    }
    return blake3DeriveKey("vaeljs-examples/db-encryption/v1", secret);
  }
  if (secret.trim().length === 0) {
    throw new Error("Encryption secret must not be empty");
  }
  return blake3DeriveKey("vaeljs-examples/db-encryption/v1", secret);
}

/** Generate a fresh random 32-byte envelope key. */
export function createRandomKey(): Uint8Array {
  return generateEnvelopeKey();
}

/**
 * Encrypt a UTF-8 field for storage in SQLite using `vael:crypto`'s NEO1
 * AES-256-GCM envelope encryption.
 *
 * Optional `aad` (e.g. `user:<userId>:todo:<todoId>`) cryptographically binds
 * the ciphertext to its owning row so it cannot be transplanted across users
 * or records without failing authentication.
 */
export function encryptField(
  key: Uint8Array,
  plaintext: string,
  aad?: string,
): string {
  const plainBytes = encoder.encode(plaintext);
  const aadBytes = aad !== undefined ? encoder.encode(aad) : undefined;
  const sealed = encrypt(key, plainBytes, aadBytes);
  return `${ENCRYPTED_PREFIX}${bytesToBase64(sealed)}`;
}

/**
 * Decrypt a NEO1 AES-256-GCM ciphertext string previously created by
 * `encryptField`.
 */
export function decryptField(
  key: Uint8Array,
  stored: string,
  aad?: string,
): string {
  if (!stored.startsWith(ENCRYPTED_PREFIX)) {
    throw new Error("Invalid encrypted field format: missing neo1:b64: prefix");
  }
  const envelope = base64ToBytes(stored.slice(ENCRYPTED_PREFIX.length));
  const aadBytes = aad !== undefined ? encoder.encode(aad) : undefined;
  const plainBytes = decrypt(key, envelope, aadBytes);
  return decoder.decode(plainBytes);
}

/** Hash a password asynchronously on the VaelJS worker pool (for HTTP handlers). */
export async function hashPasswordAsync(
  password: string,
  cost = DEFAULT_BCRYPT_COST,
): Promise<string> {
  return bcryptHashAsync(password, cost);
}

/** Verify a password asynchronously on the VaelJS worker pool (for HTTP handlers). */
export async function verifyPasswordAsync(
  password: string,
  hash: string,
): Promise<boolean> {
  return bcryptVerifyAsync(password, hash);
}

/** Synchronous password hash (handy for CLI commands & tests). */
export function hashPasswordSync(
  password: string,
  cost = DEFAULT_BCRYPT_COST,
): string {
  return bcryptHash(password, cost);
}

/** Synchronous password verify (handy for CLI commands & tests). */
export function verifyPasswordSync(password: string, hash: string): boolean {
  return bcryptVerify(password, hash);
}
