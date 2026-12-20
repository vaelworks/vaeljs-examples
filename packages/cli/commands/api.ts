import { bold, cyan, dim, green, yellow } from "vael:ansi";
import type { Todo, User } from "@vaelworks/shared/schema";
import { parseUuidPrefix } from "@vaelworks/shared/validation";
import type { ParsedArgs } from "../args.ts";
import { formatTodo, resolveTodoByPrefix } from "../format.ts";
import { clearSession, readSession, writeSession } from "../session.ts";

export interface ApiCommandContext {
  apiUrl: string;
  sessionPath: string;
  asJson: boolean;
}

async function apiRequest<T>(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers["authorization"] = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  if (res.status === 204) {
    return undefined as T;
  }
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof data.error === "string"
        ? data.error
        : `HTTP ${res.status} ${res.statusText}`,
    );
  }
  return data as T;
}

/** Run CLI commands against a running web server's `/api/*` endpoints using Bearer JWT. */
export async function runApiCommand(
  parsed: ParsedArgs,
  ctx: ApiCommandContext,
): Promise<number> {
  const requireToken = (): string => {
    const session = readSession(ctx.sessionPath);
    if (!session) {
      throw new Error("Not signed in. Run `signin <username> <password>` first.");
    }
    return session.token;
  };

  switch (parsed.command) {
    case "register": {
      const [username, password] = parsed.positionals;
      if (!username || !password) {
        throw new Error("Usage: register <username> <password> [--email <email>]");
      }
      const email =
        typeof parsed.flags.email === "string" ? parsed.flags.email : undefined;
      const res = await apiRequest<{ user: User; token: string }>(
        ctx.apiUrl,
        "/api/auth/register",
        { method: "POST", body: { username, password, email } },
      );
      writeSession(ctx.sessionPath, {
        token: res.token,
        username: res.user.username,
        mode: "api",
        apiUrl: ctx.apiUrl,
      });
      console.log(
        ctx.asJson
          ? JSON.stringify(res)
          : `${green("Registered")} ${bold(res.user.username)} via ${cyan(ctx.apiUrl)}`,
      );
      return 0;
    }

    case "signin": {
      const [username, password] = parsed.positionals;
      if (!username || !password) {
        throw new Error("Usage: signin <username> <password>");
      }
      const res = await apiRequest<{ user: User; token: string }>(
        ctx.apiUrl,
        "/api/auth/signin",
        { method: "POST", body: { username, password } },
      );
      writeSession(ctx.sessionPath, {
        token: res.token,
        username: res.user.username,
        mode: "api",
        apiUrl: ctx.apiUrl,
      });
      console.log(
        ctx.asJson
          ? JSON.stringify(res)
          : `${green("Signed in")} as ${bold(res.user.username)} via ${cyan(ctx.apiUrl)}`,
      );
      return 0;
    }

    case "signout": {
      const session = readSession(ctx.sessionPath);
      if (session) {
        await apiRequest(ctx.apiUrl, "/api/auth/signout", {
          method: "POST",
          token: session.token,
        });
        clearSession(ctx.sessionPath);
      }
      console.log(ctx.asJson ? JSON.stringify({ ok: true }) : `${yellow("Signed out")}`);
      return 0;
    }

    case "whoami": {
      const res = await apiRequest<{ user: User }>(ctx.apiUrl, "/api/auth/me", {
        token: requireToken(),
      });
      console.log(
        ctx.asJson
          ? JSON.stringify(res)
          : `${bold(res.user.username)} ${dim(`(${res.user.id})`)}`,
      );
      return 0;
    }

    case "passwd": {
      const [currentPassword, newPassword] = parsed.positionals;
      if (!currentPassword || !newPassword) {
        throw new Error("Usage: passwd <current-password> <new-password>");
      }
      const res = await apiRequest<{ user: User; token: string }>(
        ctx.apiUrl,
        "/api/auth/change-password",
        {
          method: "POST",
          token: requireToken(),
          body: { currentPassword, newPassword },
        },
      );
      writeSession(ctx.sessionPath, {
        token: res.token,
        username: res.user.username,
        mode: "api",
        apiUrl: ctx.apiUrl,
      });
      console.log(
        ctx.asJson
          ? JSON.stringify(res)
          : `${green("Password updated")} for ${bold(res.user.username)}`,
      );
      return 0;
    }

    case "list": {
      const status =
        typeof parsed.flags.status === "string" ? parsed.flags.status : "all";
      const showNotes = Boolean(parsed.flags["show-notes"]);
      const res = await apiRequest<{ todos: Todo[]; count: number }>(
        ctx.apiUrl,
        `/api/todos?status=${encodeURIComponent(status)}`,
        { token: requireToken() },
      );
      if (ctx.asJson) {
        console.log(JSON.stringify(res));
      } else {
        for (const todo of res.todos) {
          console.log(formatTodo(todo, showNotes));
        }
      }
      return 0;
    }

    case "add": {
      const title = parsed.positionals.join(" ");
      const note =
        typeof parsed.flags.note === "string" ? parsed.flags.note : undefined;
      const todo = await apiRequest<Todo>(ctx.apiUrl, "/api/todos", {
        method: "POST",
        token: requireToken(),
        body: { title, note },
      });
      console.log(
        ctx.asJson
          ? JSON.stringify(todo)
          : `${green("Added")} ${dim(todo.id.slice(0, 8))} ${todo.title}`,
      );
      return 0;
    }

    case "toggle": {
      const [rawPrefix] = parsed.positionals;
      if (!rawPrefix) {
        throw new Error("Usage: toggle <id-or-prefix>");
      }
      const prefix = parseUuidPrefix(rawPrefix);
      const token = requireToken();
      const { todos } = await apiRequest<{ todos: Todo[] }>(ctx.apiUrl, "/api/todos", {
        token,
      });
      const target = resolveTodoByPrefix(todos, prefix);
      const updated = await apiRequest<Todo>(ctx.apiUrl, `/api/todos/${target.id}`, {
        method: "PATCH",
        token,
        body: { done: !target.done },
      });
      console.log(
        ctx.asJson
          ? JSON.stringify(updated)
          : `${updated.done ? green("DONE") : yellow("OPEN")} ${dim(updated.id.slice(0, 8))} ${updated.title}`,
      );
      return 0;
    }

    case "delete": {
      const [rawPrefix] = parsed.positionals;
      if (!rawPrefix) {
        throw new Error("Usage: delete <id-or-prefix>");
      }
      const prefix = parseUuidPrefix(rawPrefix);
      const token = requireToken();
      const { todos } = await apiRequest<{ todos: Todo[] }>(ctx.apiUrl, "/api/todos", {
        token,
      });
      const target = resolveTodoByPrefix(todos, prefix);
      await apiRequest<void>(ctx.apiUrl, `/api/todos/${target.id}`, {
        method: "DELETE",
        token,
      });
      console.log(
        ctx.asJson
          ? JSON.stringify({ deleted: true, id: target.id })
          : `${yellow("Deleted")} ${dim(target.id.slice(0, 8))} ${target.title}`,
      );
      return 0;
    }

    default:
      throw new Error(`Command "${parsed.command}" is not available in --api mode.`);
  }
}
