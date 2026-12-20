import { bold, cyan, dim, green, red, yellow } from "vael:ansi";
import { parse as parseDotenv } from "vael:dotenv";
import { isFileSync, readTextFileSync, rmSync, writeFileAtomicSync } from "vael:fs";
import { get as getEnv, set as setEnv } from "vael:os/env";
import { dirname, join, resolve } from "vael:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { deriveEncryptionKey } from "../shared/crypto.ts";
import { signAuthToken, verifyAuthToken } from "../shared/jwt.ts";
import {
  type Todo,
  type TodoFilter,
  type User,
  validatePassword,
  validateTodoNote,
  validateTodoTitle,
  validateUsername,
} from "../shared/schema.ts";
import { CliStore } from "./store.ts";

interface SessionFile {
  token: string;
  username: string;
  mode: "sqlite" | "api";
  apiUrl?: string;
}

interface ParsedArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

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

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (
          next !== undefined &&
          !next.startsWith("--") &&
          key !== "show-notes" &&
          key !== "help" &&
          key !== "json"
        ) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg === "-h") {
      flags.help = true;
    } else {
      positionals.push(arg);
    }
  }

  const [command = "help", ...rest] = positionals;
  return { command, positionals: rest, flags };
}

function readSession(sessionPath: string): SessionFile | null {
  if (!isFileSync(sessionPath)) {
    return null;
  }
  try {
    const raw = JSON.parse(readTextFileSync(sessionPath)) as Partial<SessionFile>;
    if (typeof raw.token !== "string" || typeof raw.username !== "string") {
      return null;
    }
    return {
      token: raw.token,
      username: raw.username,
      mode: raw.mode === "api" ? "api" : "sqlite",
      apiUrl: typeof raw.apiUrl === "string" ? raw.apiUrl : undefined,
    };
  } catch {
    return null;
  }
}

function writeSession(sessionPath: string, session: SessionFile): void {
  writeFileAtomicSync(sessionPath, JSON.stringify(session, null, 2) + "\n");
}

function clearSession(sessionPath: string): void {
  if (isFileSync(sessionPath)) {
    rmSync(sessionPath);
  }
}

function formatTodo(todo: Todo, showNotes: boolean): string {
  const mark = todo.done ? green("[x]") : yellow("[ ]");
  const idShort = dim(todo.id.slice(0, 8));
  const title = todo.done ? dim(todo.title) : todo.title;
  const noteIndicator =
    todo.note !== null
      ? showNotes
        ? `\n      ${cyan("note:")} ${todo.note}`
        : ` ${dim("[encrypted note]")}`
      : "";
  return `  ${mark} ${idShort}  ${title}${noteIndicator}`;
}

function printHelp(): void {
  console.log(`${bold("vael-todo")} — Companion CLI for VaelJS Todo (runs on ${cyan("vjs")} & ${cyan("vjs-lite")})

${bold("Usage:")}
  vjs cli/main.ts <command> [args...] [options]
  vjs-lite cli/main.ts <command> [args...] [options]

${bold("Auth commands:")}
  register <username> <password> [--email <email>]   Create user & save JWT session
  signin   <username> <password>                     Authenticate & save JWT session
  signout                                            Revoke JWT & clear local session
  whoami                                             Verify current JWT & show user
  passwd   <current-password> <new-password>         Change password & rotate JWT

${bold("Todo commands:")}
  list     [--status all|open|done] [--show-notes]   List your todos
  add      <title> [--note <secret-note>]            Add a todo (note is AES-256-GCM encrypted)
  toggle   <id-or-prefix>                            Toggle done/open state
  delete   <id-or-prefix>                            Delete a todo
  inspect-db                                         Show raw SQLite ciphertext vs decrypted notes

${bold("Global options:")}
  --db <path>         SQLite file path (default: ./todo.db or $DB_PATH)
  --session <path>    Session file path (default: ./.vael-todo-session.json)
  --api <url>         Use HTTP REST API instead of direct SQLite (e.g. http://127.0.0.1:8080)
  --json              Emit machine-readable JSON output
`);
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

function resolveTodoId(todos: Todo[], idOrPrefix: string): Todo {
  const matches = todos.filter(
    (t) => t.id === idOrPrefix || t.id.startsWith(idOrPrefix),
  );
  if (matches.length === 0) {
    throw new Error(`No todo matching "${idOrPrefix}"`);
  }
  if (matches.length > 1) {
    throw new Error(
      `Prefix "${idOrPrefix}" is ambiguous (${matches.length} matches); pass more characters`,
    );
  }
  return matches[0]!;
}

export async function runCli(argv: readonly string[]): Promise<number> {
  const here = dirname(fileURLToPath(import.meta.url));
  const projectRoot = dirname(here);
  loadLocalDotenv(join(projectRoot, ".env"));

  const parsed = parseArgs(argv);
  if (parsed.flags.help || parsed.command === "help") {
    printHelp();
    return 0;
  }

  const asJson = Boolean(parsed.flags.json);
  const apiUrl =
    typeof parsed.flags.api === "string"
      ? parsed.flags.api
      : getEnv("TODO_API_URL")?.trim() || undefined;
  const dbPath =
    typeof parsed.flags.db === "string"
      ? parsed.flags.db
      : getEnv("DB_PATH")?.trim() || join(projectRoot, "todo.db");
  const sessionPath =
    typeof parsed.flags.session === "string"
      ? parsed.flags.session
      : getEnv("TODO_SESSION_FILE")?.trim() ||
        join(projectRoot, ".vael-todo-session.json");
  const appSecret =
    getEnv("APP_SECRET")?.trim() || "dev-only-change-me-in-production-32bytes!";
  const jwtSecret = getEnv("JWT_SECRET")?.trim() || appSecret;
  const encryptionKey = deriveEncryptionKey(
    getEnv("DB_ENCRYPTION_KEY")?.trim() || appSecret,
  );

  // Remote HTTP API mode
  if (apiUrl) {
    return runApiMode(parsed, apiUrl, sessionPath, asJson);
  }

  // Direct SQLite mode (works on both vjs & vjs-lite)
  const store = new CliStore({ dbPath, encryptionKey });
  try {
    const requireLocalUser = async (): Promise<User> => {
      const session = readSession(sessionPath);
      if (!session) {
        throw new Error("Not signed in. Run `signin <username> <password>` first.");
      }
      const claims = await verifyAuthToken(session.token, jwtSecret);
      if (!claims) {
        throw new Error("Session JWT is invalid or expired. Please sign in again.");
      }
      const user = store.findUserById(claims.sub);
      if (!user || user.tokenVersion !== claims.ver) {
        throw new Error("Session JWT has been revoked. Please sign in again.");
      }
      return user;
    };

    switch (parsed.command) {
      case "register": {
        const [rawUsername, rawPassword] = parsed.positionals;
        if (!rawUsername || !rawPassword) {
          throw new Error("Usage: register <username> <password> [--email <email>]");
        }
        const username = validateUsername(rawUsername);
        const password = validatePassword(rawPassword);
        const email =
          typeof parsed.flags.email === "string" ? parsed.flags.email : null;
        const user = store.registerUser(username, password, email);
        if (!user) {
          throw new Error(`Username "${username}" is already taken.`);
        }
        const token = await signAuthToken(
          { sub: user.id, username: user.username, ver: user.tokenVersion },
          jwtSecret,
        );
        writeSession(sessionPath, {
          token,
          username: user.username,
          mode: "sqlite",
        });
        if (asJson) {
          console.log(JSON.stringify({ user, token }));
        } else {
          console.log(`${green("Registered")} ${bold(user.username)} (JWT saved to ${dim(sessionPath)})`);
        }
        return 0;
      }

      case "signin": {
        const [rawUsername, rawPassword] = parsed.positionals;
        if (!rawUsername || !rawPassword) {
          throw new Error("Usage: signin <username> <password>");
        }
        const user = store.authenticateUser(
          rawUsername.trim().toLowerCase(),
          rawPassword,
        );
        if (!user) {
          throw new Error("Invalid username or password.");
        }
        const token = await signAuthToken(
          { sub: user.id, username: user.username, ver: user.tokenVersion },
          jwtSecret,
        );
        writeSession(sessionPath, {
          token,
          username: user.username,
          mode: "sqlite",
        });
        if (asJson) {
          console.log(JSON.stringify({ user, token }));
        } else {
          console.log(`${green("Signed in")} as ${bold(user.username)}`);
        }
        return 0;
      }

      case "signout": {
        const session = readSession(sessionPath);
        if (session) {
          const claims = await verifyAuthToken(session.token, jwtSecret);
          if (claims) {
            store.revokeUserTokens(claims.sub);
          }
          clearSession(sessionPath);
        }
        if (asJson) {
          console.log(JSON.stringify({ ok: true }));
        } else {
          console.log(`${yellow("Signed out")} and revoked JWT.`);
        }
        return 0;
      }

      case "whoami": {
        const user = await requireLocalUser();
        if (asJson) {
          console.log(JSON.stringify({ user }));
        } else {
          console.log(`${bold(user.username)} ${dim(`(${user.id})`)}`);
          if (user.email) {
            console.log(`  email: ${user.email} ${dim("(decrypted from SQLite)")}`);
          }
          console.log(`  tokenVersion: ${user.tokenVersion}`);
        }
        return 0;
      }

      case "passwd": {
        const user = await requireLocalUser();
        const [currentPassword, rawNewPassword] = parsed.positionals;
        if (!currentPassword || !rawNewPassword) {
          throw new Error("Usage: passwd <current-password> <new-password>");
        }
        const newPassword = validatePassword(rawNewPassword);
        const updated = store.changePassword(user.id, currentPassword, newPassword);
        if (!updated) {
          throw new Error("Current password is incorrect.");
        }
        const token = await signAuthToken(
          { sub: updated.id, username: updated.username, ver: updated.tokenVersion },
          jwtSecret,
        );
        writeSession(sessionPath, {
          token,
          username: updated.username,
          mode: "sqlite",
        });
        if (asJson) {
          console.log(JSON.stringify({ user: updated, token }));
        } else {
          console.log(
            `${green("Password updated")} for ${bold(updated.username)} (tokenVersion=${updated.tokenVersion})`,
          );
        }
        return 0;
      }

      case "list": {
        const user = await requireLocalUser();
        const rawStatus =
          typeof parsed.flags.status === "string"
            ? parsed.flags.status.toLowerCase()
            : "all";
        if (rawStatus !== "all" && rawStatus !== "open" && rawStatus !== "done") {
          throw new Error("Invalid --status; expected all, open, or done");
        }
        const filter: TodoFilter = rawStatus;
        const showNotes = Boolean(parsed.flags["show-notes"]);
        const todos = store.listTodos(user.id, filter);
        if (asJson) {
          console.log(JSON.stringify({ todos, count: todos.length }));
        } else {
          console.log(
            `${bold(`${user.username}'s todos`)} ${dim(`(${filter}: ${todos.length})`)}`,
          );
          if (todos.length === 0) {
            console.log(dim("  (none)"));
          } else {
            for (const todo of todos) {
              console.log(formatTodo(todo, showNotes));
            }
          }
        }
        return 0;
      }

      case "add": {
        const user = await requireLocalUser();
        const rawTitle = parsed.positionals.join(" ");
        const title = validateTodoTitle(rawTitle);
        const note = validateTodoNote(
          typeof parsed.flags.note === "string" ? parsed.flags.note : null,
        );
        const todo = store.createTodo(user.id, title, note);
        if (asJson) {
          console.log(JSON.stringify(todo));
        } else {
          console.log(`${green("Added")} ${dim(todo.id.slice(0, 8))} ${todo.title}`);
          if (todo.note) {
            console.log(`  ${cyan("encrypted note stored in SQLite")}`);
          }
        }
        return 0;
      }

      case "toggle": {
        const user = await requireLocalUser();
        const [prefix] = parsed.positionals;
        if (!prefix) {
          throw new Error("Usage: toggle <id-or-prefix>");
        }
        const target = resolveTodoId(store.listTodos(user.id, "all"), prefix);
        const updated = store.toggleTodo(user.id, target.id);
        if (!updated) {
          throw new Error("Todo not found.");
        }
        if (asJson) {
          console.log(JSON.stringify(updated));
        } else {
          const state = updated.done ? green("DONE") : yellow("OPEN");
          console.log(`${state} ${dim(updated.id.slice(0, 8))} ${updated.title}`);
        }
        return 0;
      }

      case "delete": {
        const user = await requireLocalUser();
        const [prefix] = parsed.positionals;
        if (!prefix) {
          throw new Error("Usage: delete <id-or-prefix>");
        }
        const target = resolveTodoId(store.listTodos(user.id, "all"), prefix);
        store.deleteTodo(user.id, target.id);
        if (asJson) {
          console.log(JSON.stringify({ deleted: true, id: target.id }));
        } else {
          console.log(`${yellow("Deleted")} ${dim(target.id.slice(0, 8))} ${target.title}`);
        }
        return 0;
      }

      case "inspect-db": {
        const user = await requireLocalUser();
        const rows = store.inspectEncryptedTodos(user.id);
        if (asJson) {
          console.log(JSON.stringify({ rows }));
        } else {
          console.log(`${bold("Encrypted-at-rest inspection")} ${dim(`(${dbPath})`)}`);
          if (rows.length === 0) {
            console.log(dim("  (no todos)"));
          } else {
            for (const row of rows) {
              console.log(`  ${bold(row.title)} ${dim(`(${row.id.slice(0, 8)})`)}`);
              console.log(`    sqlite encrypted_note: ${dim(row.encryptedNote ?? "NULL")}`);
              console.log(`    decrypted plaintext:   ${cyan(row.decryptedNote ?? "NULL")}`);
            }
          }
        }
        return 0;
      }

      default:
        throw new Error(`Unknown command "${parsed.command}". Run with --help for usage.`);
    }
  } finally {
    store.close();
  }
}

async function runApiMode(
  parsed: ParsedArgs,
  apiUrl: string,
  sessionPath: string,
  asJson: boolean,
): Promise<number> {
  const requireToken = (): string => {
    const session = readSession(sessionPath);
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
        apiUrl,
        "/api/auth/register",
        { method: "POST", body: { username, password, email } },
      );
      writeSession(sessionPath, {
        token: res.token,
        username: res.user.username,
        mode: "api",
        apiUrl,
      });
      console.log(
        asJson
          ? JSON.stringify(res)
          : `${green("Registered")} ${bold(res.user.username)} via ${cyan(apiUrl)}`,
      );
      return 0;
    }

    case "signin": {
      const [username, password] = parsed.positionals;
      if (!username || !password) {
        throw new Error("Usage: signin <username> <password>");
      }
      const res = await apiRequest<{ user: User; token: string }>(
        apiUrl,
        "/api/auth/signin",
        { method: "POST", body: { username, password } },
      );
      writeSession(sessionPath, {
        token: res.token,
        username: res.user.username,
        mode: "api",
        apiUrl,
      });
      console.log(
        asJson
          ? JSON.stringify(res)
          : `${green("Signed in")} as ${bold(res.user.username)} via ${cyan(apiUrl)}`,
      );
      return 0;
    }

    case "signout": {
      const session = readSession(sessionPath);
      if (session) {
        await apiRequest(apiUrl, "/api/auth/signout", {
          method: "POST",
          token: session.token,
        });
        clearSession(sessionPath);
      }
      console.log(asJson ? JSON.stringify({ ok: true }) : `${yellow("Signed out")}`);
      return 0;
    }

    case "whoami": {
      const res = await apiRequest<{ user: User }>(apiUrl, "/api/auth/me", {
        token: requireToken(),
      });
      console.log(
        asJson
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
        apiUrl,
        "/api/auth/change-password",
        {
          method: "POST",
          token: requireToken(),
          body: { currentPassword, newPassword },
        },
      );
      writeSession(sessionPath, {
        token: res.token,
        username: res.user.username,
        mode: "api",
        apiUrl,
      });
      console.log(
        asJson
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
        apiUrl,
        `/api/todos?status=${encodeURIComponent(status)}`,
        { token: requireToken() },
      );
      if (asJson) {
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
      const todo = await apiRequest<Todo>(apiUrl, "/api/todos", {
        method: "POST",
        token: requireToken(),
        body: { title, note },
      });
      console.log(
        asJson
          ? JSON.stringify(todo)
          : `${green("Added")} ${dim(todo.id.slice(0, 8))} ${todo.title}`,
      );
      return 0;
    }

    case "toggle": {
      const [prefix] = parsed.positionals;
      if (!prefix) {
        throw new Error("Usage: toggle <id-or-prefix>");
      }
      const token = requireToken();
      const { todos } = await apiRequest<{ todos: Todo[] }>(apiUrl, "/api/todos", {
        token,
      });
      const target = resolveTodoId(todos, prefix);
      const updated = await apiRequest<Todo>(apiUrl, `/api/todos/${target.id}`, {
        method: "PATCH",
        token,
        body: { done: !target.done },
      });
      console.log(
        asJson
          ? JSON.stringify(updated)
          : `${updated.done ? green("DONE") : yellow("OPEN")} ${dim(updated.id.slice(0, 8))} ${updated.title}`,
      );
      return 0;
    }

    case "delete": {
      const [prefix] = parsed.positionals;
      if (!prefix) {
        throw new Error("Usage: delete <id-or-prefix>");
      }
      const token = requireToken();
      const { todos } = await apiRequest<{ todos: Todo[] }>(apiUrl, "/api/todos", {
        token,
      });
      const target = resolveTodoId(todos, prefix);
      await apiRequest<void>(apiUrl, `/api/todos/${target.id}`, {
        method: "DELETE",
        token,
      });
      console.log(
        asJson
          ? JSON.stringify({ deleted: true, id: target.id })
          : `${yellow("Deleted")} ${dim(target.id.slice(0, 8))} ${target.title}`,
      );
      return 0;
    }

    default:
      throw new Error(`Command "${parsed.command}" is not available in --api mode.`);
  }
}

const isEntry =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isEntry) {
  try {
    const code = await runCli(process.argv.slice(2));
    if (code !== 0) {
      process.exit(code);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`${red("error:")} ${message}`);
    process.exit(1);
  }
}
