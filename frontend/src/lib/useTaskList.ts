import { useEffect, useRef, useState } from "react";
import { listTasks } from "../api/endpoints";
import type { Task } from "../api/types";
import { useAccount } from "./authContext";
import { useOutboxAll, type TaskEntry, type TickEntry } from "./outbox";
import { usePaymentsVersion } from "./paymentSheetContext";
import { useApi } from "./useApi";
import { withKept, type ShownTask } from "./tasks";

/**
 * The to-do list every screen shows (decision 0018): the server's one read, reloaded whenever the
 * queue sends something (the payments `version`), with this account's waiting tasks and ticks
 * folded in, and those the server refused apart, to be checked.
 *
 * A task or tick that leaves the queue (sent) stays shown as it was until the list is read again,
 * which starts at once: otherwise it would vanish while payments behind it are still being sent,
 * and get typed twice.
 */
export function useTaskList() {
  const version = usePaymentsVersion();
  const state = useApi(() => listTasks(), [version]);
  const account = useAccount();
  const mine = useOutboxAll().filter(
    (e): e is TaskEntry | TickEntry => e.kind !== "payment" && e.account === account,
  );
  const waiting = mine.filter((e) => !e.refused);
  const [leaving, setLeaving] = useState<{ entries: (TaskEntry | TickEntry)[]; before: Task[] | null }>({
    entries: [],
    before: null,
  });
  const data = state.status === "success" ? state.data : null;
  const previous = useRef(waiting);
  const reload = useRef(state.reload);
  reload.current = state.reload;
  const signature = mine.map((e) => e.key).join(" ");

  useEffect(() => {
    const keys = new Set(signature.split(" "));
    const gone = previous.current.filter((e) => !keys.has(e.key));
    previous.current = waiting;
    if (gone.length === 0) return;
    // Kept on screen until a list read after this lands (`before` is the one now showing).
    setLeaving((l) => ({ entries: l.before === data ? [...l.entries, ...gone] : gone, before: data }));
    reload.current();
    // Only when the queue's keys change: `waiting` and `data` are read as they are then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const shownLeaving = leaving.before === data ? leaving.entries : [];
  const tasks: ShownTask[] | null = data ? withKept(data, [...shownLeaving, ...waiting]) : null;
  return { state, tasks, refused: mine.filter((e) => e.refused) };
}
