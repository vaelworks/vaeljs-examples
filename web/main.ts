import { parse as parseDotenv } from "vael:dotenv";
import { isFileSync, readTextFileSync } from "vael:fs";
import { serve, type Server } from "vael:http";
import { get as getEnv, set as setEnv } from "vael:os/env";
import { dirname, join } from "vael:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { deriveEncryptionKey } from "../shared/crypto.ts";
import { createApp } from "./app.ts";
import { openAppDb, WebStore } from "./db.ts";

function loadLocalDotenv(path: string): void {
  if (!isFileSync(path)) {
    return;
  }
  const parsed = parseDotenv(readTextFileSync(path));
  for (const [key, value] of Object.entries(parsed)) {
    if (getEnv(key) === undefined) {
      setEnv(key, value);
    }
  }
}

function parsePort(raw: string | undefined, fallback: number): number {
  if (!raw || raw.trim() === "") {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new RangeError(`Invalid PORT "${raw}": expected integer 0..=65535`);
  }
  return parsed;
}

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = dirname(here);
loadLocalDotenv(join(projectRoot, ".env"));

const host = getEnv("HOST")?.trim() || "127.0.0.1";
const port = parsePort(getEnv("PORT"), 8080);
const dbPath = getEnv("DB_PATH")?.trim() || join(projectRoot, "todo.db");
const appSecret =
  getEnv("APP_SECRET")?.trim() || "dev-only-change-me-in-production-32bytes!";
const jwtSecret = getEnv("JWT_SECRET")?.trim() || appSecret;
const encryptionKey = deriveEncryptionKey(
  getEnv("DB_ENCRYPTION_KEY")?.trim() || appSecret,
);

const staticDir = join(here, "public");
const db = await openAppDb(dbPath);
const store = new WebStore({ db, encryptionKey });

let server: Server | undefined;
const stop = new AbortController();
const onStop = () => stop.abort();
process.on("SIGINT", onStop);
process.on("SIGTERM", onStop);

try {
  const app = createApp({
    store,
    staticDir,
    jwtSecret,
    cookieSecret: appSecret,
  });
  server = serve({ host, port, signal: stop.signal }, app.router);
  console.log(`VaelJS Todo web app listening on ${server.url}`);
  console.log(`SQLite database: ${dbPath}`);
  await server.finished;
} finally {
  process.off("SIGINT", onStop);
  process.off("SIGTERM", onStop);
  if (server) {
    await server.close();
  }
  await db.close();
}
