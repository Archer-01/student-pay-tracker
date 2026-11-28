import { useState } from "react";
import { useTranslation } from "react-i18next";
import { setTaskDone } from "../api/endpoints";
import type { Task } from "../api/types";
import { resolveErrorMessage } from "./errors";
import { todayIso } from "./dates";

/**
 * Ticking a task, the way it feels right on a phone:
 * - the box ticks at once, not when the server answers (on a weak signal a tap that seems to do
 *   nothing gets tapped again);
 * - a task ticked here stays where it was, struck through, until the screen is left, so a wrong
 *   tap is undone by tapping again rather than hunting for it among the done ones;
 * - a refusal is said on the task itself, and the box goes back.
 * The day sent is the phone's (decision 0018).
 */
export function useTaskTicks(reload: () => void) {
  const { t } = useTranslation();
  const [shown, setShown] = useState<Map<number, boolean>>(new Map());
  const [kept, setKept] = useState<Set<number>>(new Set());
  const [errors, setErrors] = useState<Map<number, string>>(new Map());

  const isDone = (task: Task) => shown.get(task.id) ?? task.done_on !== null;
  const without = <T,>(map: Map<number, T>, id: number) => {
    const next = new Map(map);
    next.delete(id);
    return next;
  };

  async function toggle(task: Task) {
    const done = !isDone(task);
    setShown((m) => new Map(m).set(task.id, done));
    setErrors((m) => without(m, task.id));
    if (done) setKept((s) => new Set(s).add(task.id));
    try {
      await setTaskDone(task.id, { done, on: todayIso() });
      reload();
    } catch (err) {
      setShown((m) => without(m, task.id));
      setErrors((m) => new Map(m).set(task.id, resolveErrorMessage(err, t)));
    }
  }

  return {
    isDone,
    /** Still in the list of things to do: not done, or ticked on this screen just now. */
    stillListed: (task: Task) => task.done_on === null || kept.has(task.id),
    errorFor: (task: Task) => errors.get(task.id),
    toggle,
  };
}
