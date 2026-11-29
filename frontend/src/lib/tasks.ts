import type { Task } from "../api/types";
import type { TaskEntry, TickEntry } from "./outbox";

/**
 * The to-do list is one list from the server (decision 0018), filtered here, so every screen
 * reads the same stored copy offline.
 */
export function toDo<T extends Task>(tasks: T[]): T[] {
  return tasks.filter((t) => t.done_on === null);
}

export function done<T extends Task>(tasks: T[]): T[] {
  return tasks.filter((t) => t.done_on !== null);
}

/** A student's tasks: those about them, alone or with others. */
export function tasksOf<T extends Task>(tasks: T[], studentId: number): T[] {
  return tasks.filter((t) => t.students.some((s) => s.id === studentId));
}

/**
 * A task as the teacher sees it: the server's, with what waits on the phone folded in (decision
 * 0018). One created here and not sent yet has no id from the server: `keptKey` names it. It can
 * be edited or deleted on the phone until a sending is tried (decision 0020), then not until the
 * server has it.
 */
export type ShownTask = Task & {
  /** Created on the phone, not sent yet: its key in the queue. */
  keptKey?: string;
  /** Created on the phone and a sending tried: the server may have it, so it stays as it is. */
  tried?: boolean;
  /** Created or ticked on the phone, waiting to be sent. */
  waiting?: boolean;
};

/**
 * Whether the row opens to edit: a task the server has, online; a task kept here, never tried,
 * offline too (decision 0020).
 */
export function canEdit(task: ShownTask, readOnly: boolean): boolean {
  return task.keptKey ? !task.tried : !readOnly;
}

/** A stable key for a row: the queue's key until the server gives an id. */
export function rowKey(task: ShownTask): string {
  return task.keptKey ?? String(task.id);
}

/**
 * The server's list with this account's waiting tasks and ticks folded in: a task created here
 * shows, newest first, and a tick waiting decides whether its task reads done. Refused ones are
 * left out: they are listed apart, to be checked. A tick for a task the list doesn't have
 * (deleted meanwhile) shows nothing.
 */
export function withKept(tasks: Task[], kept: (TaskEntry | TickEntry)[]): ShownTask[] {
  const waiting = kept.filter((e) => !e.refused);
  const ticks = new Map(waiting.flatMap((e) => (e.kind === "tick" ? [[e.taskId, e] as const] : [])));
  const created: ShownTask[] = waiting.flatMap((e) =>
    e.kind === "task"
      ? [
          {
            id: 0, text: e.text, done_on: e.doneOn, created_at: e.queuedAt, students: e.students,
            keptKey: e.key, waiting: true, ...(e.attempted ? { tried: true } : {}),
          },
        ]
      : [],
  );
  const server: ShownTask[] = tasks.map((task) => {
    const tick = ticks.get(task.id);
    return tick ? { ...task, done_on: tick.done ? tick.on : null, waiting: true } : task;
  });
  return [...created.reverse(), ...server];
}

/** Newest first: those created here (not sent yet) on top, then by the server's id. */
export function newestFirst(a: ShownTask, b: ShownTask): number {
  if (a.keptKey || b.keptKey) return (b.keptKey ? 1 : 0) - (a.keptKey ? 1 : 0) || b.created_at.localeCompare(a.created_at);
  return b.id - a.id;
}
