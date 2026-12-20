import { html, redirect, type ServeMux } from "vael:http";
import {
  errorMessage,
  validateOptionalEmail,
  validatePassword,
  validateUsername,
} from "@vaelworks/shared/validation";
import {
  type AppContext,
  issueUserToken,
  resolveUser,
} from "../context.ts";
import {
  clearAuthCookie,
  clearFlashCookie,
  readFlashCookie,
  withAuthCookie,
  withFlashCookie,
} from "../cookies.ts";
import {
  renderPasswordPage,
  renderRegisterPage,
  renderSigninPage,
} from "../views/index.ts";

/** Register SSR HTML auth routes (`/register`, `/signin`, `/signout`, `/account/password`). */
export function registerAuthRoutes(router: ServeMux, ctx: AppContext): void {
  router.get("/register", async (req) => {
    if (await resolveUser(ctx, req)) {
      return redirect("/", 303);
    }
    const { flash, hadCookie } = readFlashCookie(req, ctx.cookieSecret);
    let res = html(
      renderRegisterPage(ctx.views, { error: "", flash, username: "", email: "" }),
    );
    if (hadCookie) {
      res = clearFlashCookie(res, ctx.secureCookies);
    }
    return res;
  });

  router.post("/register", async (req) => {
    const form = await req.form();
    const rawUsername = form.get("username") ?? "";
    const rawEmail = form.get("email") ?? "";
    const rawPassword = form.get("password") ?? "";

    try {
      const username = validateUsername(rawUsername);
      const password = validatePassword(rawPassword);
      const email = validateOptionalEmail(rawEmail);
      const user = await ctx.store.users.register(username, password, email);
      if (!user) {
        return html(
          renderRegisterPage(ctx.views, {
            error: `Username "${username}" is already taken.`,
            flash: "",
            username: rawUsername,
            email: rawEmail,
          }),
          { status: 409 },
        );
      }
      const token = await issueUserToken(ctx, user);
      let res = redirect("/", 303);
      res = withAuthCookie(res, token, ctx.secureCookies);
      return withFlashCookie(
        res,
        `Welcome, ${user.username}! Your account is ready.`,
        ctx.cookieSecret,
        ctx.secureCookies,
      );
    } catch (err) {
      return html(
        renderRegisterPage(ctx.views, {
          error: errorMessage(err),
          flash: "",
          username: rawUsername,
          email: rawEmail,
        }),
        { status: 400 },
      );
    }
  });

  router.get("/signin", async (req) => {
    if (await resolveUser(ctx, req)) {
      return redirect("/", 303);
    }
    const { flash, hadCookie } = readFlashCookie(req, ctx.cookieSecret);
    let res = html(renderSigninPage(ctx.views, { error: "", flash, username: "" }));
    if (hadCookie) {
      res = clearFlashCookie(res, ctx.secureCookies);
    }
    return res;
  });

  router.post("/signin", async (req) => {
    const form = await req.form();
    const rawUsername = form.get("username") ?? "";
    const rawPassword = form.get("password") ?? "";
    const username = rawUsername.trim().toLowerCase();

    const user =
      username.length > 0 && rawPassword.length > 0
        ? await ctx.store.users.authenticate(username, rawPassword)
        : null;

    if (!user) {
      return html(
        renderSigninPage(ctx.views, {
          error: "Invalid username or password.",
          flash: "",
          username: rawUsername,
        }),
        { status: 401 },
      );
    }

    const token = await issueUserToken(ctx, user);
    let res = redirect("/", 303);
    res = withAuthCookie(res, token, ctx.secureCookies);
    return withFlashCookie(
      res,
      `Signed in as ${user.username}.`,
      ctx.cookieSecret,
      ctx.secureCookies,
    );
  });

  router.post("/signout", async (req) => {
    const user = await resolveUser(ctx, req);
    if (user) {
      await ctx.store.users.revokeTokens(user.id);
    }
    let res = redirect("/signin", 303);
    res = clearAuthCookie(res, ctx.secureCookies);
    return withFlashCookie(
      res,
      "Signed out and invalidated session token.",
      ctx.cookieSecret,
      ctx.secureCookies,
    );
  });

  router.get("/account/password", async (req) => {
    const user = await resolveUser(ctx, req);
    if (!user) {
      return redirect("/signin", 303);
    }
    const { flash, hadCookie } = readFlashCookie(req, ctx.cookieSecret);
    let res = html(renderPasswordPage(ctx.views, { user, error: "", flash }));
    if (hadCookie) {
      res = clearFlashCookie(res, ctx.secureCookies);
    }
    return res;
  });

  router.post("/account/password", async (req) => {
    const user = await resolveUser(ctx, req);
    if (!user) {
      return redirect("/signin", 303);
    }
    const form = await req.form();
    const currentPassword = form.get("current_password") ?? "";
    const rawNewPassword = form.get("new_password") ?? "";

    try {
      const newPassword = validatePassword(rawNewPassword);
      const updated = await ctx.store.users.changePassword(
        user.id,
        currentPassword,
        newPassword,
      );
      if (!updated) {
        return html(
          renderPasswordPage(ctx.views, {
            user,
            error: "Current password is incorrect.",
            flash: "",
          }),
          { status: 401 },
        );
      }
      const token = await issueUserToken(ctx, updated);
      let res = redirect("/", 303);
      res = withAuthCookie(res, token, ctx.secureCookies);
      return withFlashCookie(
        res,
        "Password updated. All previous sessions were invalidated.",
        ctx.cookieSecret,
        ctx.secureCookies,
      );
    } catch (err) {
      return html(
        renderPasswordPage(ctx.views, {
          user,
          error: errorMessage(err),
          flash: "",
        }),
        { status: 400 },
      );
    }
  });
}
