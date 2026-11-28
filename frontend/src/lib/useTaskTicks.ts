import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { setTaskDone } from "../api/endpoints";
import { useAccount } from "./authContext";
import { useReadOnly } from "./connectivity";
import { resolveErrorMessage } from "./errors";
import { queueTick, setKeptTaskDone } from "./outbox";
import { later } from "./outboxSender";
import { rowKey, type ShownTask } from "./tasks";
import { todayIso } from "./dates";

/**
 * Ticking a task, the way it feels right on a phone:
 * - the box ticks at once, not when the server answers (on a weak signal a tap that seems to do
 *   nothing gets tapped again);
 * - a task ticked here stays where it was, struck through, until the screen is left, so a wrong
 *   tap is undone by tapping again rather than hunting for it among the done ones;
 * - offline, or when the server can't be reached, the tick is kept on the phone and sent later
 *   (decision 0018); a task created here and not sent yet takes it straight into its own entry;
 * - a refusal is said on the task itself, and the box goes back.
 * The day sent is the phone's.
 */
export function useTaskTicks(reload: () => void) {
  const { t } = useTranslation();
  const account = useAccount();
  const readOnly = useReadOnly();
  const [shown, setShown] = useState<Map<string, boolean>>(new Map());
  const [kept, setKept] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Map<string, string>>(new Map());
  // Each tap's number, per task: a late answer to an older tap never overrides a newer one.
  const taps = useRef(new Map<string, number>());

  const isDone = (task: ShownTask) => shown.get(rowKey(task)) ?? task.done_on !== null;
  const without = <T,>(map: Map<string, T>, id: string) => {
    const next = new Map(map);
    next.delete(id);
    return next;
  };

  async function toggle(task: ShownTask) {
    const id = rowKey(task);
    const done = !isDone(task);
    const on = todayIso();
    const tap = (taps.current.get(id) ?? 0) + 1;
    taps.current.set(id, tap);
    const latest = () => taps.current.get(id) === tap;
    const fail = (message: string) => {
      setShown((m) => without(m, id));
      setErrors((m) => new Map(m).set(id, message));
    };
    setErrors((m) => without(m, id));
    if (done) setKept((s) => new Set(s).add(id));

    if (task.keptKey) {
      // Still on the phone: the tick goes into the task itself, sent with it.
      try {
        if (!setKeptTaskDone(task.keptKey, done ? on : null)) {
          reload();
          fail(t("tasks.sentMeanwhile"));
        }
      } catch {
        fail(t("tasks.tickNotKept"));
      }
      return;
    }

    setShown((m) => new Map(m).set(id, done));
    const keep = () => {
      try {
        if (account === null) throw new Error("signed out");
        queueTick({ account, taskId: task.id, text: task.text, done, on });
      } catch {
        fail(t("tasks.tickNotKept"));
      }
    };
    // Offline, or a tick of this task already waiting (sent after this one, it would undo it):
    // kept, and the latest replaces it.
    if (readOnly || task.waiting) {
      keep();
      return;
    }
    try {
      await setTaskDone(task.id, { done, on, ...(account !== null ? { account_id: account } : {}) });
      reload();
    } catch (err) {
      // Tapped again meanwhile: that tap decides (sent, or kept to be sent), not this late answer.
      if (!latest()) return;
      if (later(err)) keep();
      else fail(resolveErrorMessage(err, t));
    }
  }

  return {
    isDone,
    /** Still in the list of things to do: not done, or ticked on this screen just now. */
    stillListed: (task: ShownTask) => task.done_on === null || kept.has(rowKey(task)),
    errorFor: (task: ShownTask) => errors.get(rowKey(task)),
    toggle,
  };
}
