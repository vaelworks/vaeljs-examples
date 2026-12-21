import type { Database } from "vael:db";
import { v7 } from "vael:uuid";
import {
  decryptField,
  encryptField,
  hashPasswordAsync,
  verifyPasswordAsync,
} from "@vaelworks/shared/crypto";
import {
  type User,
  userEmailAad,
  type UserWithHash,
} from "@vaelworks/shared/schema";
import type { AppDb, UserRow } from "./types.ts";

function rowToUserWithHash(row: UserRow, encryptionKey: Uint8Array): UserWithHash {
  return {
    id: String(row.id),
    username: String(row.username),
    passwordHash: String(row.password_hash),
    email: row.encrypted_email
      ? decryptField(encryptionKey, String(row.encrypted_email), userEmailAad(String(row.id)))
      : null,
    tokenVersion: Number(row.token_version),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function stripPasswordHash(user: UserWithHash): User {
  const { passwordHash: _ignored, ...safe } = user;
  return safe;
}

/** Async user repository using `vael:db`'s typed fluent query builder + `vael:crypto`. */
export class UserRepository {
  readonly db: Database<AppDb>;
  readonly encryptionKey: Uint8Array;
  readonly bcryptCost: number;

  constructor(db: Database<AppDb>, encryptionKey: Uint8Array, bcryptCost: number) {
    this.db = db;
    this.encryptionKey = encryptionKey;
    this.bcryptCost = bcryptCost;
  }

  async findById(id: string): Promise<User | null> {
    const row = await this.db
      .from("users")
      .select(
        "id",
        "username",
        "password_hash",
        "encrypted_email",
        "token_version",
        "created_at",
        "updated_at",
      )
      .where("id", id)
      .first();
    return row ? stripPasswordHash(rowToUserWithHash(row, this.encryptionKey)) : null;
  }

  async findByUsername(username: string): Promise<UserWithHash | null> {
    const row = await this.db
      .from("users")
      .select(
        "id",
        "username",
        "password_hash",
        "encrypted_email",
        "token_version",
        "created_at",
        "updated_at",
      )
      .where("username", username)
      .first();
    return row ? rowToUserWithHash(row, this.encryptionKey) : null;
  }

  async register(
    username: string,
    password: string,
    email?: string | null,
  ): Promise<User | null> {
    if (await this.findByUsername(username)) {
      return null;
    }

    const id = v7();
    const now = new Date().toISOString();
    const passwordHash = await hashPasswordAsync(password, this.bcryptCost);
    const cleanEmail = email && email.trim() !== "" ? email.trim() : null;
    const encryptedEmail = cleanEmail
      ? encryptField(this.encryptionKey, cleanEmail, userEmailAad(id))
      : null;

    await this.db
      .insertInto("users")
      .values({
        id,
        username,
        password_hash: passwordHash,
        encrypted_email: encryptedEmail,
        token_version: 1,
        created_at: now,
        updated_at: now,
      })
      .execute();

    return {
      id,
      username,
      email: cleanEmail,
      tokenVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
  }

  async authenticate(username: string, password: string): Promise<User | null> {
    const user = await this.findByUsername(username);
    if (!user) {
      return null;
    }
    const ok = await verifyPasswordAsync(password, user.passwordHash);
    return ok ? stripPasswordHash(user) : null;
  }

  /** Increment `token_version` atomically via `db.sql` tagged template to revoke all prior JWTs. */
  async revokeTokens(userId: string): Promise<number | null> {
    const now = new Date().toISOString();
    const row = await this.db.sql<{ token_version: number }>`
      UPDATE users
         SET token_version = token_version + 1,
             updated_at = ${now}
       WHERE id = ${userId}
      RETURNING token_version
    `.first();
    return row ? Number(row.token_version) : null;
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<User | null> {
    const row = await this.db
      .from("users")
      .select(
        "id",
        "username",
        "password_hash",
        "encrypted_email",
        "token_version",
        "created_at",
        "updated_at",
      )
      .where("id", userId)
      .first();
    if (!row) {
      return null;
    }
    const existing = rowToUserWithHash(row, this.encryptionKey);
    if (!(await verifyPasswordAsync(currentPassword, existing.passwordHash))) {
      return null;
    }

    const nextHash = await hashPasswordAsync(newPassword, this.bcryptCost);
    const nextVersion = existing.tokenVersion + 1;
    const now = new Date().toISOString();

    await this.db
      .update("users")
      .set("password_hash", nextHash)
      .set("token_version", nextVersion)
      .set("updated_at", now)
      .where("id", userId)
      .execute();

    return {
      id: existing.id,
      username: existing.username,
      email: existing.email,
      tokenVersion: nextVersion,
      createdAt: existing.createdAt,
      updatedAt: now,
    };
  }
}
