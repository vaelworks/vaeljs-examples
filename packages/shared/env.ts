import {
  buildConfigSync,
  type ConfigSnapshot,
  dotenvFile,
  env,
  jsoncFile,
  map,
  type SecretValue,
} from "vael:config";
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
  /** Immutable `vael:config` snapshot (with secret redaction & `explain()` provenance). */
  snapshot: ConfigSnapshot;
}

const DEFAULT_DEV_SECRET = "dev-only-change-me-in-production-32bytes!";

const ALLOWED_ENV_VARS: readonly string[] = [
  "HOST",
  "PORT",
  "DB_PATH",
  "TODO_SESSION_FILE",
  "TODO_API_URL",
  "APP_SECRET",
  "JWT_SECRET",
  "DB_ENCRYPTION_KEY",
];

const SECRET_PATHS: readonly string[] = [
  "APP_SECRET",
  "JWT_SECRET",
  "DB_ENCRYPTION_KEY",
];

export function parsePort(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null) {
    return fallback;
  }
  if (typeof raw === "number") {
    if (!Number.isInteger(raw) || raw < 0 || raw > 65535) {
      throw new RangeError(`Invalid PORT "${raw}": expected integer 0..=65535`);
    }
    return raw;
  }
  const str = String(raw).trim();
  if (str === "") {
    return fallback;
  }
  const parsed = Number(str);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new RangeError(`Invalid PORT "${str}": expected integer 0..=65535`);
  }
  return parsed;
}

function readOptionalString(cfg: ConfigSnapshot, key: string): string | undefined {
  const val = cfg.tryGet(key, "").trim();
  return val.length > 0 ? val : undefined;
}

function exposeSecret(secret: SecretValue | undefined, fallback: string): string {
  const value = secret?.expose().trim();
  return value && value.length > 0 ? value : fallback;
}

/**
 * Build a layered, immutable `vael:config` snapshot shared by both `web` and `cli`
 * (works identically on `vjs` and `vjs-lite`):
 *
 * Precedence (lowest -> highest):
 *   1. Built-in defaults (`map`)
 *   2. Optional `config.jsonc` (`jsoncFile`)
 *   3. Optional `.env` (`dotenvFile`)
 *   4. Allowlisted host environment variables (`env`)
 *   5. Explicit CLI flag overrides (`map`)
 *
 * Secret keys (`APP_SECRET`, `JWT_SECRET`, `DB_ENCRYPTION_KEY`) are redacted
 * automatically as `SecretValue` handles (`String(v) === "[REDACTED]"`).
 */
export function loadAppConfig(
  projectRoot: string,
  overrides: {
    dbPath?: string;
    sessionPath?: string;
    apiUrl?: string;
    vars?: Record<string, string>;
  } = {},
): AppConfig {
  const overrideMap: Record<string, unknown> = {};
  if (overrides.dbPath) overrideMap.DB_PATH = overrides.dbPath;
  if (overrides.sessionPath) overrideMap.TODO_SESSION_FILE = overrides.sessionPath;
  if (overrides.apiUrl) overrideMap.TODO_API_URL = overrides.apiUrl;

  const sources = [
    map("defaults", {
      HOST: "127.0.0.1",
      PORT: "8080",
      DB_PATH: join(projectRoot, "todo.db"),
      TODO_SESSION_FILE: join(projectRoot, ".vael-todo-session.json"),
      APP_SECRET: DEFAULT_DEV_SECRET,
    }),
    jsoncFile({
      name: "config.jsonc",
      path: join(projectRoot, "config.jsonc"),
      optional: true,
    }),
    dotenvFile({
      name: ".env",
      path: join(projectRoot, ".env"),
      optional: true,
      flat: true,
    }),
    env({
      name: "process-env",
      flat: true,
      case: "upper",
      allow: ALLOWED_ENV_VARS,
      vars: overrides.vars,
    }),
    ...(Object.keys(overrideMap).length > 0
      ? [map("cli-overrides", overrideMap)]
      : []),
  ];

  const snapshot = buildConfigSync({
    sources,
    secretPaths: SECRET_PATHS,
  });

  const appSecret = exposeSecret(
    snapshot.getSecret("APP_SECRET"),
    DEFAULT_DEV_SECRET,
  );
  const jwtSecret = exposeSecret(snapshot.getSecret("JWT_SECRET"), appSecret);
  const dbEncPassphrase = exposeSecret(
    snapshot.getSecret("DB_ENCRYPTION_KEY"),
    appSecret,
  );

  return {
    host: readOptionalString(snapshot, "HOST") ?? "127.0.0.1",
    port: parsePort(snapshot.tryGet("PORT", "8080"), 8080),
    dbPath: readOptionalString(snapshot, "DB_PATH") ?? join(projectRoot, "todo.db"),
    sessionPath:
      readOptionalString(snapshot, "TODO_SESSION_FILE") ??
      join(projectRoot, ".vael-todo-session.json"),
    apiUrl: readOptionalString(snapshot, "TODO_API_URL"),
    appSecret,
    jwtSecret,
    encryptionKey: deriveEncryptionKey(dbEncPassphrase),
    snapshot,
  };
}
