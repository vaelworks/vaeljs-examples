import { type HttpRequest, unauthorized } from "vael:http";
import type { TemplateSet } from "vael:template";
import { signAuthToken, verifyAuthToken } from "@vaelworks/shared/jwt";
import type { User } from "@vaelworks/shared/schema";
import { extractRequestToken } from "./cookies.ts";
import type { WebStore } from "./db/index.ts";

/** Shared dependencies passed explicitly into every route registration module. */
export interface AppContext {
  store: WebStore;
  views: TemplateSet;
  jwtSecret: Uint8Array | string;
  cookieSecret: Uint8Array | string;
  secureCookies: boolean;
}

/** Resolve and validate the currently authenticated user (checking `token_version`). */
export async function resolveUser(
  ctx: AppContext,
  req: HttpRequest,
): Promise<User | null> {
  const token = extractRequestToken(req);
  const claims = await verifyAuthToken(token, ctx.jwtSecret);
  if (!claims) {
    return null;
  }
  const user = await ctx.store.users.findById(claims.sub);
  if (!user || user.tokenVersion !== claims.ver) {
    return null;
  }
  return user;
}

/** Require an authenticated API user or throw `401 Unauthorized`. */
export async function requireApiUser(
  ctx: AppContext,
  req: HttpRequest,
): Promise<User> {
  const user = await resolveUser(ctx, req);
  if (!user) {
    throw unauthorized("authentication required", "UNAUTHORIZED");
  }
  return user;
}

/** Sign a fresh HS256 JWT for `user`. */
export async function issueUserToken(ctx: AppContext, user: User): Promise<string> {
  return signAuthToken(
    { sub: user.id, username: user.username, ver: user.tokenVersion },
    ctx.jwtSecret,
  );
}
