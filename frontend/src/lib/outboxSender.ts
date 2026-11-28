import { ApiError } from "../api/client";
import { recordPayment } from "../api/endpoints";
import i18n from "../i18n";
import { resolveErrorMessage } from "./errors";
import { entriesOf, isHeldHere, markAttempted, markRefused, markSent } from "./outbox";
import { recordSend, type LastSend } from "./offlineHealth";

export type SendResult = {
  /** Accepted by the server, and gone from the phone. */
  sent: number;
  /** Refused by the server, and kept apart to be checked. */
  refused: number;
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
  return [401, 408, 429].includes(err.status) || err.code === "payment_for_another_account";
}

let running: { account: number; result: Promise<SendResult> } | null = null;

/**
 * Refused by the server, but the refusal couldn't be noted (storage full): left alone for the rest
 * of this session, so it doesn't hold up every payment behind it. Still kept on the phone.
 */
const refusedUnnoted = new Set<string>();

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

async function send(account: number): Promise<SendResult> {
  const result: SendResult = { sent: 0, refused: 0 };
  let stopped: LastSend["stopped"];
  let tried = false;
  for (const { key } of entriesOf(account)) {
    // Read again just before it goes: taken back on the phone meanwhile, or refused by another
    // run, it isn't sent. From here on it counts as tried, so it can't be taken back.
    const entry = entriesOf(account).find((e) => e.key === key);
    if (!entry || entry.refused || isHeldHere(entry.key) || refusedUnnoted.has(entry.key)) continue;
    tried = true;
    markAttempted(entry.key);
    try {
      await recordPayment(entry.studentId, {
        paid_date: entry.paidDate,
        amount: entry.amount,
        for_month: entry.forMonth,
        idempotency_key: entry.key,
        ...(entry.studentCreatedAt ? { student_created_at: entry.studentCreatedAt } : {}),
        // The server refuses it if another account is signed in by now (another tab, a sign-in
        // while this ran): it never lands in another teacher's file.
        account_id: entry.account,
      });
      // Kept 30 more days, in case a server backup is restored (« Renvoyer » in Réglages).
      markSent(entry.key);
      result.sent += 1;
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
        refusedUnnoted.add(entry.key);
        stopped = "other";
        continue;
      }
      result.refused += 1;
    }
  }
  // Only when something was tried: an empty queue says nothing about the last real sending.
  if (tried) recordSend({ account, at: new Date().toISOString(), ...result, ...(stopped ? { stopped } : {}) });
  return result;
}

/** For tests: forget a sending still in flight from a test that ended early. */
export function resetOutboxSenderForTests(): void {
  running = null;
  refusedUnnoted.clear();
}

/** The server's own sentence when it gave one; a request it couldn't read (422) gets ours. */
function refusalMessage(err: unknown): string {
  if (err instanceof ApiError && Array.isArray(err.detail)) return i18n.t("outbox.refusedInvalid");
  return resolveErrorMessage(err, i18n.t);
}
