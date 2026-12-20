import { cyan, dim, green, yellow } from "vael:ansi";
import type { Todo } from "@vaelworks/shared/schema";

export function formatTodo(todo: Todo, showNotes: boolean): string {
  const mark = todo.done ? green("[x]") : yellow("[ ]");
  const idShort = dim(todo.id.slice(0, 8));
  const title = todo.done ? dim(todo.title) : todo.title;
  const noteIndicator =
    todo.note !== null
      ? showNotes
        ? `\n      ${cyan("note:")} ${todo.note}`
        : ` ${dim("[encrypted note]")}`
      : "";
  return `  ${mark} ${idShort}  ${title}${noteIndicator}`;
}

export function resolveTodoByPrefix(todos: Todo[], idOrPrefix: string): Todo {
  const matches = todos.filter(
    (t) => t.id === idOrPrefix || t.id.startsWith(idOrPrefix),
  );
  if (matches.length === 0) {
    throw new Error(`No todo matching "${idOrPrefix}"`);
  }
  if (matches.length > 1) {
    throw new Error(
      `Prefix "${idOrPrefix}" is ambiguous (${matches.length} matches); pass more characters`,
    );
  }
  return matches[0]!;
}
