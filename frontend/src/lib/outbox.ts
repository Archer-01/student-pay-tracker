import { useContext, useSyncExternalStore } from "react";
import { AuthContext } from "./authContext";

/**
 * Payments taken without a connection, kept on the phone until the server has them (decision
 * 0017).
 *
 * In `localStorage` under its own key, so `clearOfflineData()` (sign-in, sign-out, an expired
 * session) never touches it: the stored copy of the screens can always be fetched again, a
 * payment typed in class can't. Each entry carries the account that took it, and is only ever
 * sent while that account is signed in, since student numbers repeat between teachers.
 *
 * Each payment has a key (a UUID) sent with it, so sending it again when an answer was lost
 * returns the stored payment instead of a "month already paid" refusal.
 */
export const OUTBOX_KEY = "ardoise.outbox";

export type OutboxEntry = {
  key: string;
  /** The signed-in user's id when it was taken. */
  account: number;
  studentId: number;
  /** For the lists and messages, which may be read with nothing else stored. */
  studentName: string;
  /** `YYYY-MM`, as the API takes it. */
  forMonth: string;
  /** A decimal string with a point ("199.5"), as the API takes it. */
  amount: string;
  /** `YYYY-MM-DD`, fixed when it was taken: "today" must not drift to the day it is sent. */
  paidDate: string;
  queuedAt: string;
  /**
   * Set before the first sending. From then on the server may have it, so it can't be cancelled
   * on the phone alone.
   */
  attempted: boolean;
  /** The server's answer when it refused it: kept, shown to be checked, never dropped. */
  refused?: { message: string; code?: string };
};

const listeners = new Set<() => void>();
let snapshot: OutboxEntry[] | null = null;

/** What storage holds now, whatever this tab last saw. */
function fresh(): OutboxEntry[] {
  try {
    const raw = localStorage.getItem(OUTBOX_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as OutboxEntry[]) : [];
  } catch {
    return [];
  }
}

/** For rendering: the same array until something changes, as React needs. */
function read(): OutboxEntry[] {
  snapshot ??= fresh();
  return snapshot;
}

/** Throws when storage is blocked or full: the caller must not say the payment is kept. */
function write(next: OutboxEntry[]): void {
  localStorage.setItem(OUTBOX_KEY, JSON.stringify(next));
  snapshot = next;
  listeners.forEach((listener) => listener());
}

/**
 * Every entry, every account's, as storage holds them now: only for code that filters by
 * account itself. Changes always start from here, never from a copy another tab may have
 * changed since.
 */
export function outboxEntries(): OutboxEntry[] {
  return fresh();
}

/** One account's entries, in the order they were taken. */
export function entriesOf(account: number): OutboxEntry[] {
  return fresh().filter((e) => e.account === account);
}

/**
 * Keep a payment on the phone. Throws if it couldn't be stored. `attempted` when a sending was
 * already tried (lost on the way, or a server error): the server may have it.
 */
export function queuePayment(
  entry: Omit<OutboxEntry, "queuedAt" | "attempted">,
  { attempted = false, now = new Date() }: { attempted?: boolean; now?: Date } = {},
): OutboxEntry {
  const stored: OutboxEntry = { ...entry, queuedAt: now.toISOString(), attempted };
  write([...fresh(), stored]);
  askToKeepStorage();
  return stored;
}

function update(key: string, change: (e: OutboxEntry) => OutboxEntry): void {
  write(fresh().map((e) => (e.key === key ? change(e) : e)));
}

export function markAttempted(key: string): void {
  update(key, (e) => ({ ...e, attempted: true }));
}

export function markRefused(key: string, refused: NonNullable<OutboxEntry["refused"]>): void {
  update(key, (e) => ({ ...e, refused }));
}

/** The server has it, or the teacher dismissed a refused one after checking. */
export function removeEntry(key: string): void {
  write(fresh().filter((e) => e.key !== key));
}

/**
 * Taken back on the phone, from its confirmation. Only while never sent: once a sending was
 * tried, the server may have recorded it. Returns whether it was removed.
 */
export function cancelQueued(key: string): boolean {
  const entry = fresh().find((e) => e.key === key);
  if (!entry || entry.attempted) return false;
  removeEntry(key);
  return true;
}


/**
 * Sum of decimal strings, in cents, so no float rounding creeps into a total of money.
 * "199.5" + "300" → "499.50".
 */
export function sumAmounts(amounts: string[]): string {
  let cents = 0;
  for (const amount of amounts) {
    const [whole = "0", fraction = ""] = amount.split(".");
    cents += Number(whole) * 100 + Number(fraction.padEnd(2, "0").slice(0, 2));
  }
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

/** A random UUID; `crypto.randomUUID` exists only on HTTPS and localhost. */
export function newPaymentKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Ask the browser not to clear this site's storage when space runs low or after days unvisited.
 * An app added to the home screen is usually granted it; Safari in a tab may not be. Asked once
 * a payment is actually kept, which is when it matters.
 */
function askToKeepStorage(): void {
  try {
    void navigator.storage?.persist?.().catch(() => undefined);
  } catch {
    // not offered here
  }
}

/** Another tab changed it. */
function onStorage(event: StorageEvent): void {
  if (event.key !== OUTBOX_KEY && event.key !== null) return;
  snapshot = null;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

/** Every entry, re-rendering when one is added, sent, refused or removed. */
export function useOutbox(): OutboxEntry[] {
  return useSyncExternalStore(subscribe, read);
}

/**
 * One student's months with a payment waiting on the phone, for the signed-in account. Not
 * offered to pay again (it would be paid twice once sent), and a recorded payment for that month
 * can't be corrected or deleted meanwhile (deleted, the next sending would record it again). A
 * refused one holds nothing: the server doesn't have it, and the teacher retypes it while its
 * card on Accueil still shows what was typed.
 */
export function useWaitingMonths(studentId: number): Map<string, OutboxEntry> {
  const entries = useOutbox();
  // Optional, so screens still render on their own in tests; signed out, nothing is theirs.
  const user = useContext(AuthContext)?.user;
  return new Map(
    user
      ? entries
          .filter((e) => e.account === user.id && e.studentId === studentId && !e.refused)
          .map((e) => [e.forMonth, e] as const)
      : [],
  );
}

/** How many payments wait on the phone for each student, for the signed-in account. */
export function useWaitingCounts(): Map<number, number> {
  const entries = useOutbox();
  const user = useContext(AuthContext)?.user;
  const counts = new Map<number, number>();
  if (!user) return counts;
  for (const e of entries) {
    if (e.account === user.id && !e.refused) counts.set(e.studentId, (counts.get(e.studentId) ?? 0) + 1);
  }
  return counts;
}

/** For tests: forget what was read, as a fresh page load would. */
export function resetOutboxForTests(): void {
  snapshot = null;
}
