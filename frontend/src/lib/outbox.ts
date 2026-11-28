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
/**
 * Where an unreadable outbox is set aside, one key per copy (`…damaged.<time>`), never written
 * over (see `stored()`).
 */
export const OUTBOX_DAMAGED_KEY = "ardoise.outbox.damaged";

/**
 * The format of what is kept (decision 0017). **The container is a JSON array, forever**, and
 * **never change what `kind: "payment", v: 1` means**: a phone may hold such entries when a new
 * version arrives, and that version must still send them. A new shape gets a new `kind` or `v`; every version keeps reading the old ones, and
 * leaves entries it doesn't know untouched (written by a newer version, then rolled back).
 */
export type OutboxEntry = {
  kind: "payment";
  v: 1;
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
  /**
   * When the student it was taken for was created, from the phone's copy: the server refuses it
   * if that number now belongs to someone else (deleted, then reused). Absent from the first
   * entries, which are sent unchecked.
   */
  studentCreatedAt?: string;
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

/**
 * A payment as this version knows it: `kind: "payment", v: 1`, or the first entries, written
 * before entries were labelled, which have neither (the same shape).
 */
function asPayment(raw: unknown): OutboxEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  if ((e.kind ?? "payment") !== "payment" || (e.v ?? 1) !== 1) return null;
  const strings = ["key", "studentName", "forMonth", "amount", "paidDate", "queuedAt"];
  if (!strings.every((f) => typeof e[f] === "string")) return null;
  if (typeof e.account !== "number" || typeof e.studentId !== "number") return null;
  return { ...(e as unknown as OutboxEntry), kind: "payment", v: 1, attempted: e.attempted === true };
}

/** The stored list can't be read and couldn't be set aside: nothing may be written over it. */
class OutboxBlocked extends Error {}

/**
 * Everything storage holds now, as stored, whatever this tab last saw: entries this version
 * doesn't know are kept as they are, so writing never drops them.
 *
 * What isn't a list is never written over:
 * - text that isn't JSON at all (cut short, damaged) is copied to a key of its own, checked, and
 *   only then removed;
 * - JSON that isn't an array (a format this version doesn't know) is left exactly where it is.
 * When it stays in place, `blocked` is set and every write throws, so the payment form says the
 * payment couldn't be kept rather than the list being lost.
 */
function stored(): { entries: unknown[]; blocked: boolean } {
  let raw: string | null;
  try {
    raw = localStorage.getItem(OUTBOX_KEY);
  } catch {
    return { entries: [], blocked: true };
  }
  if (raw === null) return { entries: [], blocked: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { entries: [], blocked: !setAside(raw) };
  }
  return Array.isArray(parsed) ? { entries: parsed, blocked: false } : { entries: [], blocked: true };
}

/** Copy damaged text to a key of its own; remove it only once the copy reads back the same. */
function setAside(raw: string): boolean {
  try {
    const copy = `${OUTBOX_DAMAGED_KEY}.${Date.now()}`;
    localStorage.setItem(copy, raw);
    if (localStorage.getItem(copy) !== raw) return false;
    localStorage.removeItem(OUTBOX_KEY);
    return true;
  } catch {
    return false;
  }
}

/** The entries to write over; throws when the stored list must not be written over. */
function writable(): unknown[] {
  const { entries, blocked } = stored();
  if (blocked) throw new OutboxBlocked("the stored outbox can't be read or set aside");
  return entries;
}

/**
 * Whether the phone holds a kept list this version couldn't read: set aside, or left in place
 * in an unknown format. Shown in the health panel, for the developer to recover.
 */
export function outboxDamaged(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      if (localStorage.key(i)?.startsWith(OUTBOX_DAMAGED_KEY)) return true;
    }
  } catch {
    return false;
  }
  return stored().blocked;
}

/** The payments this version can read, as storage holds them now. */
function fresh(): OutboxEntry[] {
  return stored()
    .entries.map(asPayment)
    .filter((e): e is OutboxEntry => e !== null);
}

/** For rendering: the same array until something changes, as React needs. */
function read(): OutboxEntry[] {
  snapshot ??= fresh();
  return snapshot;
}

/** Throws when storage is blocked or full: the caller must not say the payment is kept. */
function write(next: unknown[]): void {
  localStorage.setItem(OUTBOX_KEY, JSON.stringify(next));
  snapshot = next.map(asPayment).filter((e): e is OutboxEntry => e !== null);
  listeners.forEach((listener) => listener());
}

const keyOf = (raw: unknown) => asPayment(raw)?.key;

/**
 * Every payment, every account's, as storage holds them now: only for code that filters by
 * account itself. Changes always start from storage, never from a copy another tab may have
 * changed since.
 */
export function outboxEntries(): OutboxEntry[] {
  return fresh();
}

/** One account's payments, in the order they were taken. */
export function entriesOf(account: number): OutboxEntry[] {
  return fresh().filter((e) => e.account === account);
}

/**
 * Keep a payment on the phone. Throws if it couldn't be stored. `attempted` when a sending was
 * already tried (lost on the way, or a server error): the server may have it.
 */
export function queuePayment(
  entry: Omit<OutboxEntry, "queuedAt" | "attempted" | "kind" | "v">,
  { attempted = false, now = new Date() }: { attempted?: boolean; now?: Date } = {},
): OutboxEntry {
  const kept: OutboxEntry = { kind: "payment", v: 1, ...entry, queuedAt: now.toISOString(), attempted };
  write([...writable(), kept]);
  askToKeepStorage();
  return kept;
}

function update(key: string, change: (e: OutboxEntry) => OutboxEntry): void {
  write(writable().map((raw) => (keyOf(raw) === key ? change(asPayment(raw)!) : raw)));
}

export function markAttempted(key: string): void {
  update(key, (e) => ({ ...e, attempted: true }));
}

/**
 * Never recorded, for sure (signed out, or another account signed in: refused before anything
 * is read), so it can be taken back on the phone again.
 */
export function markNotAttempted(key: string): void {
  update(key, (e) => ({ ...e, attempted: false }));
}

export function markRefused(key: string, refused: NonNullable<OutboxEntry["refused"]>): void {
  update(key, (e) => ({ ...e, refused }));
}

/** The server has it, or the teacher dismissed a refused one after checking. */
export function removeEntry(key: string): void {
  write(writable().filter((raw) => keyOf(raw) !== key));
}

/**
 * Payments the server accepted, kept 30 more days (decision 0017): if a server backup is restored,
 * the payments recorded since are gone from the server, and only the phone still has them.
 * « Renvoyer » in Réglages sends them all again; their keys make the server keep the ones it has
 * and record the ones it lost. Never sent again by itself: a payment deleted on purpose would come
 * back, which is also why deleting one in the app forgets it here (`forgetSent`).
 *
 * A JSON array of payment entries with the day they were accepted (`sentAt`), like the queue.
 */
export const OUTBOX_SENT_KEY = "ardoise.outbox.sent";
const KEEP_SENT_MS = 30 * 24 * 60 * 60 * 1000;

export type SentEntry = OutboxEntry & { sentAt: string };

function sentList(now = Date.now()): SentEntry[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(OUTBOX_SENT_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((raw: unknown) => {
      const entry = asPayment(raw);
      const sentAt = (raw as { sentAt?: unknown }).sentAt;
      if (!entry || typeof sentAt !== "string") return [];
      // An unreadable date counts as expired, never as kept forever.
      if (!(now - Date.parse(sentAt) <= KEEP_SENT_MS)) return [];
      return [{ ...entry, sentAt }];
    });
  } catch {
    return [];
  }
}

function writeSent(next: SentEntry[]): void {
  try {
    localStorage.setItem(OUTBOX_SENT_KEY, JSON.stringify(next));
  } catch {
    // storage full: only the copy kept against a restored backup is lost
  }
  listeners.forEach((listener) => listener());
}

/**
 * The server accepted it: out of the queue, into the 30-day copy. Throws only if the queue
 * can't be written, like `removeEntry` (sending it again would then return this same payment).
 */
export function markSent(key: string, now = new Date()): void {
  const entry = fresh().find((e) => e.key === key);
  if (entry) {
    const kept: SentEntry = { ...entry, attempted: true, refused: undefined, sentAt: now.toISOString() };
    writeSent([...sentList(now.getTime()).filter((e) => e.key !== key), kept]);
  }
  removeEntry(key);
}

/** One account's payments accepted in the last 30 days, kept against a restored backup. */
export function sentOf(account: number): SentEntry[] {
  return sentList().filter((e) => e.account === account);
}

type Month = { account: number; studentId: number; forMonth: string };
const sameMonth = (e: SentEntry, m: Month) =>
  e.account === m.account && e.studentId === m.studentId && e.forMonth === m.forMonth;

/**
 * A payment deleted on purpose here (undone, or « Supprimer ce paiement »): never sent back. By
 * key, or by account, student and month (student numbers repeat between accounts).
 */
export function forgetSent(match: { key: string } | Month): void {
  writeSent(sentList().filter((e) => ("key" in match ? e.key !== match.key : !sameMonth(e, match))));
}

/** A payment corrected here (« Modifier ce paiement »): the copy follows, so a resend isn't the typo. */
export function updateSent(match: Month, change: { amount?: string; paidDate?: string }): void {
  writeSent(sentList().map((e) => (sameMonth(e, match) ? { ...e, ...change } : e)));
}

/**
 * « Renvoyer »: the payments ticked among this account's last 30 days (`keys`) go back in the
 * queue, with their own keys (the server keeps what it has, records what it lost; one deleted
 * elsewhere would come back, hence the list to untick). Returns how many.
 */
export function resendSent(account: number, keys: string[]): number {
  const chosen = new Set(keys);
  const mine = sentOf(account).filter((e) => chosen.has(e.key));
  const queued = new Set(fresh().map((e) => e.key));
  const again = mine
    .filter((e) => !queued.has(e.key))
    .map((e): OutboxEntry => {
      const entry: Partial<SentEntry> = { ...e, attempted: true, refused: undefined };
      delete entry.sentAt;
      return entry as OutboxEntry;
    });
  write([...writable(), ...again]);
  writeSent(sentList().filter((e) => !(e.account === account && chosen.has(e.key))));
  return again.length;
}

/**
 * Payments being sent by the form itself right now: the sender leaves them alone meanwhile, so the
 * same payment isn't sent twice at once (harmless, by its key, but announced twice). In memory
 * only: if the app is killed mid-request, the entry is no longer held and the sender sends it.
 */
const sendingHere = new Set<string>();

export function holdWhileSending(key: string): void {
  sendingHere.add(key);
}

export function releaseHold(key: string): void {
  sendingHere.delete(key);
}

export function isHeldHere(key: string): boolean {
  return sendingHere.has(key);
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
  if (event.key !== OUTBOX_KEY && event.key !== OUTBOX_SENT_KEY && event.key !== null) return;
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
