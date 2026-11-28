import type { Task } from "../api/types";

/**
 * The to-do list is one list from the server (decision 0018), filtered here, so every screen
 * reads the same stored copy offline.
 */
export function toDo(tasks: Task[]): Task[] {
  return tasks.filter((t) => t.done_on === null);
}

export function done(tasks: Task[]): Task[] {
  return tasks.filter((t) => t.done_on !== null);
}

/** A student's tasks: those about them, alone or with others. */
export function tasksOf(tasks: Task[], studentId: number): Task[] {
  return tasks.filter((t) => t.students.some((s) => s.id === studentId));
}
