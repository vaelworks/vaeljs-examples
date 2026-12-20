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

function rowToUserWithHash(
  row: Record<string, unknown>,
  encryptionKey: Uint8Array,
): UserWithHash {
  const id = String(row.id);
  const encryptedEmail =
    row.encrypted_email === null || row.encrypted_email === undefined
      ? null
      : String(row.encrypted_email);
  return {
    id,
    username: String(row.username),
    passwordHash: String(row.password_hash),
    email: encryptedEmail
      ? decryptField(encryptionKey, encryptedEmail, userEmailAad(id))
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

/** Async user repository backed by `vael:db` + `vael:crypto`. */
export class UserRepository {
  readonly db: Database;
  readonly encryptionKey: Uint8Array;
  readonly bcryptCost: number;

  constructor(db: Database, encryptionKey: Uint8Array, bcryptCost: number) {
    this.db = db;
    this.encryptionKey = encryptionKey;
    this.bcryptCost = bcryptCost;
  }

  async findById(id: string): Promise<User | null> {
    const row = await this.db.queryOne(
      "SELECT id, username, password_hash, encrypted_email, token_version, created_at, updated_at FROM users WHERE id = ?",
      [id],
    );
    return row ? stripPasswordHash(rowToUserWithHash(row, this.encryptionKey)) : null;
  }

  async findByUsername(username: string): Promise<UserWithHash | null> {
    const row = await this.db.queryOne(
      "SELECT id, username, password_hash, encrypted_email, token_version, created_at, updated_at FROM users WHERE username = ?",
      [username],
    );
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

    await this.db.execute(
      `INSERT INTO users (id, username, password_hash, encrypted_email, token_version, created_at, updated_at)
       VALUES (@id, @username, @password_hash, @encrypted_email, 1, @created_at, @updated_at)`,
      {
        id,
        username,
        password_hash: passwordHash,
        encrypted_email: encryptedEmail,
        created_at: now,
        updated_at: now,
      },
    );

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

  /** Increment `token_version` to immediately invalidate all prior JWTs. */
  async revokeTokens(userId: string): Promise<number | null> {
    const now = new Date().toISOString();
    const res = await this.db.execute(
      "UPDATE users SET token_version = token_version + 1, updated_at = @updated_at WHERE id = @id",
      { id: userId, updated_at: now },
    );
    if (res.rowsAffected === 0) {
      return null;
    }
    const row = await this.db.queryOne(
      "SELECT token_version FROM users WHERE id = ?",
      [userId],
    );
    return row ? Number(row.token_version) : null;
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<User | null> {
    const row = await this.db.queryOne(
      "SELECT id, username, password_hash, encrypted_email, token_version, created_at, updated_at FROM users WHERE id = ?",
      [userId],
    );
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

    await this.db.execute(
      `UPDATE users
          SET password_hash = @password_hash,
              token_version = @token_version,
              updated_at = @updated_at
        WHERE id = @id`,
      {
        id: userId,
        password_hash: nextHash,
        token_version: nextVersion,
        updated_at: now,
      },
    );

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
