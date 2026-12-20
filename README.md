# VaelJS Examples

Showcase examples demonstrating what is built into [**VaelJS**](https://github.com/vaelworks/vaeljs) (`vjs` and `vjs-lite`):

1. **Go-style Todo Web App (`web/`)** — runs on `vjs` with zero web frameworks:
   - `vael:http` (`ServeMux`, middleware, static files, cookies, zero-socket `.fetch()` testing)
   - `vael:db` (`openSqlite`) for SQLite persistence
   - `vael:template` (Go `text/template` + Sprig + `htmlEscape: true`) for server-rendered HTML views
   - `vael:crypto` (`bcryptHashAsync` / `bcryptVerifyAsync`, `blake3DeriveKey`, and NEO1 AES-256-GCM `encrypt` / `decrypt` with row-bound AAD for encrypting user emails and todo private notes at rest)
   - `npm:jose` (`jose` pinned in `vael.lock`) for HS256 JWT sessions (`HttpOnly` cookie for SSR views + `Authorization: Bearer` for `/api/*`)
   - Full auth lifecycle: **register**, **sign in**, **sign out** (revokes JWT via `token_version`), and **change password** (rotates JWT and invalidates prior sessions)
2. **Companion Todo CLI (`cli/`)** — runs identically on **both `vjs` (V8) and `vjs-lite` (QuickJS)**:
   - Uses `node:sqlite` (`DatabaseSync`), `vael:crypto`, `vael:ansi`, `vael:fs`, `vael:os/env`, `vael:dotenv`, `vael:uuid`, and `npm:jose`
   - Reads and writes the **same encrypted SQLite database** as the web app (or talks to the web server over HTTP via `--api <url>`)
   - Includes `inspect-db` to display raw `neo1:b64:...` AES-256-GCM ciphertext stored in SQLite alongside decrypted plaintext

## Prerequisites

Install `vjs` and `vjs-lite` (see [vaeljs.com](https://vaeljs.com/getting-started/installation/)), then cache the single npm dependency (`jose`):

```sh
vjs install
```

## Run the Web App (`vjs`)

```sh
vjs tasks web
# or directly:
APP_SECRET="change-me-in-production-32bytes!!" PORT=8080 vjs ./web/main.ts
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
vjs-lite ./cli/main.ts register alice password123 --email alice@example.com
vjs-lite ./cli/main.ts add "Rotate prod keys" --note "Vault path: secret/prod/db"
vjs-lite ./cli/main.ts list --show-notes
vjs-lite ./cli/main.ts inspect-db

# Auth lifecycle
vjs-lite ./cli/main.ts whoami
vjs-lite ./cli/main.ts passwd password123 new-password-456
vjs-lite ./cli/main.ts signout
vjs-lite ./cli/main.ts signin alice new-password-456

# Or talk to the running web app over HTTP with Bearer JWT:
vjs-lite ./cli/main.ts --api http://127.0.0.1:8080 signin alice new-password-456
vjs-lite ./cli/main.ts --api http://127.0.0.1:8080 list --show-notes
```

## Run Tests

```sh
# Full test suite on vjs (crypto, jwt, cli, web)
vjs tasks test

# Shared + CLI test suite on vjs-lite
vjs tasks test:lite
```

## Project Layout

```text
vael.jsonc          # Project manifest, npm:jose import map, and tasks
vael.lock           # Pinned lockfile for jose
shared/
  crypto.ts         # vael:crypto bcrypt + BLAKE3 KDF + NEO1 AES-256-GCM helpers
  env.ts            # .env loader & shared app config (vael:dotenv + vael:os/env)
  jwt.ts            # npm:jose HS256 JWT sign & verify
  schema.ts         # Shared SQLite schema, domain types, and AAD builders
  validation.ts     # Input validators (username, password, todo fields)
web/
  main.ts           # Thin HTTP server entrypoint (vael:http serve + graceful shutdown)
  app.ts            # ServeMux middleware, static assets, and route wiring
  context.ts        # Shared AppContext + JWT user resolution helpers
  cookies.ts        # Signed flash cookie & HttpOnly JWT cookie helpers
  db/
    index.ts        # vael:db openSqlite + WebStore facade
    users.ts        # User repository (register, authenticate, password change, revoke)
    todos.ts        # Todo repository (CRUD + AES-256-GCM encrypted notes)
  routes/
    auth.ts         # SSR routes: /register, /signin, /signout, /account/password
    todos.ts        # SSR routes: /, /todos, /todos/{id}/toggle, /todos/{id}/delete
    api.ts          # JSON REST API: /api/health, /api/auth/*, /api/todos/*
  views/
    index.ts        # Loads .html gotmpl views via vael:template + render helpers
    layout.html     # Base layout
    register.html   # Registration page
    signin.html     # Sign-in page
    password.html   # Change-password page
    todos.html      # Todo list page
    todo_item.html  # Todo item partial
  public/style.css  # Minimal stylesheet
cli/
  main.ts           # Thin CLI entrypoint & mode dispatcher (vjs & vjs-lite)
  args.ts           # Argument parser & usage help
  format.ts         # ANSI terminal formatting (vael:ansi)
  session.ts        # Atomic JWT session file storage (vael:fs)
  store.ts          # node:sqlite sync store sharing the same schema & encryption
  commands/
    local.ts        # Direct SQLite command handlers
    api.ts          # Remote HTTP API command handlers (fetch + Bearer JWT)
tests/
  crypto.test.ts    # vael:crypto tests (vjs & vjs-lite)
  jwt.test.ts       # npm:jose JWT tests (vjs & vjs-lite)
  cli.test.ts       # node:sqlite store tests (vjs & vjs-lite)
  web.test.ts       # End-to-end SSR + JSON API tests (vjs)
```

## License

[MIT](LICENSE.md)
