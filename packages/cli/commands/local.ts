import { bold, cyan, dim, green, yellow } from "vael:ansi";
import { signAuthToken, verifyAuthToken } from "@vaelworks/shared/jwt";
import type { User } from "@vaelworks/shared/schema";
import {
  parseTodoFilter,
  parseUuidPrefix,
  validateOptionalEmail,
  validatePassword,
  validateTodoNote,
  validateTodoTitle,
  validateUsername,
} from "@vaelworks/shared/validation";
import type { ParsedArgs } from "../args.ts";
import { formatTodo, resolveTodoByPrefix } from "../format.ts";
import { clearSession, readSession, writeSession } from "../session.ts";
import { CliStore } from "../store.ts";

export interface LocalCommandContext {
  dbPath: string;
  sessionPath: string;
  jwtSecret: string;
  encryptionKey: Uint8Array;
  asJson: boolean;
}

/** Run CLI commands directly against the shared encrypted SQLite database. */
export async function runLocalCommand(
  parsed: ParsedArgs,
  ctx: LocalCommandContext,
): Promise<number> {
  const store = new CliStore({
    dbPath: ctx.dbPath,
    encryptionKey: ctx.encryptionKey,
  });

  try {
    const requireUser = async (): Promise<User> => {
      const session = readSession(ctx.sessionPath);
      if (!session) {
        throw new Error("Not signed in. Run `signin <username> <password>` first.");
      }
      const claims = await verifyAuthToken(session.token, ctx.jwtSecret);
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
        const email = validateOptionalEmail(
          typeof parsed.flags.email === "string" ? parsed.flags.email : null,
        );
        const user = store.registerUser(username, password, email);
        if (!user) {
          throw new Error(`Username "${username}" is already taken.`);
        }
        const token = await signAuthToken(
          { sub: user.id, username: user.username, ver: user.tokenVersion },
          ctx.jwtSecret,
        );
        writeSession(ctx.sessionPath, { token, username: user.username, mode: "sqlite" });
        console.log(
          ctx.asJson
            ? JSON.stringify({ user, token })
            : `${green("Registered")} ${bold(user.username)} (JWT saved to ${dim(ctx.sessionPath)})`,
        );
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
          ctx.jwtSecret,
        );
        writeSession(ctx.sessionPath, { token, username: user.username, mode: "sqlite" });
        console.log(
          ctx.asJson
            ? JSON.stringify({ user, token })
            : `${green("Signed in")} as ${bold(user.username)}`,
        );
        return 0;
      }

      case "signout": {
        const session = readSession(ctx.sessionPath);
        if (session) {
          const claims = await verifyAuthToken(session.token, ctx.jwtSecret);
          if (claims) {
            store.revokeUserTokens(claims.sub);
          }
          clearSession(ctx.sessionPath);
        }
        console.log(
          ctx.asJson
            ? JSON.stringify({ ok: true })
            : `${yellow("Signed out")} and revoked JWT.`,
        );
        return 0;
      }

      case "whoami": {
        const user = await requireUser();
        if (ctx.asJson) {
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
        const user = await requireUser();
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
          ctx.jwtSecret,
        );
        writeSession(ctx.sessionPath, {
          token,
          username: updated.username,
          mode: "sqlite",
        });
        console.log(
          ctx.asJson
            ? JSON.stringify({ user: updated, token })
            : `${green("Password updated")} for ${bold(updated.username)} (tokenVersion=${updated.tokenVersion})`,
        );
        return 0;
      }

      case "list": {
        const user = await requireUser();
        const filter = parseTodoFilter(
          typeof parsed.flags.status === "string" ? parsed.flags.status : "all",
        );
        const showNotes = Boolean(parsed.flags["show-notes"]);
        const todos = store.listTodos(user.id, filter);
        if (ctx.asJson) {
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
        const user = await requireUser();
        const title = validateTodoTitle(parsed.positionals.join(" "));
        const note = validateTodoNote(
          typeof parsed.flags.note === "string" ? parsed.flags.note : null,
        );
        const todo = store.createTodo(user.id, title, note);
        if (ctx.asJson) {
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
        const user = await requireUser();
        const [rawPrefix] = parsed.positionals;
        if (!rawPrefix) {
          throw new Error("Usage: toggle <id-or-prefix>");
        }
        const prefix = parseUuidPrefix(rawPrefix);
        const target = resolveTodoByPrefix(store.listTodos(user.id, "all"), prefix);
        const updated = store.toggleTodo(user.id, target.id);
        if (!updated) {
          throw new Error("Todo not found.");
        }
        console.log(
          ctx.asJson
            ? JSON.stringify(updated)
            : `${updated.done ? green("DONE") : yellow("OPEN")} ${dim(updated.id.slice(0, 8))} ${updated.title}`,
        );
        return 0;
      }

      case "delete": {
        const user = await requireUser();
        const [rawPrefix] = parsed.positionals;
        if (!rawPrefix) {
          throw new Error("Usage: delete <id-or-prefix>");
        }
        const prefix = parseUuidPrefix(rawPrefix);
        const target = resolveTodoByPrefix(store.listTodos(user.id, "all"), prefix);
        store.deleteTodo(user.id, target.id);
        console.log(
          ctx.asJson
            ? JSON.stringify({ deleted: true, id: target.id })
            : `${yellow("Deleted")} ${dim(target.id.slice(0, 8))} ${target.title}`,
        );
        return 0;
      }

      case "inspect-db": {
        const user = await requireUser();
        const rows = store.inspectEncryptedTodos(user.id);
        if (ctx.asJson) {
          console.log(JSON.stringify({ rows }));
        } else {
          console.log(`${bold("Encrypted-at-rest inspection")} ${dim(`(${ctx.dbPath})`)}`);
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
