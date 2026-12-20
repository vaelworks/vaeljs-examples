import assert from "vael:assert";
import { mkdtempSync, rmSync } from "vael:fs";
import { join } from "vael:path";
import test from "vael:test";
import { deriveEncryptionKey, ENCRYPTED_PREFIX } from "@vaelworks/shared/crypto";
import { CliStore } from "@vaelworks/todo-cli/store";

test("CliStore (node:sqlite) auth, encrypted notes, password change, and token revocation", () => {
  const tmpDir = mkdtempSync({ prefix: "vael-cli-test-" });
  const dbPath = join(tmpDir, "todo.db");
  const key = deriveEncryptionKey("cli-test-encryption-secret");

  const store = new CliStore({ dbPath, encryptionKey: key, bcryptCost: 4 });
  try {
    // Register with encrypted email
    const alice = store.registerUser("alice", "password123", "alice@example.com");
    assert.ok(alice !== null);
    assert.strictEquals(alice!.username, "alice");
    assert.strictEquals(alice!.email, "alice@example.com");
    assert.strictEquals(alice!.tokenVersion, 1);

    // Duplicate registration rejected
    assert.strictEquals(store.registerUser("alice", "otherpass123"), null);

    // Raw DB email is encrypted, not plaintext
    const rawUser = store.db
      .prepare("SELECT encrypted_email FROM users WHERE id = ?")
      .get(alice!.id);
    assert.ok(String(rawUser?.encrypted_email).startsWith(ENCRYPTED_PREFIX));
    assert.ok(!String(rawUser?.encrypted_email).includes("alice@example.com"));

    // Authenticate
    assert.ok(store.authenticateUser("alice", "password123") !== null);
    assert.strictEquals(store.authenticateUser("alice", "wrongpass"), null);

    // Create todos with encrypted note
    const todo = store.createTodo(
      alice!.id,
      "Rotate DB credentials",
      "Use vault path secret/prod/db",
    );
    assert.strictEquals(todo.title, "Rotate DB credentials");
    assert.strictEquals(todo.note, "Use vault path secret/prod/db");
    assert.strictEquals(todo.done, false);

    // Inspect raw DB row to confirm encryption at rest
    const inspected = store.inspectEncryptedTodos(alice!.id);
    assert.strictEquals(inspected.length, 1);
    assert.ok(inspected[0]!.encryptedNote!.startsWith(ENCRYPTED_PREFIX));
    assert.ok(!inspected[0]!.encryptedNote!.includes("vault path"));
    assert.strictEquals(inspected[0]!.decryptedNote, "Use vault path secret/prod/db");

    // Toggle & filter
    const toggled = store.toggleTodo(alice!.id, todo.id);
    assert.strictEquals(toggled?.done, true);
    assert.strictEquals(store.listTodos(alice!.id, "done").length, 1);
    assert.strictEquals(store.listTodos(alice!.id, "open").length, 0);

    // Change password increments token_version and invalidates old password
    const updated = store.changePassword(alice!.id, "password123", "new-password-456");
    assert.ok(updated !== null);
    assert.strictEquals(updated!.tokenVersion, 2);
    assert.strictEquals(store.authenticateUser("alice", "password123"), null);
    assert.ok(store.authenticateUser("alice", "new-password-456") !== null);

    // Signout revokes tokens
    const nextVer = store.revokeUserTokens(alice!.id);
    assert.strictEquals(nextVer, 3);

    // Delete todo
    assert.strictEquals(store.deleteTodo(alice!.id, todo.id), true);
    assert.strictEquals(store.listTodos(alice!.id, "all").length, 0);
  } finally {
    store.close();
    rmSync(tmpDir, { recursive: true });
  }
});
