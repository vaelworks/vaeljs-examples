import { bold, cyan } from "vael:ansi";

export interface ParsedArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

const BOOLEAN_FLAGS = new Set(["show-notes", "help", "json"]);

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
        if (next !== undefined && !next.startsWith("--") && !BOOLEAN_FLAGS.has(key)) {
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

export function printHelp(): void {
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
