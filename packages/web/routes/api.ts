import {
  badRequest,
  conflict,
  HttpError,
  json,
  noContent,
  notFound,
  type ServeMux,
  unauthorized,
} from "vael:http";
import type { TodoPatch } from "@vaelworks/shared/schema";
import {
  errorMessage,
  isPlainObject,
  parseTodoFilter,
  parseUuid,
  validateOptionalEmail,
  validatePassword,
  validateTodoNote,
  validateTodoTitle,
  validateUsername,
} from "@vaelworks/shared/validation";
import {
  type AppContext,
  issueUserToken,
  requireApiUser,
} from "../context.ts";

/** Register `/api/*` JSON REST routes authenticated with Bearer JWT (or auth cookie). */
export function registerApiRoutes(router: ServeMux, ctx: AppContext): void {
  router.group("/api", (api) => {
    api.use((next) => async (req, reqCtx) => {
      try {
        return await next(req, reqCtx);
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

    api.get("/health", () => json({ ok: true, runtime: "vaeljs" }));

    api.post("/auth/register", async (req) => {
      const body = await req.json<unknown>();
      if (!isPlainObject(body)) {
        throw badRequest("request body must be a JSON object", "INVALID_BODY");
      }
      let username: string;
      let password: string;
      let email: string | null;
      try {
        username = validateUsername(body.username);
        password = validatePassword(body.password);
        email = validateOptionalEmail(body.email);
      } catch (err) {
        throw badRequest(errorMessage(err), "VALIDATION_ERROR");
      }
      const user = await ctx.store.users.register(username, password, email);
      if (!user) {
        throw conflict(`username "${username}" is already taken`, "USERNAME_TAKEN");
      }
      const token = await issueUserToken(ctx, user);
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
      const user = await ctx.store.users.authenticate(
        body.username.trim().toLowerCase(),
        body.password,
      );
      if (!user) {
        throw unauthorized("invalid username or password", "INVALID_CREDENTIALS");
      }
      const token = await issueUserToken(ctx, user);
      return json({ user, token });
    });

    api.post("/auth/signout", async (req) => {
      const user = await requireApiUser(ctx, req);
      await ctx.store.users.revokeTokens(user.id);
      return json({ ok: true, revoked: true });
    });

    api.post("/auth/change-password", async (req) => {
      const user = await requireApiUser(ctx, req);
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
      const updated = await ctx.store.users.changePassword(
        user.id,
        body.currentPassword,
        newPassword,
      );
      if (!updated) {
        throw unauthorized("current password is incorrect", "INVALID_PASSWORD");
      }
      const token = await issueUserToken(ctx, updated);
      return json({ user: updated, token });
    });

    api.get("/auth/me", async (req) => {
      const user = await requireApiUser(ctx, req);
      return json({ user });
    });

    api.get("/todos", async (req) => {
      const user = await requireApiUser(ctx, req);
      let filter;
      try {
        filter = parseTodoFilter(req.query.get("status"));
      } catch (err) {
        throw badRequest(errorMessage(err), "INVALID_STATUS");
      }
      const todos = await ctx.store.todos.list(user.id, filter);
      return json({ todos, count: todos.length });
    });

    api.post("/todos", async (req) => {
      const user = await requireApiUser(ctx, req);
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
      const todo = await ctx.store.todos.create(user.id, title, note);
      return json(todo, { status: 201 });
    });

    api.patch("/todos/{id}", async (req) => {
      const user = await requireApiUser(ctx, req);
      let id: string;
      try {
        id = parseUuid(req.param("id") ?? "");
      } catch (err) {
        throw badRequest(errorMessage(err), "INVALID_ID");
      }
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
      const updated = await ctx.store.todos.update(user.id, id, patch);
      if (!updated) {
        throw notFound("todo not found", "TODO_NOT_FOUND");
      }
      return json(updated);
    });

    api.delete("/todos/{id}", async (req) => {
      const user = await requireApiUser(ctx, req);
      let id: string;
      try {
        id = parseUuid(req.param("id") ?? "");
      } catch (err) {
        throw badRequest(errorMessage(err), "INVALID_ID");
      }
      const deleted = await ctx.store.todos.delete(user.id, id);
      if (!deleted) {
        throw notFound("todo not found", "TODO_NOT_FOUND");
      }
      return noContent();
    });
  });
}
