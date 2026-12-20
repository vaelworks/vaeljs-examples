import assert from "vael:assert";
import test from "vael:test";
import {
  createRandomKey,
  decryptField,
  deriveEncryptionKey,
  ENCRYPTED_PREFIX,
  encryptField,
  hashPasswordAsync,
  hashPasswordSync,
  verifyPasswordAsync,
  verifyPasswordSync,
} from "@vaelworks/shared/crypto";

test("encryptField / decryptField round-trips with NEO1 AES-256-GCM and AAD", () => {
  const key = deriveEncryptionKey("test-passphrase-for-vaeljs-examples");
  const plaintext = "Top-secret todo note: rotate keys on Friday";
  const aad = "user:u1:todo:t1:note";

  const stored = encryptField(key, plaintext, aad);
  assert.ok(stored.startsWith(ENCRYPTED_PREFIX));
  assert.ok(!stored.includes("rotate keys"));

  // Random nonce makes each ciphertext unique
  const stored2 = encryptField(key, plaintext, aad);
  assert.notStrictEquals(stored, stored2);

  assert.strictEquals(decryptField(key, stored, aad), plaintext);
  assert.strictEquals(decryptField(key, stored2, aad), plaintext);

  // Wrong AAD must fail authentication
  assert.throws(() => decryptField(key, stored, "user:u2:todo:t1:note"));

  // Wrong key must fail authentication
  assert.throws(() => decryptField(createRandomKey(), stored, aad));
});

test("bcrypt sync and async password hashing & verification", async () => {
  const syncHash = hashPasswordSync("correct-horse-battery", 4);
  assert.ok(syncHash.startsWith("$2b$"));
  assert.strictEquals(verifyPasswordSync("correct-horse-battery", syncHash), true);
  assert.strictEquals(verifyPasswordSync("wrong-password", syncHash), false);

  const asyncHash = await hashPasswordAsync("another-secret-pw", 4);
  assert.ok(asyncHash.startsWith("$2b$"));
  assert.strictEquals(await verifyPasswordAsync("another-secret-pw", asyncHash), true);
  assert.strictEquals(await verifyPasswordAsync("wrong-password", asyncHash), false);
});
