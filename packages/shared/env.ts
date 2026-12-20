import { parse as parseDotenv } from "vael:dotenv";
import { isFileSync, readTextFileSync } from "vael:fs";
import { get as getEnv, set as setEnv } from "vael:os/env";
import { join } from "vael:path";
import { deriveEncryptionKey } from "./crypto.ts";

export interface AppConfig {
  host: string;
  port: number;
  dbPath: string;
  sessionPath: string;
  apiUrl?: string;
  appSecret: string;
  jwtSecret: string;
  encryptionKey: Uint8Array;
}

const DEFAULT_DEV_SECRET = "dev-only-change-me-in-production-32bytes!";

/**
 * Load key/value pairs from a local `.env` file into the VaelJS env store
 * without overwriting variables already set in the environment.
 */
export function loadLocalDotenv(envFilePath: string): void {
  if (!isFileSync(envFilePath)) {
    return;
  }
  const parsed = parseDotenv(readTextFileSync(envFilePath));
  for (const [key, value] of Object.entries(parsed)) {
    if (getEnv(key) === undefined) {
      setEnv(key, value);
    }
  }
}

export function parsePort(raw: string | undefined, fallback: number): number {
  if (!raw || raw.trim() === "") {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new RangeError(`Invalid PORT "${raw}": expected integer 0..=65535`);
  }
  return parsed;
}

/** Read shared configuration for both the web app and CLI. */
export function loadAppConfig(
  projectRoot: string,
  overrides: { dbPath?: string; sessionPath?: string; apiUrl?: string } = {},
): AppConfig {
  loadLocalDotenv(join(projectRoot, ".env"));

  const appSecret = getEnv("APP_SECRET")?.trim() || DEFAULT_DEV_SECRET;
  const jwtSecret = getEnv("JWT_SECRET")?.trim() || appSecret;
  const encryptionKey = deriveEncryptionKey(
    getEnv("DB_ENCRYPTION_KEY")?.trim() || appSecret,
  );

  return {
    host: getEnv("HOST")?.trim() || "127.0.0.1",
    port: parsePort(getEnv("PORT"), 8080),
    dbPath: overrides.dbPath || getEnv("DB_PATH")?.trim() || join(projectRoot, "todo.db"),
    sessionPath:
      overrides.sessionPath ||
      getEnv("TODO_SESSION_FILE")?.trim() ||
      join(projectRoot, ".vael-todo-session.json"),
    apiUrl: overrides.apiUrl || getEnv("TODO_API_URL")?.trim() || undefined,
    appSecret,
    jwtSecret,
    encryptionKey,
  };
}
