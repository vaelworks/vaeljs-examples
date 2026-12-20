import { createTemplateSet, type TemplateSet } from "vael:template";
import type { Todo, TodoFilter, User } from "../shared/schema.ts";

export interface AuthPageData {
  pageTitle: string;
  error: string;
  flash: string;
  username: string;
  email?: string;
}

export interface PasswordPageData {
  user: User;
  error: string;
  flash: string;
}

export interface TodosPageData {
  user: User;
  filter: TodoFilter;
  todos: Todo[];
  totalCount: number;
  flash: string;
  error: string;
}

const LAYOUT_TEMPLATE = `{{define "layout"}}<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  {{block "title" .}}<title>VaelJS Todo</title>{{end}}
  <link rel="stylesheet" href="/assets/style.css">
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <a class="brand" href="/">VaelJS Todo</a>
      <nav class="nav">
        {{if .user}}
          <span class="user-badge">{{.user.username}}{{with .user.email}} ({{.}}){{end}}</span>
          <a href="/">Todos</a>
          <a href="/account/password">Password</a>
          <form method="post" action="/signout" class="inline-form">
            <button type="submit" class="btn-link">Sign out</button>
          </form>
        {{else}}
          <a href="/signin">Sign in</a>
          <a href="/register">Register</a>
        {{end}}
      </nav>
    </div>
  </header>
  <main class="container">
    {{with (.flash | default "" | trim)}}
      <div class="alert alert-ok" role="status">{{.}}</div>
    {{end}}
    {{with (.error | default "" | trim)}}
      <div class="alert alert-err" role="alert">{{.}}</div>
    {{end}}
    {{block "content" .}}{{end}}
  </main>
</body>
</html>{{end}}`;

const REGISTER_TEMPLATE = `{{define "title"}}<title>Register · VaelJS Todo</title>{{end}}
{{define "content"}}
<section class="card auth-card">
  <h1>Create account</h1>
  <p class="muted">Passwords are hashed with <code>vael:crypto</code> bcrypt; optional email is encrypted at rest with AES-256-GCM.</p>
  <form method="post" action="/register" class="stack">
    <label>
      <span>Username</span>
      <input type="text" name="username" value="{{.username}}" required minlength="3" maxlength="32" autocomplete="username" placeholder="alice">
    </label>
    <label>
      <span>Email <span class="muted">(optional, stored encrypted)</span></span>
      <input type="email" name="email" value="{{.email}}" autocomplete="email" placeholder="alice@example.com">
    </label>
    <label>
      <span>Password <span class="muted">(min 8 chars)</span></span>
      <input type="password" name="password" required minlength="8" maxlength="72" autocomplete="new-password">
    </label>
    <button type="submit" class="btn btn-primary">Register</button>
  </form>
  <p class="auth-switch">Already have an account? <a href="/signin">Sign in</a>.</p>
</section>
{{end}}
{{template "layout" .}}`;

const SIGNIN_TEMPLATE = `{{define "title"}}<title>Sign in · VaelJS Todo</title>{{end}}
{{define "content"}}
<section class="card auth-card">
  <h1>Sign in</h1>
  <p class="muted">Sessions use HS256 JWTs signed with <code>npm:jose</code> and stored in an <code>HttpOnly</code> cookie.</p>
  <form method="post" action="/signin" class="stack">
    <label>
      <span>Username</span>
      <input type="text" name="username" value="{{.username}}" required autocomplete="username" placeholder="alice">
    </label>
    <label>
      <span>Password</span>
      <input type="password" name="password" required autocomplete="current-password">
    </label>
    <button type="submit" class="btn btn-primary">Sign in</button>
  </form>
  <p class="auth-switch">Need an account? <a href="/register">Register</a>.</p>
</section>
{{end}}
{{template "layout" .}}`;

const PASSWORD_TEMPLATE = `{{define "title"}}<title>Change password · VaelJS Todo</title>{{end}}
{{define "content"}}
<section class="card auth-card">
  <h1>Change password</h1>
  <p class="muted">Changing your password increments your token version, immediately invalidating all previous JWTs.</p>
  <form method="post" action="/account/password" class="stack">
    <label>
      <span>Current password</span>
      <input type="password" name="current_password" required autocomplete="current-password">
    </label>
    <label>
      <span>New password <span class="muted">(min 8 chars)</span></span>
      <input type="password" name="new_password" required minlength="8" maxlength="72" autocomplete="new-password">
    </label>
    <button type="submit" class="btn btn-primary">Update password</button>
  </form>
</section>
{{end}}
{{template "layout" .}}`;

const TODO_ITEM_PARTIAL = `<li class="todo-item{{if .done}} is-done{{end}}">
  <div class="todo-main">
    <div class="todo-heading">
      <span class="status-tag">{{if .done}}DONE{{else}}OPEN{{end}}</span>
      <span class="todo-title">{{.title | trim}}</span>
    </div>
    {{with .note}}
      <p class="todo-note"><span class="lock-tag">encrypted</span> {{.}}</p>
    {{end}}
  </div>
  <div class="todo-actions">
    <form method="post" action="/todos/{{.id}}/toggle">
      <button type="submit" class="btn btn-secondary">{{if .done}}Reopen{{else}}Done{{end}}</button>
    </form>
    <form method="post" action="/todos/{{.id}}/delete">
      <button type="submit" class="btn btn-danger">Delete</button>
    </form>
  </div>
</li>`;

const TODOS_TEMPLATE = `{{define "title"}}<title>Todos · VaelJS Todo</title>{{end}}
{{define "content"}}
<section class="card">
  <div class="section-head">
    <h1>{{.user.username}}'s Todos</h1>
    <span class="muted">{{.totalCount}} shown</span>
  </div>
  <form method="post" action="/todos" class="todo-form">
    <input type="text" name="title" placeholder="Add a todo..." required maxlength="200" autocomplete="off">
    <input type="text" name="note" placeholder="Optional private note (AES-256-GCM encrypted in SQLite)" maxlength="2000" autocomplete="off">
    <button type="submit" class="btn btn-primary">Add</button>
  </form>
  <nav class="filters" aria-label="Filter todos">
    {{range .filters}}<a href="/?status={{.value}}" class="filter-link{{if .active}} active{{end}}">{{.label | title}}</a>{{end}}
  </nav>
  {{if .todos}}
    <ul class="todo-list">
      {{range .todos}}{{template "todo_item" .}}{{end}}
    </ul>
  {{else}}
    <p class="empty-state">No {{.filter}} todos yet.</p>
  {{end}}
</section>
{{end}}
{{template "layout" .}}`;

export function createTemplates(): TemplateSet {
  return createTemplateSet({ sprig: true, htmlEscape: true })
    .add("layout", LAYOUT_TEMPLATE)
    .add("register", REGISTER_TEMPLATE)
    .add("signin", SIGNIN_TEMPLATE)
    .add("password", PASSWORD_TEMPLATE)
    .add("todo_item", TODO_ITEM_PARTIAL)
    .add("todos", TODOS_TEMPLATE);
}

export function renderRegisterPage(
  templates: TemplateSet,
  data: Omit<AuthPageData, "pageTitle">,
): string {
  return templates.render("register", { ...data, user: null });
}

export function renderSigninPage(
  templates: TemplateSet,
  data: Omit<AuthPageData, "pageTitle">,
): string {
  return templates.render("signin", { ...data, user: null });
}

export function renderPasswordPage(
  templates: TemplateSet,
  data: PasswordPageData,
): string {
  return templates.render("password", data);
}

export function renderTodosPage(
  templates: TemplateSet,
  data: TodosPageData,
): string {
  const filters: ReadonlyArray<{ value: TodoFilter; label: string; active: boolean }> = [
    { value: "all", label: "all", active: data.filter === "all" },
    { value: "open", label: "open", active: data.filter === "open" },
    { value: "done", label: "done", active: data.filter === "done" },
  ];
  return templates.render("todos", { ...data, filters });
}
