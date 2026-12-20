import { createHmac, randomBytes } from "vael:crypto";
import {
  badRequest,
  conflict,
  createRouter,
  html,
  HttpError,
  type HttpRequest,
  type HttpResponse,
  json,
  type LogEntry,
  logger,
  noContent,
  notFound,
  recover,
  redirect,
  requestId,
  securityHeaders,
  type ServeMux,
  setCookie,
  unauthorized,
} from "vael:http";
import { signAuthToken, verifyAuthToken } from "../shared/jwt.ts";
import {
  type TodoFilter,
  type TodoPatch,
  type User,
  validatePassword,
  validateTodoNote,
  validateTodoTitle,
  validateUsername,
} from "../shared/schema.ts";
import type { WebStore } from "./db.ts";
import {
  createTemplates,
  renderPasswordPage,
  renderRegisterPage,
  renderSigninPage,
  renderTodosPage,
} from "./templates.ts";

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

const AUTH_COOKIE_NAME = "vael_jwt";
const FLASH_COOKIE_NAME = "vael_flash";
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

function readFlash(
  rawValue: string | undefined,
  secret: Uint8Array | string,
): string {
  if (!rawValue) {
    return "";
  }
  const dot = rawValue.lastIndexOf(".");
  if (dot <= 0) {
    return "";
  }
  const encoded = rawValue.slice(0, dot);
  const mac = rawValue.slice(dot + 1);
  const expected = createHmac("sha256", secret).update(encoded).digest("hex");
  if (!constantTimeEqual(mac, expected)) {
    return "";
  }
  try {
    return decodeURIComponent(encoded);
  } catch {
    return "";
  }
}

function withFlashCookie(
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

function clearFlashCookie(res: HttpResponse, secure: boolean): HttpResponse {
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

function withAuthCookie(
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

function clearAuthCookie(res: HttpResponse, secure: boolean): HttpResponse {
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

function extractRequestToken(req: HttpRequest): string | undefined {
  const authHeader = req.header("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length > 0) {
      return bearer;
    }
  }
  return req.cookies[AUTH_COOKIE_NAME];
}

function parseTodoFilter(raw: string | null): TodoFilter {
  const value = (raw ?? "all").trim().toLowerCase();
  if (value === "" || value === "all") {
    return "all";
  }
  if (value === "open" || value === "done") {
    return value;
  }
  throw badRequest(
    "invalid status filter; expected all, open, or done",
    "INVALID_STATUS",
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function createApp({
  store,
  staticDir,
  jwtSecret,
  cookieSecret = randomBytes(32),
  logSink,
  onError,
  secureCookies = false,
}: AppOptions): WebApp {
  const templates = createTemplates();
  const router = createRouter();

  router.use(
    recover({ onError }),
    requestId(),
    securityHeaders(),
    logger({ sink: logSink }),
  );

  router.static("/assets", staticDir);

  async function resolveUser(req: HttpRequest): Promise<User | null> {
    const token = extractRequestToken(req);
    const claims = await verifyAuthToken(token, jwtSecret);
    if (!claims) {
      return null;
    }
    const user = await store.findUserById(claims.sub);
    if (!user || user.tokenVersion !== claims.ver) {
      return null;
    }
    return user;
  }

  async function issueUserToken(user: User): Promise<string> {
    return signAuthToken(
      { sub: user.id, username: user.username, ver: user.tokenVersion },
      jwtSecret,
    );
  }

  // ---------------------------------------------------------------------------
  // Server-rendered HTML views (`vael:template` gotmpl)
  // ---------------------------------------------------------------------------

  router.get("/register", async (req) => {
    const existing = await resolveUser(req);
    if (existing) {
      return redirect("/", 303);
    }
    const rawFlash = req.cookies[FLASH_COOKIE_NAME];
    const flash = readFlash(rawFlash, cookieSecret);
    let res = html(
      renderRegisterPage(templates, {
        error: "",
        flash,
        username: "",
        email: "",
      }),
    );
    if (rawFlash !== undefined) {
      res = clearFlashCookie(res, secureCookies);
    }
    return res;
  });

  router.post("/register", async (req) => {
    const form = await req.form();
    const rawUsername = form.get("username") ?? "";
    const rawEmail = form.get("email") ?? "";
    const rawPassword = form.get("password") ?? "";

    try {
      const username = validateUsername(rawUsername);
      const password = validatePassword(rawPassword);
      const email = rawEmail.trim() === "" ? null : rawEmail.trim();
      const user = await store.registerUser(username, password, email);
      if (!user) {
        return html(
          renderRegisterPage(templates, {
            error: `Username "${username}" is already taken.`,
            flash: "",
            username: rawUsername,
            email: rawEmail,
          }),
          { status: 409 },
        );
      }
      const token = await issueUserToken(user);
      let res = redirect("/", 303);
      res = withAuthCookie(res, token, secureCookies);
      res = withFlashCookie(
        res,
        `Welcome, ${user.username}! Your account is ready.`,
        cookieSecret,
        secureCookies,
      );
      return res;
    } catch (err) {
      return html(
        renderRegisterPage(templates, {
          error: errorMessage(err),
          flash: "",
          username: rawUsername,
          email: rawEmail,
        }),
        { status: 400 },
      );
    }
  });

  router.get("/signin", async (req) => {
    const existing = await resolveUser(req);
    if (existing) {
      return redirect("/", 303);
    }
    const rawFlash = req.cookies[FLASH_COOKIE_NAME];
    const flash = readFlash(rawFlash, cookieSecret);
    let res = html(
      renderSigninPage(templates, {
        error: "",
        flash,
        username: "",
      }),
    );
    if (rawFlash !== undefined) {
      res = clearFlashCookie(res, secureCookies);
    }
    return res;
  });

  router.post("/signin", async (req) => {
    const form = await req.form();
    const rawUsername = form.get("username") ?? "";
    const rawPassword = form.get("password") ?? "";

    const username = rawUsername.trim().toLowerCase();
    const user =
      username.length > 0 && rawPassword.length > 0
        ? await store.authenticateUser(username, rawPassword)
        : null;

    if (!user) {
      return html(
        renderSigninPage(templates, {
          error: "Invalid username or password.",
          flash: "",
          username: rawUsername,
        }),
        { status: 401 },
      );
    }

    const token = await issueUserToken(user);
    let res = redirect("/", 303);
    res = withAuthCookie(res, token, secureCookies);
    res = withFlashCookie(
      res,
      `Signed in as ${user.username}.`,
      cookieSecret,
      secureCookies,
    );
    return res;
  });

  router.post("/signout", async (req) => {
    const user = await resolveUser(req);
    if (user) {
      await store.revokeUserTokens(user.id);
    }
    let res = redirect("/signin", 303);
    res = clearAuthCookie(res, secureCookies);
    res = withFlashCookie(
      res,
      "Signed out and invalidated session token.",
      cookieSecret,
      secureCookies,
    );
    return res;
  });

  router.get("/account/password", async (req) => {
    const user = await resolveUser(req);
    if (!user) {
      return redirect("/signin", 303);
    }
    const rawFlash = req.cookies[FLASH_COOKIE_NAME];
    const flash = readFlash(rawFlash, cookieSecret);
    let res = html(
      renderPasswordPage(templates, {
        user,
        error: "",
        flash,
      }),
    );
    if (rawFlash !== undefined) {
      res = clearFlashCookie(res, secureCookies);
    }
    return res;
  });

  router.post("/account/password", async (req) => {
    const user = await resolveUser(req);
    if (!user) {
      return redirect("/signin", 303);
    }
    const form = await req.form();
    const currentPassword = form.get("current_password") ?? "";
    const rawNewPassword = form.get("new_password") ?? "";

    try {
      const newPassword = validatePassword(rawNewPassword);
      const updated = await store.changePassword(
        user.id,
        currentPassword,
        newPassword,
      );
      if (!updated) {
        return html(
          renderPasswordPage(templates, {
            user,
            error: "Current password is incorrect.",
            flash: "",
          }),
          { status: 401 },
        );
      }
      const token = await issueUserToken(updated);
      let res = redirect("/", 303);
      res = withAuthCookie(res, token, secureCookies);
      res = withFlashCookie(
        res,
        "Password updated. All previous sessions were invalidated.",
        cookieSecret,
        secureCookies,
      );
      return res;
    } catch (err) {
      return html(
        renderPasswordPage(templates, {
          user,
          error: errorMessage(err),
          flash: "",
        }),
        { status: 400 },
      );
    }
  });

  router.get("/", async (req) => {
    const user = await resolveUser(req);
    if (!user) {
      return redirect("/signin", 303);
    }
    const filter = parseTodoFilter(req.query.get("status"));
    const todos = await store.listTodos(user.id, filter);
    const rawFlash = req.cookies[FLASH_COOKIE_NAME];
    const flash = readFlash(rawFlash, cookieSecret);

    let res = html(
      renderTodosPage(templates, {
        user,
        filter,
        todos,
        totalCount: todos.length,
        flash,
        error: "",
      }),
    );
    if (rawFlash !== undefined) {
      res = clearFlashCookie(res, secureCookies);
    }
    return res;
  });

  router.post("/todos", async (req) => {
    const user = await resolveUser(req);
    if (!user) {
      return redirect("/signin", 303);
    }
    const form = await req.form();
    try {
      const title = validateTodoTitle(form.get("title") ?? "");
      const note = validateTodoNote(form.get("note") ?? "");
      const todo = await store.createTodo(user.id, title, note);
      return withFlashCookie(
        redirect("/", 303),
        `Added todo: ${todo.title}`,
        cookieSecret,
        secureCookies,
      );
    } catch (err) {
      const todos = await store.listTodos(user.id, "all");
      return html(
        renderTodosPage(templates, {
          user,
          filter: "all",
          todos,
          totalCount: todos.length,
          flash: "",
          error: errorMessage(err),
        }),
        { status: 400 },
      );
    }
  });

  router.post("/todos/{id}/toggle", async (req) => {
    const user = await resolveUser(req);
    if (!user) {
      return redirect("/signin", 303);
    }
    const id = req.param("id") ?? "";
    const updated = await store.toggleTodo(user.id, id);
    if (!updated) {
      throw notFound("todo not found", "TODO_NOT_FOUND");
    }
    const label = updated.done ? "Completed" : "Reopened";
    return withFlashCookie(
      redirect("/", 303),
      `${label}: ${updated.title}`,
      cookieSecret,
      secureCookies,
    );
  });

  router.post("/todos/{id}/delete", async (req) => {
    const user = await resolveUser(req);
    if (!user) {
      return redirect("/signin", 303);
    }
    const id = req.param("id") ?? "";
    const deleted = await store.deleteTodo(user.id, id);
    if (!deleted) {
      throw notFound("todo not found", "TODO_NOT_FOUND");
    }
    return withFlashCookie(
      redirect("/", 303),
      "Todo deleted.",
      cookieSecret,
      secureCookies,
    );
  });

  // ---------------------------------------------------------------------------
  // JSON REST API (`/api/*`) authenticated via Bearer JWT (or JWT cookie)
  // ---------------------------------------------------------------------------

  router.group("/api", (api) => {
    api.use((next) => async (req, ctx) => {
      try {
        return await next(req, ctx);
      } catch (err) {
        if (err instanceof HttpError) {
          const payload: Record<string, unknown> = {
            error: err.message,
            status: err.status,
          };
          if (err.code !== undefined) {
            payload.code = err.code;
          }
          return json(payload, { status: err.status, headers: err.headers });
        }
        throw err;
      }
    });

    async function requireApiUser(req: HttpRequest): Promise<User> {
      const user = await resolveUser(req);
      if (!user) {
        throw unauthorized("authentication required", "UNAUTHORIZED");
      }
      return user;
    }

    api.get("/health", () => json({ ok: true, runtime: "vaeljs" }));

    api.post("/auth/register", async (req) => {
      const body = await req.json<unknown>();
      if (!isPlainObject(body)) {
        throw badRequest("request body must be a JSON object", "INVALID_BODY");
      }
      let username: string;
      let password: string;
      try {
        username = validateUsername(body.username);
        password = validatePassword(body.password);
      } catch (err) {
        throw badRequest(errorMessage(err), "VALIDATION_ERROR");
      }
      const email =
        typeof body.email === "string" && body.email.trim() !== ""
          ? body.email.trim()
          : null;
      const user = await store.registerUser(username, password, email);
      if (!user) {
        throw conflict(`username "${username}" is already taken`, "USERNAME_TAKEN");
      }
      const token = await issueUserToken(user);
      return json({ user, token }, { status: 201 });
    });

    api.post("/auth/signin", async (req) => {
      const body = await req.json<unknown>();
      if (!isPlainObject(body)) {
        throw badRequest("request body must be a JSON object", "INVALID_BODY");
      }
      if (typeof body.username !== "string" || typeof body.password !== "string") {
        throw badRequest("username and password are required", "INVALID_CREDENTIALS");
      }
      const user = await store.authenticateUser(
        body.username.trim().toLowerCase(),
        body.password,
      );
      if (!user) {
        throw unauthorized("invalid username or password", "INVALID_CREDENTIALS");
      }
      const token = await issueUserToken(user);
      return json({ user, token });
    });

    api.post("/auth/signout", async (req) => {
      const user = await requireApiUser(req);
      await store.revokeUserTokens(user.id);
      return json({ ok: true, revoked: true });
    });

    api.post("/auth/change-password", async (req) => {
      const user = await requireApiUser(req);
      const body = await req.json<unknown>();
      if (!isPlainObject(body)) {
        throw badRequest("request body must be a JSON object", "INVALID_BODY");
      }
      if (typeof body.currentPassword !== "string") {
        throw badRequest("currentPassword is required", "INVALID_BODY");
      }
      let newPassword: string;
      try {
        newPassword = validatePassword(body.newPassword);
      } catch (err) {
        throw badRequest(errorMessage(err), "VALIDATION_ERROR");
      }
      const updated = await store.changePassword(
        user.id,
        body.currentPassword,
        newPassword,
      );
      if (!updated) {
        throw unauthorized("current password is incorrect", "INVALID_PASSWORD");
      }
      const token = await issueUserToken(updated);
      return json({ user: updated, token });
    });

    api.get("/auth/me", async (req) => {
      const user = await requireApiUser(req);
      return json({ user });
    });

    api.get("/todos", async (req) => {
      const user = await requireApiUser(req);
      const filter = parseTodoFilter(req.query.get("status"));
      const todos = await store.listTodos(user.id, filter);
      return json({ todos, count: todos.length });
    });

    api.post("/todos", async (req) => {
      const user = await requireApiUser(req);
      const body = await req.json<unknown>();
      if (!isPlainObject(body)) {
        throw badRequest("request body must be a JSON object", "INVALID_BODY");
      }
      let title: string;
      let note: string | null;
      try {
        title = validateTodoTitle(body.title);
        note = validateTodoNote(body.note);
      } catch (err) {
        throw badRequest(errorMessage(err), "VALIDATION_ERROR");
      }
      const todo = await store.createTodo(user.id, title, note);
      return json(todo, { status: 201 });
    });

    api.patch("/todos/{id}", async (req) => {
      const user = await requireApiUser(req);
      const id = req.param("id") ?? "";
      const body = await req.json<unknown>();
      if (!isPlainObject(body)) {
        throw badRequest("request body must be a JSON object", "INVALID_BODY");
      }
      const patch: TodoPatch = {};
      try {
        if ("title" in body && body.title !== undefined) {
          patch.title = validateTodoTitle(body.title);
        }
        if ("note" in body) {
          patch.note = validateTodoNote(body.note);
        }
        if ("done" in body && body.done !== undefined) {
          if (typeof body.done !== "boolean") {
            throw badRequest("done must be a boolean", "INVALID_DONE");
          }
          patch.done = body.done;
        }
      } catch (err) {
        if (err instanceof HttpError) {
          throw err;
        }
        throw badRequest(errorMessage(err), "VALIDATION_ERROR");
      }
      if (
        patch.title === undefined &&
        patch.note === undefined &&
        patch.done === undefined
      ) {
        throw badRequest("patch must include title, note, or done", "EMPTY_PATCH");
      }
      const updated = await store.updateTodo(user.id, id, patch);
      if (!updated) {
        throw notFound("todo not found", "TODO_NOT_FOUND");
      }
      return json(updated);
    });

    api.delete("/todos/{id}", async (req) => {
      const user = await requireApiUser(req);
      const id = req.param("id") ?? "";
      const deleted = await store.deleteTodo(user.id, id);
      if (!deleted) {
        throw notFound("todo not found", "TODO_NOT_FOUND");
      }
      return noContent();
    });
  });

  return { router };
}
