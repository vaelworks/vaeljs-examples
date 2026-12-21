import assert from "vael:assert";
import { openSqlite } from "vael:db";
import { down, plan, status, up } from "vael:db/migrate";
import type { LogEntry } from "vael:http";
import { dirname, join } from "vael:path";
import test from "vael:test";
import { fileURLToPath } from "node:url";
import { deriveEncryptionKey, ENCRYPTED_PREFIX } from "@vaelworks/shared/crypto";
import type { Todo, User } from "@vaelworks/shared/schema";
import { createApp } from "@vaelworks/todo-web";
import {
  MIGRATION_OPTIONS,
  MIGRATIONS_DIR,
  openAppDb,
  WebStore,
} from "@vaelworks/todo-web/db";

const HERE = dirname(fileURLToPath(import.meta.url));
const STATIC_DIR = join(dirname(HERE), "packages", "web", "public");
const JWT_SECRET = "test-web-jwt-secret-at-least-32-bytes!";
const ENC_KEY = deriveEncryptionKey("test-web-encryption-key-secret");

async function setupApp() {
  const db = await openAppDb(":memory:");
  const store = new WebStore({ db, encryptionKey: ENC_KEY, bcryptCost: 4 });
  const logs: LogEntry[] = [];
  const app = createApp({
    store,
    staticDir: STATIC_DIR,
    jwtSecret: JWT_SECRET,
    logSink: (entry) => logs.push(entry),
    onError: (err) => console.error("UNHANDLED_APP_ERROR:", err),
  });
  return { db, store, app, logs };
}

function cookieHeaderFromSetCookies(res: { headerValues(name: string): string[] }): string {
  return res
    .headerValues("set-cookie")
    .map((value) => value.split(";")[0]?.trim() ?? "")
    .filter((pair) => pair.length > 0)
    .join("; ");
}

test("vael:db/migrate lifecycle: status -> plan -> up -> down -> up", async () => {
  const db = await openSqlite(":memory:");
  try {
    const before = await status(db, MIGRATIONS_DIR, MIGRATION_OPTIONS);
    assert.strictEquals(before.applied.length, 0);
    assert.strictEquals(before.pending.length, 1);

    const dryRun = await plan(db, MIGRATIONS_DIR, MIGRATION_OPTIONS);
    assert.strictEquals(dryRun.steps.length, 1);

    const applied = await up(db, MIGRATIONS_DIR, MIGRATION_OPTIONS);
    assert.strictEquals(applied.applied.length, 1);

    const afterUp = await status(db, MIGRATIONS_DIR, MIGRATION_OPTIONS);
    assert.strictEquals(afterUp.applied.length, 1);
    assert.strictEquals(afterUp.pending.length, 0);

    const rolledBack = await down(db, MIGRATIONS_DIR, MIGRATION_OPTIONS);
    assert.strictEquals(rolledBack.direction, "down");
    assert.strictEquals(rolledBack.applied.length, 1);
    assert.strictEquals(rolledBack.currentVersion, null);

    const afterDown = await status(db, MIGRATIONS_DIR, MIGRATION_OPTIONS);
    assert.strictEquals(afterDown.applied.length, 0);
    assert.strictEquals(afterDown.pending.length, 1);
  } finally {
    await db.close();
  }
});

test("SSR flow: register, create todo with encrypted note, change password, sign out", async () => {
  const { db, app } = await setupApp();
  try {
    // Unauthenticated GET / redirects to /signin
    const unauth = await app.router.fetch("/");
    assert.strictEquals(unauth.status, 303);
    assert.strictEquals(unauth.header("location"), "/signin");

    // Register via HTML form
    const regRes = await app.router.fetch("/register", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "username=alice&email=alice%40example.com&password=password123",
    });
    assert.strictEquals(regRes.status, 303, `body=${regRes.text()}`);
    assert.strictEquals(regRes.header("location"), "/");
    const authCookie = cookieHeaderFromSetCookies(regRes);
    assert.ok(authCookie.includes("vael_jwt="));

    // Create a todo with a secret note and XSS payload in title
    const createRes = await app.router.fetch("/todos", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        cookie: authCookie,
      },
      body: "title=Ship+%3Cscript%3Ealert(1)%3C%2Fscript%3E&note=Secret+launch+code+9912",
    });
    assert.strictEquals(createRes.status, 303);

    // Home page renders decrypted note and HTML-escapes the XSS payload
    const homeRes = await app.router.fetch("/", {
      headers: { cookie: authCookie },
    });
    assert.strictEquals(homeRes.status, 200);
    const body = homeRes.text();
    assert.ok(body.includes("alice"));
    assert.ok(body.includes("Secret launch code 9912"));
    assert.ok(!body.includes("<script>alert(1)</script>"));
    assert.ok(body.includes("&lt;script&gt;"));

    // Confirm SQLite actually stores ciphertext (not plaintext)
    const rawTodo = await db.queryOne("SELECT encrypted_note FROM todos LIMIT 1");
    assert.ok(String(rawTodo?.encrypted_note).startsWith(ENCRYPTED_PREFIX));
    assert.ok(!String(rawTodo?.encrypted_note).includes("9912"));

    // Change password via form -> rotates JWT and invalidates old cookie
    const pwRes = await app.router.fetch("/account/password", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        cookie: authCookie,
      },
      body: "current_password=password123&new_password=new-strong-password",
    });
    assert.strictEquals(pwRes.status, 303);
    const rotatedCookie = cookieHeaderFromSetCookies(pwRes);
    assert.ok(rotatedCookie.includes("vael_jwt="));

    // Old JWT cookie is now rejected
    const staleRes = await app.router.fetch("/", {
      headers: { cookie: authCookie },
    });
    assert.strictEquals(staleRes.status, 303);
    assert.strictEquals(staleRes.header("location"), "/signin");

    // New JWT cookie works
    const freshRes = await app.router.fetch("/", {
      headers: { cookie: rotatedCookie },
    });
    assert.strictEquals(freshRes.status, 200);

    // Sign out clears cookie and revokes JWT
    const outRes = await app.router.fetch("/signout", {
      method: "POST",
      headers: { cookie: rotatedCookie },
    });
    assert.strictEquals(outRes.status, 303);
    assert.strictEquals(outRes.header("location"), "/signin");

    // Reusing the signed-out JWT is rejected
    const afterOutRes = await app.router.fetch("/", {
      headers: { cookie: rotatedCookie },
    });
    assert.strictEquals(afterOutRes.status, 303);
    assert.strictEquals(afterOutRes.header("location"), "/signin");
  } finally {
    await db.close();
  }
});

test("JSON API: Bearer JWT auth, CRUD todos, change-password, and signout revocation", async () => {
  const { db, app } = await setupApp();
  try {
    // Health endpoint is public
    const health = await app.router.fetch("/api/health");
    assert.strictEquals(health.status, 200);
    assert.strictEquals(health.json<{ ok: boolean }>().ok, true);

    // Register via API
    const reg = await app.router.fetch("/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        username: "bob",
        password: "bob-password-1",
        email: "bob@example.com",
      }),
    });
    assert.strictEquals(reg.status, 201, `body=${reg.text()}`);
    const { user, token } = reg.json<{ user: User; token: string }>();
    assert.strictEquals(user.username, "bob");
    assert.strictEquals(user.email, "bob@example.com");
    assert.strictEquals(token.split(".").length, 3);

    // Create, list, patch, delete todo with Bearer JWT
    const created = await app.router.fetch("/api/todos", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        title: "Buy coffee",
        note: "Single origin Ethiopian",
      }),
    });
    assert.strictEquals(created.status, 201);
    const todo = created.json<Todo>();
    assert.strictEquals(todo.note, "Single origin Ethiopian");

    const patched = await app.router.fetch(`/api/todos/${todo.id}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ done: true }),
    });
    assert.strictEquals(patched.status, 200);
    assert.strictEquals(patched.json<Todo>().done, true);

    const listed = await app.router.fetch("/api/todos?status=done", {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.strictEquals(listed.status, 200);
    assert.strictEquals(listed.json<{ count: number }>().count, 1);

    // Change password invalidates previous Bearer token
    const pw = await app.router.fetch("/api/auth/change-password", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        currentPassword: "bob-password-1",
        newPassword: "bob-password-2",
      }),
    });
    assert.strictEquals(pw.status, 200);
    const nextToken = pw.json<{ token: string }>().token;

    const oldMe = await app.router.fetch("/api/auth/me", {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.strictEquals(oldMe.status, 401);

    const newMe = await app.router.fetch("/api/auth/me", {
      headers: { authorization: `Bearer ${nextToken}` },
    });
    assert.strictEquals(newMe.status, 200);

    // Sign out revokes the new token
    const signout = await app.router.fetch("/api/auth/signout", {
      method: "POST",
      headers: { authorization: `Bearer ${nextToken}` },
    });
    assert.strictEquals(signout.status, 200);

    const revokedMe = await app.router.fetch("/api/auth/me", {
      headers: { authorization: `Bearer ${nextToken}` },
    });
    assert.strictEquals(revokedMe.status, 401);

    // Sign in again with new password works
    const signin = await app.router.fetch("/api/auth/signin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        username: "bob",
        password: "bob-password-2",
      }),
    });
    assert.strictEquals(signin.status, 200);
    const freshToken = signin.json<{ token: string }>().token;
    assert.ok(freshToken.length > 0);

    // Malformed UUID path parameter is rejected with 400 before hitting SQLite
    const badId = await app.router.fetch("/api/todos/not-a-valid-uuid", {
      method: "DELETE",
      headers: { authorization: `Bearer ${freshToken}` },
    });
    assert.strictEquals(badId.status, 400);

    // Bidi spoofing character in todo title is rejected with 400
    const badTitle = await app.router.fetch("/api/todos", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${freshToken}`,
      },
      body: JSON.stringify({ title: "Spoofed \u202e title" }),
    });
    assert.strictEquals(badTitle.status, 400);
  } finally {
    await db.close();
  }
});
