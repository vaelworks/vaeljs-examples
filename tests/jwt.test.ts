import assert from "vael:assert";
import test from "vael:test";
import { signAuthToken, verifyAuthToken } from "@vaelworks/shared/jwt";

const SECRET = "test-jwt-secret-at-least-32-bytes-long!";

test("npm:jose HS256 JWT sign & verify round-trip", async () => {
  const token = await signAuthToken(
    { sub: "user-123", username: "alice", ver: 1 },
    SECRET,
    "1h",
  );
  assert.strictEquals(token.split(".").length, 3);

  const verified = await verifyAuthToken(token, SECRET);
  assert.ok(verified !== null);
  assert.strictEquals(verified!.sub, "user-123");
  assert.strictEquals(verified!.username, "alice");
  assert.strictEquals(verified!.ver, 1);
  assert.ok(typeof verified!.exp === "number");
});

test("JWT verification rejects wrong secret or tampered token", async () => {
  const token = await signAuthToken(
    { sub: "user-123", username: "alice", ver: 1 },
    SECRET,
  );
  assert.strictEquals(
    await verifyAuthToken(token, "different-secret-at-least-32-bytes!"),
    null,
  );
  assert.strictEquals(await verifyAuthToken(`${token}tampered`, SECRET), null);
  assert.strictEquals(await verifyAuthToken(undefined, SECRET), null);
});
