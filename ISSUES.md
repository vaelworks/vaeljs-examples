# Known Issues & Improvements

Tracking list of gaps, security hardenings, and VaelJS runtime friction points discovered while building `vaeljs-examples`.

## Security & Hardening (`vaeljs-examples`)

- [ ] **CSRF tokens on SSR HTML forms**: Currently `POST` routes (`/todos`, `/account/password`, `/signout`, `/todos/{id}/*`) rely on `SameSite=Lax` cookies only. Add HMAC-signed CSRF tokens (via `vael:crypto`) rendered into the gotmpl forms and verified in middleware.
- [ ] **Auth rate limiting with `vael:resilience`**: Add `RateLimiter` from `vael:resilience` on `/signin`, `/register`, and `/api/auth/*` to demonstrate built-in brute-force protection.
- [ ] **Restrictive file permissions (`0600`) on CLI session file**: `packages/cli/session.ts` writes `.vael-todo-session.json` atomically via `vael:fs` `writeFileAtomicSync`, but does not yet set `0o600` mode on POSIX (`chmodSync`).
- [ ] **Hidden password prompts in CLI**: `register`, `signin`, and `passwd` currently take passwords as positional CLI arguments (which appear in shell history and process listings). Support reading passwords from stdin / TTY via `vael:stdio` when omitted.
- [ ] **Warn when falling back to `DEFAULT_DEV_SECRET`**: `packages/shared/env.ts` silently falls back to a hardcoded dev secret if `APP_SECRET` is unset. Emit a clear startup warning (and allow a `NODE_ENV=production` / `APP_ENV=production` fail-closed guard).
- [x] **Least-privilege `vael.jsonc` `permissions` block**: Added a scoped root block (`fs` tree for sources/views/`todo.db`, `npm-tree` read for cached `jose`, `env` read for the eight app keys, loopback `net`, minimal `sys` reads; denies for `run`, `ffi`, and writes under `tree:./migrations`). Member manifests declare no block and cannot widen the root ceiling. Verified live on `0.0.0-alpha.28`: flag-free lite runs (validation/jwt/crypto/config tests, CLI `help`) pass under the block alone.
- [ ] **DB-backed tasks need `--only-explicit --allow-all` (runtime constraint)**: File-backed SQLite fails closed in scoped mode on both engines and only opens on the sealed unconditional `--allow-all` fast path; any explicit manifest layer (allow or deny entries) destroys that fast path by becoming a narrower ceiling. The `web`, `cli`, `cli:lite`, `test`, and `test:lite` tasks therefore carry `--only-explicit --allow-all` for this trusted demo. Track upstream: scoped file-SQLite grants (a confined SQLite VFS) would let the manifest block alone run every task.

## Built-in Feature Coverage & Architecture

- [x] **SQL migrations via `vael:db/migrate`**: Added `migrations/0001_init.{up,down}.sql`, `"db"` config in `vael.jsonc`, `vael:db/migrate` startup integration, and `vjs db migrate` tasks.
- [ ] **Structured logging via `vael:log`**: Replace `console.log` in `packages/web/main.ts` with `vael:log` (demonstrating built-in secret redaction and structured request logging).
- [ ] **Use `node:util` `parseArgs` (or a `vael:*` arg parser when available)** instead of the custom flag loop in `packages/cli/args.ts`, and add unit tests for CLI argument parsing and `--api` mode.
- [ ] **GitHub Actions CI**: Add `.github/workflows/ci.yml` to install `vjs` and `vjs-lite` and run `vjs tasks test` and `vjs tasks test:lite` on every push/PR.
- [ ] **Duplicated SQL queries between `web` and `cli`**: `packages/web/db/{users,todos}.ts` uses async `vael:db`, while `packages/cli/store.ts` uses sync `node:sqlite` so it runs on default `vjs-lite`. Consolidate shared SQL query strings in `packages/shared/schema.ts` to avoid drift.

## VaelJS Runtime / DX Notes Observed

- **`vael:fs` naming**: `existsSync` is not exported (use `isFileSync` / `isDirSync` / `statSync`). Worth highlighting in migration guides for Node/Deno users.
- **`vael:http` header API**: `req.headers` is a plain `Readonly<Record<string, string>>` (use `req.header(name)` and `res.headerValues(name)`), rather than a WinterCG `Headers` object (`req.headers.get` throws `TypeError`).
- **`vael:db` on `vjs-lite`**: `vael:db` is opt-in on `vjs-lite`, so cross-engine (`vjs` + `vjs-lite`) SQLite apps currently use `node:sqlite` for the `vjs-lite` side.
- **`vael:chars` `isControl` and tabs**: `isControl(0x09)` (`\t`) is `true` (ASCII C0 control), which is spec-accurate — single-line text parsers should explicitly decide whether to allow or reject `\t`.
- **`vael:config` `dotenvFile` vs `env` options**: `env()` supports `case: "lower" | "upper"`, while `dotenvFile()` rejects `case` (`unknown option 'case'`) and preserves key casing verbatim. Supporting `case` on `dotenvFile()` would make combining `.env` with lowercase JSON/TOML/YAML configs smoother.
