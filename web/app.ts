import { randomBytes } from "vael:crypto";
import {
  createRouter,
  type LogEntry,
  logger,
  recover,
  requestId,
  securityHeaders,
  type ServeMux,
} from "vael:http";
import type { AppContext } from "./context.ts";
import type { WebStore } from "./db/index.ts";
import { registerApiRoutes } from "./routes/api.ts";
import { registerAuthRoutes } from "./routes/auth.ts";
import { registerTodoRoutes } from "./routes/todos.ts";
import { loadViews } from "./views/index.ts";

export interface AppOptions {
  store: WebStore;
  staticDir: string;
  jwtSecret: Uint8Array | string;
  cookieSecret?: Uint8Array | string;
  logSink?: (entry: LogEntry) => void;
  onError?: (error: unknown) => void;
  /** Set `true` behind HTTPS in production. Defaults to `false` for local dev. */
  secureCookies?: boolean;
}

export interface WebApp {
  router: ServeMux;
}

/** Assemble the Go-style `ServeMux` with middleware, static assets, and route modules. */
export function createApp({
  store,
  staticDir,
  jwtSecret,
  cookieSecret = randomBytes(32),
  logSink,
  onError,
  secureCookies = false,
}: AppOptions): WebApp {
  const router = createRouter();
  const ctx: AppContext = {
    store,
    views: loadViews(),
    jwtSecret,
    cookieSecret,
    secureCookies,
  };

  router.use(
    recover({ onError }),
    requestId(),
    securityHeaders(),
    logger({ sink: logSink }),
  );

  router.static("/assets", staticDir);

  registerAuthRoutes(router, ctx);
  registerTodoRoutes(router, ctx);
  registerApiRoutes(router, ctx);

  return { router };
}
