import { readTextFileSync } from "vael:fs";
import { dirname, join } from "vael:path";
import { createTemplateSet, type TemplateSet } from "vael:template";
import { fileURLToPath } from "node:url";
import type { Todo, TodoFilter, User } from "@vaelworks/shared/schema";

const VIEWS_DIR = dirname(fileURLToPath(import.meta.url));

export interface AuthViewData {
  error: string;
  flash: string;
  username: string;
  email?: string;
}

export interface PasswordViewData {
  user: User;
  error: string;
  flash: string;
}

export interface TodosViewData {
  user: User;
  filter: TodoFilter;
  todos: Todo[];
  totalCount: number;
  flash: string;
  error: string;
}

const TEMPLATE_FILES: ReadonlyArray<[name: string, filename: string]> = [
  ["layout", "layout.html"],
  ["register", "register.html"],
  ["signin", "signin.html"],
  ["password", "password.html"],
  ["todo_item", "todo_item.html"],
  ["todos", "todos.html"],
];

/** Load and compile all gotmpl HTML views with Sprig helpers and HTML auto-escaping. */
export function loadViews(): TemplateSet {
  const templates = createTemplateSet({ sprig: true, htmlEscape: true });
  for (const [name, filename] of TEMPLATE_FILES) {
    templates.add(name, readTextFileSync(join(VIEWS_DIR, filename)));
  }
  return templates;
}

export function renderRegisterPage(views: TemplateSet, data: AuthViewData): string {
  return views.render("register", { ...data, user: null });
}

export function renderSigninPage(views: TemplateSet, data: AuthViewData): string {
  return views.render("signin", { ...data, user: null });
}

export function renderPasswordPage(views: TemplateSet, data: PasswordViewData): string {
  return views.render("password", data);
}

export function renderTodosPage(views: TemplateSet, data: TodosViewData): string {
  const filters: ReadonlyArray<{ value: TodoFilter; label: string; active: boolean }> = [
    { value: "all", label: "all", active: data.filter === "all" },
    { value: "open", label: "open", active: data.filter === "open" },
    { value: "done", label: "done", active: data.filter === "done" },
  ];
  return views.render("todos", { ...data, filters });
}
