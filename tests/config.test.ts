import assert from "vael:assert";
import { mkdtempSync, rmSync, writeTextFileSync } from "vael:fs";
import { join } from "vael:path";
import test from "vael:test";
import { loadAppConfig } from "@vaelworks/shared/env";

test("vael:config layers defaults < config.jsonc < .env < allowlisted env < CLI overrides with secret redaction", () => {
  const tmpDir = mkdtempSync({ prefix: "vael-cfg-test-" });
  try {
    writeTextFileSync(
      join(tmpDir, "config.jsonc"),
      `{
        // JSONC comments are supported natively
        "HOST": "0.0.0.0",
        "PORT": "9000"
      }`,
    );
    writeTextFileSync(
      join(tmpDir, ".env"),
      "PORT=9100\nAPP_SECRET=dotenv-super-secret-value-12345\n",
    );

    const cfg = loadAppConfig(tmpDir, {
      vars: {
        PORT: "9200",
        UNLISTED_SECRET: "should-not-be-read",
      },
      dbPath: join(tmpDir, "override.db"),
    });

    // Precedence verified
    assert.strictEquals(cfg.host, "0.0.0.0");
    assert.strictEquals(cfg.port, 9200);
    assert.strictEquals(cfg.dbPath, join(tmpDir, "override.db"));
    assert.strictEquals(cfg.appSecret, "dotenv-super-secret-value-12345");

    // Provenance via explain()
    assert.strictEquals(cfg.snapshot.explain("HOST").origin, "config.jsonc");
    assert.strictEquals(cfg.snapshot.explain("PORT").origin, "process-env");
    assert.strictEquals(cfg.snapshot.explain("DB_PATH").origin, "cli-overrides");

    // Secret redaction: String() and JSON.stringify() never leak the secret
    const secretHandle = cfg.snapshot.getSecret("APP_SECRET");
    assert.ok(secretHandle !== undefined);
    assert.strictEquals(String(secretHandle), "[REDACTED]");
    assert.strictEquals(JSON.stringify(secretHandle), '"[REDACTED]"');
    assert.strictEquals(secretHandle!.expose(), "dotenv-super-secret-value-12345");

    // Non-allowlisted env var was never ingested
    assert.strictEquals(cfg.snapshot.tryGet("UNLISTED_SECRET", "absent"), "absent");
  } finally {
    rmSync(tmpDir, { recursive: true });
  }
});
