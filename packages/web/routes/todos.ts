import { badRequest, html, notFound, redirect, type ServeMux } from "vael:http";
import type { TodoFilter } from "@vaelworks/shared/schema";
import {
  errorMessage,
  parseTodoFilter,
  parseUuid,
  validateTodoNote,
  validateTodoTitle,
} from "@vaelworks/shared/validation";
import { type AppContext, resolveUser } from "../context.ts";
import {
  clearFlashCookie,
  readFlashCookie,
  withFlashCookie,
} from "../cookies.ts";
import { renderTodosPage } from "../views/index.ts";

function parseFilterOrThrow(raw: string | null): TodoFilter {
  try {
    return parseTodoFilter(raw);
  } catch (err) {
    throw badRequest(errorMessage(err), "INVALID_STATUS");
  }
}

/** Register SSR HTML todo routes (`/`, `/todos`, `/todos/{id}/toggle`, `/todos/{id}/delete`). */
export function registerTodoRoutes(router: ServeMux, ctx: AppContext): void {
  router.get("/", async (req) => {
    const user = await resolveUser(ctx, req);
    if (!user) {
      return redirect("/signin", 303);
    }
    const filter = parseFilterOrThrow(req.query.get("status"));
    const todos = await ctx.store.todos.list(user.id, filter);
    const { flash, hadCookie } = readFlashCookie(req, ctx.cookieSecret);

    let res = html(
      renderTodosPage(ctx.views, {
        user,
        filter,
        todos,
        totalCount: todos.length,
        flash,
        error: "",
      }),
    );
    if (hadCookie) {
      res = clearFlashCookie(res, ctx.secureCookies);
    }
    return res;
  });

  router.post("/todos", async (req) => {
    const user = await resolveUser(ctx, req);
    if (!user) {
      return redirect("/signin", 303);
    }
    const form = await req.form();
    try {
      const title = validateTodoTitle(form.get("title") ?? "");
      const note = validateTodoNote(form.get("note") ?? "");
      const todo = await ctx.store.todos.create(user.id, title, note);
      return withFlashCookie(
        redirect("/", 303),
        `Added todo: ${todo.title}`,
        ctx.cookieSecret,
        ctx.secureCookies,
      );
    } catch (err) {
      const todos = await ctx.store.todos.list(user.id, "all");
      return html(
        renderTodosPage(ctx.views, {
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
    const user = await resolveUser(ctx, req);
    if (!user) {
      return redirect("/signin", 303);
    }
    let id: string;
    try {
      id = parseUuid(req.param("id") ?? "");
    } catch (err) {
      throw badRequest(errorMessage(err), "INVALID_ID");
    }
    const updated = await ctx.store.todos.toggle(user.id, id);
    if (!updated) {
      throw notFound("todo not found", "TODO_NOT_FOUND");
    }
    const label = updated.done ? "Completed" : "Reopened";
    return withFlashCookie(
      redirect("/", 303),
      `${label}: ${updated.title}`,
      ctx.cookieSecret,
      ctx.secureCookies,
    );
  });

  router.post("/todos/{id}/delete", async (req) => {
    const user = await resolveUser(ctx, req);
    if (!user) {
      return redirect("/signin", 303);
    }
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
    return withFlashCookie(
      redirect("/", 303),
      "Todo deleted.",
      ctx.cookieSecret,
      ctx.secureCookies,
    );
  });
}
