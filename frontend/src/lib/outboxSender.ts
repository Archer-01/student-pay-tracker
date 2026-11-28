import { ApiError } from "../api/client";
import { createTask, recordPayment, setTaskDone } from "../api/endpoints";
import i18n from "../i18n";
import { resolveErrorMessage } from "./errors";
import {
  allEntriesOf,
  isHeldHere,
  markAttempted,
  markRefused,
  markSent,
  removeEntry,
  replaceWithTick,
  type KeptEntry,
  type TaskEntry,
} from "./outbox";
import { recordSend, type LastSend } from "./offlineHealth";

export type SendResult = {
  /** Payments accepted by the server, and gone from the queue. */
  sent: number;
  /** Payments refused by the server, and kept apart to be checked. */
  refused: number;
  /** Tasks and ticks accepted (decision 0018). Optional: payments-only runs leave it out. */
  tasksSent?: number;
  /** Tasks and ticks refused, kept apart in À faire. */
  tasksRefused?: number;
};

/**
 * The server wasn't reached, or couldn't answer: no network, or the server down or restarting
 * (5xx). The payment may or may not be on the server; its key makes the next sending safe
 * either way.
 */
export function unreachable(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true;
  return err.status === 0 || err.status >= 500;
}

/**
 * Try again later rather than "no": unreachable, a timeout or too many requests (408, 429), signed
 * out (401, sent once signed back in), or another account signed in now (sent once its own is).
 * The payment form keeps a payment on exactly these answers too.
 */
export function later(err: unknown): boolean {
  if (unreachable(err)) return true;
  if (!(err instanceof ApiError)) return false;
  // Not Ardoise's answer (a Wi-Fi login page, a proxy): it says nothing about the payment.
  if (!err.fromServer) return true;
  return [401, 408, 429].includes(err.status) || Boolean(err.code?.endsWith("_for_another_account"));
}

let running: { account: number; result: Promise<SendResult> } | null = null;

/**
 * Answered by the server, but the answer couldn't be noted on the phone (storage full): a refusal
 * that couldn't be marked, or an accepted one that couldn't be removed or turned into a tick. Left
 * alone for the rest of this session, so it doesn't hold up every payment behind it, and sent
 * again (safely, by its key) next time. Still kept on the phone.
 */
const unnoted = new Set<string>();

/**
 * Send this account's waiting payments, oldest first, one at a time. Only an accepted answer
 * (2xx) removes one; any other refusal keeps it, marked, for the teacher to check. Stops at the
 * first "try again later": the next one would only fail the same way.
 *
 * One sending at a time: two would send the same payment twice at once.
 */
export function sendOutbox(account: number): Promise<SendResult> {
  if (running?.account === account) return running.result;
  // Another account's run is still going: this one waits its turn.
  const before = running?.result.catch(() => undefined) ?? Promise.resolve();
  const result = before.then(() => send(account)).finally(() => {
    if (running?.result === result) running = null;
  });
  running = { account, result };
  return result;
}

/** Why a sending stopped early, for the health panel. */
function stopReason(err: unknown): NonNullable<LastSend["stopped"]> {
  if (!(err instanceof ApiError)) return "other"; // not the server's answer: the phone's own trouble
  // No answer, or not Ardoise's own (a Wi-Fi login page): the connection isn't really there.
  if (err.status === 0 || !err.fromServer) return "network";
  if (err.status === 401) return "signedOut";
  if (err.code?.endsWith("_for_another_account")) return "otherAccount";
  if (err.status === 408 || err.status === 429) return "busy";
  return "server";
}

/**
 * Send one entry, by its kind. Resolves when the server accepted it, with what is then to note on
 * the phone: kept apart, so a phone out of space is told from a refusal.
 */
async function sendOne(entry: KeptEntry): Promise<() => void> {
  // The server refuses any of them if another account is signed in by now (another tab, a sign-in
  // while this ran): never written into another teacher's file.
  if (entry.kind === "payment") {
    await recordPayment(entry.studentId, {
      paid_date: entry.paidDate,
      amount: entry.amount,
      for_month: entry.forMonth,
      idempotency_key: entry.key,
      ...(entry.studentCreatedAt ? { student_created_at: entry.studentCreatedAt } : {}),
      account_id: entry.account,
    });
    // Kept 30 more days, in case a server backup is restored (« Renvoyer » in Réglages).
    return () => markSent(entry.key);
  }
  if (entry.kind === "task") {
    const created = await createTask({
      text: entry.text,
      student_ids: entry.students.map((s) => s.id),
      done_on: entry.doneOn,
      idempotency_key: entry.key,
      account_id: entry.account,
    });
    return () => {
      // Ticked or unticked on the phone since a try (a resend of a create comes back as first
      // stored, decision 0018, and a tick folded in while this was on its way isn't in what was
      // sent): the teacher's tick then goes on its own, to the id the server gave. Not when only
      // another device changed it: the phone has nothing to say about that.
      const now = allEntriesOf(entry.account).find((e): e is TaskEntry => e.kind === "task" && e.key === entry.key);
      if (now?.changedAfterTry && (created.done_on ?? null) !== now.doneOn) replaceWithTick(entry.key, created.id);
      else removeEntry(entry.key);
    };
  }
  {
    try {
      await setTaskDone(entry.taskId, { done: entry.done, on: entry.on, account_id: entry.account });
    } catch (err) {
      // Deleted meanwhile: the tick has nothing left to say.
      if (!(err instanceof ApiError && err.code === "task_not_found")) throw err;
    }
    return () => removeEntry(entry.key);
  }
}

async function send(account: number): Promise<SendResult> {
  const result = { sent: 0, refused: 0, tasksSent: 0, tasksRefused: 0 };
  let stopped: LastSend["stopped"];
  let tried = false;
  const keys = allEntriesOf(account).map((e) => e.key);
  for (let i = 0; i < keys.length; i++) {
    // Read again just before it goes: taken back on the phone meanwhile, or refused by another
    // run, it isn't sent. From here on it counts as tried, so it can't be taken back.
    const entry = allEntriesOf(account).find((e) => e.key === keys[i]);
    if (!entry || entry.refused || isHeldHere(entry.key) || unnoted.has(entry.key)) continue;
    const isPayment = entry.kind === "payment";
    if (isPayment) tried = true;
    markAttempted(entry.key);
    try {
      const note = await sendOne(entry);
      if (isPayment) result.sent += 1;
      else result.tasksSent += 1;
      try {
        note();
      } catch {
        // Accepted, but storage refuses the bookkeeping: skipped for this session rather than
        // sent (and stopped on) again every minute; its key makes next time's sending harmless.
        unnoted.add(entry.key);
        stopped = "other";
        continue;
      }
      // A task that became a tick goes in this same run.
      const tick = allEntriesOf(account).find((e) => e.kind === "tick" && !keys.includes(e.key));
      if (tick) keys.push(tick.key);
    } catch (err) {
      if (later(err)) {
        stopped = stopReason(err);
        break;
      }
      try {
        markRefused(entry.key, { message: refusalMessage(err), code: err instanceof ApiError ? err.code : undefined });
      } catch {
        // Storage full or blocked: it can't be marked, so it would be sent (and refused) again
        // every minute. Skipped from now on in this session; it stays kept on the phone.
        unnoted.add(entry.key);
        stopped = "other";
        continue;
      }
      if (isPayment) result.refused += 1;
      else result.tasksRefused += 1;
    }
  }
  // The health panel's « Dernier envoi » speaks of payments: recorded when one was tried, or when
  // a task stopped the run with payments waiting behind it.
  if (tried || (stopped && allEntriesOf(account).some((e) => e.kind === "payment" && !e.refused))) {
    recordSend({ account, at: new Date().toISOString(), sent: result.sent, refused: result.refused, ...(stopped ? { stopped } : {}) });
  }
  return {
    sent: result.sent,
    refused: result.refused,
    ...(result.tasksSent ? { tasksSent: result.tasksSent } : {}),
    ...(result.tasksRefused ? { tasksRefused: result.tasksRefused } : {}),
  };
}

/** For tests: forget a sending still in flight from a test that ended early. */
export function resetOutboxSenderForTests(): void {
  running = null;
  unnoted.clear();
}

/** The server's own sentence when it gave one; a request it couldn't read (422) gets ours. */
function refusalMessage(err: unknown): string {
  if (err instanceof ApiError && Array.isArray(err.detail)) return i18n.t("outbox.refusedInvalid");
  return resolveErrorMessage(err, i18n.t);
}
