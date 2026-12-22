# VaelJS Examples

A VaelJS workspace (`vael.jsonc` `workspaces: ["packages/*"]`) with a shared library, a Go-style todo web app on `vjs`, and a companion CLI that runs on both `vjs` and `vjs-lite`.

[![Neotales](https://github.com/neotales/brand/raw/main/assets/logo.png)](https://github.com/vaelworks/vaeljs-examples)

> **Demo only, not production auth hardening.** Passwords are passed as CLI arguments (visible in shell history and process listings), `APP_SECRET` falls back to a hardcoded dev secret when unset, SSR forms rely on `SameSite=Lax` cookies with no CSRF tokens, and the CLI session file is not yet written `0600`. See [ISSUES.md](ISSUES.md) for the full list.

## Quick start

Install `vjs` and `vjs-lite` (see [vaeljs.com](https://vaeljs.com/getting-started/installation/)), then cache the single npm dependency (`jose`) and create the database:

```sh
vjs install
vjs tasks db:up
vjs tasks web
```

Open [http://127.0.0.1:8080](http://127.0.0.1:8080), register an account, and add a todo. The web app also runs migrations on startup, so `db:up` is optional if you only run the app.

## What you can do ✨

**Parse input without regex.** The shared validation library (`packages/shared/validation`) scans code points with `vael:chars`, `vael:slices`, and `vael:strings`: NUL bytes, control chars (CRLF/log injection), lone surrogates, and Trojan Source bidirectional overrides are rejected. Usernames are ASCII-normalized with reserved names blocked, emails are parsed zero-copy from a `CharSlice`, and passwords enforce bcrypt's 72-byte ceiling so they are never silently truncated.

**Load config in layers, with secrets redacted.** `packages/shared/env.ts` builds a `vael:config` snapshot (defaults < `config.jsonc` < `.env` < allowlisted env < CLI overrides). `APP_SECRET`, `JWT_SECRET`, and `DB_ENCRYPTION_KEY` come back as `SecretValue` handles that stringify as `"[REDACTED]"`, and `explain()` reports where each value came from. The same file runs on `vjs` and `vjs-lite`.

**Encrypt fields at rest.** `packages/shared/crypto.ts` (`vael:crypto`) provides bcrypt hash/verify, BLAKE3 key derivation, and NEO1 AES-256-GCM with row-bound AAD (`user:<id>:email`, `user:<id>:todo:<id>:note`), so a leaked database row does not decrypt under a different row.
JWT signing uses `npm:jose` (`jose` pinned in `vael.lock`) on both engines.

**Run a web app with no framework.** `packages/web` uses `vael:http` (`ServeMux`, middleware, cookies, zero-socket `.fetch()` tests), `vael:db` with a typed query builder plus `vael:db/migrate`, and `vael:template` (Go `text/template` + Sprig, `htmlEscape: true`) over separate `.html` views. Register, sign in, sign out (revokes the JWT via `token_version`), and change password (rotates the JWT and invalidates prior sessions) all work over SSR pages and a JSON API (`/api/health`, `/api/auth/*`, `/api/todos/*`).

**Use one CLI on both engines.** `packages/cli` runs identically on `vjs` and `vjs-lite`, reads and writes the same encrypted SQLite database as the web app (`node:sqlite`), or talks to a running server over HTTP with `--api <url>`. `inspect-db` shows the raw `neo1:b64:...` ciphertext next to the decrypted plaintext.

```sh
vjs tasks cli -- register alice password123 --email alice@example.com
vjs tasks cli -- add "Rotate prod keys" --note "Vault path: secret/prod/db"
vjs tasks cli -- list --show-notes
vjs tasks cli -- inspect-db
vjs tasks cli -- whoami
vjs tasks cli -- passwd password123 new-password-456
vjs tasks cli -- signout
vjs tasks cli -- signin alice new-password-456
vjs tasks cli:lite -- whoami
```

The `help` subcommand prints usage (`vjs tasks cli -- help`). Remember the demo caveat above: `register alice password123` puts the password in shell history and the process list.

## Database migrations

The root `vael.jsonc` configures `"db"` (`./todo.db`, `./migrations`, module `"todo"`, `managedObjects: ["users", "todos"]`), so the built-in migration CLI works directly:

```sh
vjs db migrate status   # or: vjs tasks db:status
vjs db migrate plan     # or: vjs tasks db:plan
vjs db migrate up       # or: vjs tasks db:up
vjs db migrate down     # or: vjs tasks db:down
```

The web app also calls `up(db, MIGRATIONS_DIR, MIGRATION_OPTIONS)` from `vael:db/migrate` automatically on startup.

## Permissions

Both runtimes are deny-by-default. This workspace declares one scoped `permissions` block in the root `vael.jsonc`. It grants only what the examples touch:

- `fs` read/list/metadata/write/remove/link under `tree:./` (sources, views, `todo.db`, the CLI session file), plus `fs` read on the cached `jose` package (`npm-tree:registry.npmjs.org/jose`)
- `env` read for the eight app keys (`HOST`, `PORT`, `DB_PATH`, `TODO_SESSION_FILE`, `TODO_API_URL`, `APP_SECRET`, `JWT_SECRET`, `DB_ENCRYPTION_KEY`)
- `net` listen/accept and connect on loopback (`127.0.0.1`, `localhost`, DNS for `localhost`), for the web server and the CLI `--api` mode
- `sys` read for `resource:dirs`, `resource:cwd`, and `resource:process-args`
- Denies that always win: the `run` and `ffi` domains, and `fs` write/remove/link under `tree:./migrations` (migrations are readable at runtime, never mutated)

Member manifests (`packages/*/vael.jsonc`) declare no block, so they cannot widen the root ceiling. Deny rules in any layer veto matching allows from every layer.

One runtime constraint shapes the tasks. File-backed SQLite fails closed in scoped (checked) mode on both engines and only opens on the sealed unconditional `--allow-all` fast path; any explicit manifest allow or deny entry forms a narrower layer that destroys that fast path (verified live on `0.0.0-alpha.28`). The DB-backed tasks therefore carry `--only-explicit --allow-all` inside the task command, which ignores the manifest layers for those runs:

```jsonc
"web": "vjs --only-explicit --allow-all ./packages/web/main.ts",
"cli": "vjs --only-explicit --allow-all ./packages/cli/main.ts",
"test": "vjs test --only-explicit --allow-all \"tests/*.test.ts\""
```

Plain runs with no flags still work for everything that does not open a database file, for example the lite test files that steer clear of `vael:db`:

```sh
vjs-lite test tests/validation.test.ts tests/jwt.test.ts tests/crypto.test.ts tests/config.test.ts
vjs-lite ./packages/cli/main.ts help
```

Use the task forms (`vjs tasks web`, `vjs tasks cli -- ...`) for anything that touches `todo.db`. They are the pasteable path and work out of the box.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | HTTP bind host (the scoped manifest grants loopback only) |
| `PORT` | `8080` | HTTP bind port |
| `DB_PATH` | `./todo.db` | Shared SQLite database file |
| `APP_SECRET` | dev default | Base secret for cookies, JWT fallback, and key derivation |
| `JWT_SECRET` | `$APP_SECRET` | HS256 JWT signing secret (min 16 bytes) |
| `DB_ENCRYPTION_KEY` | `$APP_SECRET` | Passphrase derived via BLAKE3 into a 32-byte AES-256-GCM key |
| `TODO_API_URL` | *(unset)* | Optional base URL to run the CLI in remote HTTP API mode |

## Run the tests

```sh
vjs tasks test        # full suite on vjs: crypto, jwt, validation, cli, web (6 files, 14 tests)
vjs tasks test:lite   # shared + validation + CLI suite on vjs-lite (5 files, 11 tests)
```

## Workspace layout

```text
vael.jsonc                        # Workspace root: workspaces, db, permissions, tasks, npm:jose
vael.lock                         # Pinned lockfile for jose
migrations/
  0001_init.up.sql                # Reversible SQL migration (users + todos tables & index)
  0001_init.down.sql
packages/
  shared/                         # @vaelworks/shared
    vael.jsonc                    # Subpath exports (./crypto, ./env, ./jwt, ./schema, ./validation)
    crypto.ts                     # vael:crypto bcrypt + BLAKE3 KDF + NEO1 AES-256-GCM
    env.ts                        # Layered vael:config + SecretValue redaction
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

## Licence

[MIT](LICENSE.md)
