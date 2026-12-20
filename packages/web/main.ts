import { serve, type Server } from "vael:http";
import { dirname, join } from "vael:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { loadAppConfig } from "@vaelworks/shared/env";
import { createApp } from "./app.ts";
import { openAppDb, WebStore } from "./db/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = dirname(dirname(here));
const config = loadAppConfig(projectRoot);

const db = await openAppDb(config.dbPath);
const store = new WebStore({ db, encryptionKey: config.encryptionKey });

let server: Server | undefined;
const stop = new AbortController();
const onStop = () => stop.abort();
process.on("SIGINT", onStop);
process.on("SIGTERM", onStop);

try {
  const app = createApp({
    store,
    staticDir: join(here, "public"),
    jwtSecret: config.jwtSecret,
    cookieSecret: config.appSecret,
  });
  server = serve({ host: config.host, port: config.port, signal: stop.signal }, app.router);
  console.log(`VaelJS Todo web app listening on ${server.url}`);
  console.log(`SQLite database: ${config.dbPath}`);
  await server.finished;
} finally {
  process.off("SIGINT", onStop);
  process.off("SIGTERM", onStop);
  if (server) {
    await server.close();
  }
  await db.close();
}
