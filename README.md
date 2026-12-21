# VaelJS Examples

A [**VaelJS**](https://github.com/vaelworks/vaeljs) workspace (`vael.jsonc` `workspaces: ["packages/*"]`) demonstrating what is built into **`vjs`** and **`vjs-lite`**:

1. **Shared Library (`packages/shared` -> `@vaelworks/shared`)** — imported by both `web` and `cli` via VaelJS workspace resolution:
   - **Security-by-example input parsers (`validation/`)** built with `vael:chars`, `vael:slices`, and `vael:strings` (zero regexes, zero ReDoS):
     - Code-point scanning over `CharSlice` / `readonlyCharSlice` rejecting NUL bytes, control chars (CRLF/log injection), lone surrogates, and Trojan Source bidirectional override characters (`U+202A..U+202E`, `U+2066..U+2069`, etc.)
     - Custom username parser (`toLower`, ASCII-only, no consecutive dots, reserved names blocked via `vael:strings` `equalFold`)
     - Custom zero-copy `CharSlice.slice()` email parser (local part, DNS domain labels, TLD)
     - Password validator enforcing bcrypt's exact 72-byte UTF-8 ceiling so passwords are never silently truncated
     - Strict canonical UUID / UUID-prefix parsers rejecting malformed path/CLI IDs before touching SQLite
   - **Layered configuration (`env.ts`)** using `vael:config` (`map`, optional `jsoncFile`, optional `dotenvFile`, and allowlisted `env`), with automatic `SecretValue` redaction (`"[REDACTED]"`) and `explain()` provenance — works identically on `vjs` and `vjs-lite`
   - **Built-in cryptography (`crypto.ts`)** using `vael:crypto`: `bcryptHash`/`bcryptVerify` (sync & async), `blake3DeriveKey`, and NEO1 AES-256-GCM `encrypt`/`decrypt` with row-bound AAD (`user:<id>:email`, `user:<id>:todo:<id>:note`)
   - **JWT (`jwt.ts`)** using `npm:jose` (`jose` pinned in `vael.lock`), working on both `vjs` and `vjs-lite`
2. **Go-style Todo Web App (`packages/web` -> `@vaelworks/todo-web`)** — runs on `vjs` with zero web frameworks:
   - `vael:http` (`ServeMux`, middleware, static files, cookies, zero-socket `.fetch()` testing)
   - `vael:db` (`openSqlite<AppDb>`, typed fluent query builder `from`/`insertInto`/`update`/`deleteFrom`, `db.sql` tagged templates) + `vael:db/migrate` (`up`, `down`, `plan`, `status`, and `vjs db migrate`) for SQLite persistence and versioned SQL migrations
   - `vael:template` (Go `text/template` + Sprig + `htmlEscape: true`) loading separate `.html` views from `packages/web/views/`
   - Full auth lifecycle: **register**, **sign in**, **sign out** (revokes JWT via `token_version`), and **change password** (rotates JWT and invalidates prior sessions)
3. **Companion Todo CLI (`packages/cli` -> `@vaelworks/todo-cli`)** — runs identically on **both `vjs` (V8) and `vjs-lite` (QuickJS)**:
   - Uses `node:sqlite` (`DatabaseSync`), `vael:crypto`, `vael:ansi`, `vael:fs`, `vael:os/env`, `vael:dotenv`, `vael:uuid`, and `npm:jose`
   - Reads and writes the **same encrypted SQLite database** as the web app (or talks to the web server over HTTP via `--api <url>`)
   - Includes `inspect-db` to display raw `neo1:b64:...` AES-256-GCM ciphertext stored in SQLite alongside decrypted plaintext

## Prerequisites

Install `vjs` and `vjs-lite` (see [vaeljs.com](https://vaeljs.com/getting-started/installation/)), then cache the single npm dependency (`jose`):

```sh
vjs install
```

## Database Migrations (`vjs db migrate`)

The root `vael.jsonc` configures `"db"` (`./todo.db`, `./migrations`, module `"todo"`, `managedObjects: ["users", "todos"]`), so VaelJS's built-in migration CLI works directly:

```sh
vjs db migrate status   # or: vjs tasks db:status
vjs db migrate plan     # or: vjs tasks db:plan
vjs db migrate up       # or: vjs tasks db:up
vjs db migrate down     # or: vjs tasks db:down
```

The web app also calls `up(db, MIGRATIONS_DIR, MIGRATION_OPTIONS)` from `vael:db/migrate` automatically on startup.

## Run the Web App (`vjs`)

```sh
vjs tasks web
# or directly:
APP_SECRET="change-me-in-production-32bytes!!" PORT=8080 vjs ./packages/web/main.ts
```

Open [http://127.0.0.1:8080](http://127.0.0.1:8080) to register, sign in, add todos with encrypted notes, change your password, and sign out.

### Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | HTTP bind host |
| `PORT` | `8080` | HTTP bind port |
| `DB_PATH` | `./todo.db` | Shared SQLite database file |
| `APP_SECRET` | dev default | Base secret for cookies, JWT fallback, and key derivation |
| `JWT_SECRET` | `$APP_SECRET` | HS256 JWT signing secret (min 16 bytes) |
| `DB_ENCRYPTION_KEY` | `$APP_SECRET` | Passphrase derived via BLAKE3 into a 32-byte AES-256-GCM key |
| `TODO_API_URL` | *(unset)* | Optional base URL to run the CLI in remote HTTP API mode |

## Run the Companion CLI (`vjs` or `vjs-lite`)

Works identically with `vjs` or `vjs-lite`:

```sh
# Register & create todos directly in the shared encrypted SQLite database
vjs-lite ./packages/cli/main.ts register alice password123 --email alice@example.com
vjs-lite ./packages/cli/main.ts add "Rotate prod keys" --note "Vault path: secret/prod/db"
vjs-lite ./packages/cli/main.ts list --show-notes
vjs-lite ./packages/cli/main.ts inspect-db

# Auth lifecycle
vjs-lite ./packages/cli/main.ts whoami
vjs-lite ./packages/cli/main.ts passwd password123 new-password-456
vjs-lite ./packages/cli/main.ts signout
vjs-lite ./packages/cli/main.ts signin alice new-password-456

# Or talk to the running web app over HTTP with Bearer JWT:
vjs-lite ./packages/cli/main.ts --api http://127.0.0.1:8080 signin alice new-password-456
vjs-lite ./packages/cli/main.ts --api http://127.0.0.1:8080 list --show-notes
```

## Run Tests

```sh
# Full workspace test suite on vjs (crypto, jwt, validation, cli, web)
vjs tasks test

# Shared + validation + CLI test suite on vjs-lite
vjs tasks test:lite
```

## Workspace Layout

```text
vael.jsonc                        # Workspace root ("workspaces": ["packages/*"], "db", tasks, npm:jose)
vael.lock                         # Pinned lockfile for jose
migrations/
  0001_init.up.sql                # Reversible SQL migration (users + todos tables & index)
  0001_init.down.sql
packages/
  shared/                         # @vaelworks/shared
    vael.jsonc                    # Subpath exports (./crypto, ./env, ./jwt, ./schema, ./validation)
    crypto.ts                     # vael:crypto bcrypt + BLAKE3 KDF + NEO1 AES-256-GCM
    env.ts                        # Layered vael:config (defaults < config.jsonc < .env < allowlisted env) + SecretValue redaction
    jwt.ts                        # npm:jose HS256 JWT sign & verify
    schema.ts                     # Shared SQLite schema, domain types, and AAD builders
    validation/
      index.ts                    # Barrel export
      scanner.ts                  # CharSlice code-point scanner (control, NUL, bidi, surrogate checks)
      auth.ts                     # Zero-regex username, email, and password parsers
      todo.ts                     # Todo title/note, status filter, and UUID/prefix parsers
  web/                            # @vaelworks/todo-web (vjs)
    vael.jsonc
    main.ts                       # Thin HTTP server entrypoint
    app.ts                        # ServeMux middleware, static assets, and route wiring
    context.ts                    # Shared AppContext + JWT user resolution helpers
    cookies.ts                    # Signed flash cookie & HttpOnly JWT cookie helpers
    db/
      index.ts                    # vael:db openSqlite<AppDb> + vael:db/migrate + WebStore facade
      types.ts                    # Typed AppDb / UserRow / TodoRow definitions
      users.ts                    # User repository (fluent query builder + db.sql)
      todos.ts                    # Todo repository (fluent query builder)
    routes/
      auth.ts                     # SSR routes: /register, /signin, /signout, /account/password
      todos.ts                    # SSR routes: /, /todos, /todos/{id}/toggle, /todos/{id}/delete
      api.ts                      # JSON REST API: /api/health, /api/auth/*, /api/todos/*
    views/
      index.ts                    # Loads .html gotmpl views via vael:template
      layout.html, register.html, signin.html, password.html, todos.html, todo_item.html
    public/style.css
  cli/                            # @vaelworks/todo-cli (vjs & vjs-lite)
    vael.jsonc
    main.ts                       # Thin CLI entrypoint & mode dispatcher
    args.ts                       # Argument parser & usage help
    format.ts                     # ANSI terminal formatting (vael:ansi)
    session.ts                    # Atomic JWT session file storage (vael:fs)
    store.ts                      # node:sqlite sync store sharing the same schema & encryption
    commands/
      local.ts                    # Direct SQLite command handlers
      api.ts                      # Remote HTTP API command handlers (fetch + Bearer JWT)
tests/
  config.test.ts                  # vael:config layering, allowlist & redaction tests (vjs & vjs-lite)
  crypto.test.ts                  # vael:crypto tests (vjs & vjs-lite)
  jwt.test.ts                     # npm:jose JWT tests (vjs & vjs-lite)
  validation.test.ts              # Security-by-example parser tests (vjs & vjs-lite)
  cli.test.ts                     # node:sqlite store tests (vjs & vjs-lite)
  web.test.ts                     # End-to-end SSR + JSON API tests (vjs)
```

## License

[MIT](LICENSE.md)
