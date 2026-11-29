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

/**
 * A task created on the phone (decision 0018), `kind: "task", v: 1`: what was typed, who it is
 * about, and the done state the teacher wants (every tick on it is folded in here). Sent as a
 * create with its key; if the server answers with another done state (a resend of a create
 * already stored), the entry becomes a `tick` for the id the server gave.
 */
export type TaskEntry = {
  kind: "task";
  v: 1;
  key: string;
  account: number;
  text: string;
  students: { id: number; full_name: string }[];
  /** `YYYY-MM-DD` it was ticked on the phone, or null while to do. */
  doneOn: string | null;
  /**
   * Ticked or unticked on the phone after a sending was tried: the server may hold the task as
   * first sent, so a different done state in its answer is the phone's to send as a tick.
   * Absent (false) otherwise: a difference then comes from another device, and is left alone.
   */
  changedAfterTry?: boolean;
  queuedAt: string;
  attempted: boolean;
  refused?: { message: string; code?: string };
};

/**
 * A tick of a task the server already has, `kind: "tick", v: 1`: done (on the phone's day) or not.
 * Only the latest per task is kept: sent twice it changes nothing more, and the last one wins.
 */
export type TickEntry = {
  kind: "tick";
  v: 1;
  key: string;
  account: number;
  taskId: number;
  /** For the list of what couldn't be sent: the tick itself has no text. */
  text: string;
  done: boolean;
  on: string;
  queuedAt: string;
  attempted: boolean;
  refused?: { message: string; code?: string };
};

/** Everything the queue can hold: payments, tasks created here, ticks. */
export type KeptEntry = OutboxEntry | TaskEntry | TickEntry;

const listeners = new Set<() => void>();
let snapshot: OutboxEntry[] | null = null;
let allSnapshot: KeptEntry[] | null = null;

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

function asTask(raw: unknown): TaskEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  if (e.kind !== "task" || e.v !== 1) return null;
  if (typeof e.key !== "string" || typeof e.account !== "number" || typeof e.text !== "string") return null;
  if (!Array.isArray(e.students) || typeof e.queuedAt !== "string") return null;
  if (e.doneOn !== null && typeof e.doneOn !== "string") return null;
  return { ...(e as unknown as TaskEntry), attempted: e.attempted === true };
}

function asTick(raw: unknown): TickEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  if (e.kind !== "tick" || e.v !== 1) return null;
  if (typeof e.key !== "string" || typeof e.account !== "number" || typeof e.taskId !== "number") return null;
  if (typeof e.done !== "boolean" || typeof e.on !== "string" || typeof e.queuedAt !== "string") return null;
  return { ...(e as unknown as TickEntry), text: typeof e.text === "string" ? e.text : "", attempted: e.attempted === true };
}

/** Any entry this version knows, of any kind. */
function asKept(raw: unknown): KeptEntry | null {
  return asPayment(raw) ?? asTask(raw) ?? asTick(raw);
}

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

/** Every entry of every kind this version knows, as storage holds them now. */
function freshAll(): KeptEntry[] {
  return stored()
    .entries.map(asKept)
    .filter((e): e is KeptEntry => e !== null);
}

/** For rendering: the same array until something changes, as React needs. */
function read(): OutboxEntry[] {
  snapshot ??= fresh();
  return snapshot;
}

function readAll(): KeptEntry[] {
  allSnapshot ??= freshAll();
  return allSnapshot;
}

/** Throws when storage is blocked or full: the caller must not say the payment is kept. */
function write(next: unknown[]): void {
  localStorage.setItem(OUTBOX_KEY, JSON.stringify(next));
  snapshot = next.map(asPayment).filter((e): e is OutboxEntry => e !== null);
  allSnapshot = next.map(asKept).filter((e): e is KeptEntry => e !== null);
  listeners.forEach((listener) => listener());
}

/** The key of any entry this version knows (keys are UUIDs: no two kinds share one). */
const keyOf = (raw: unknown) => asKept(raw)?.key;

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

function update(key: string, change: <E extends KeptEntry>(e: E) => E): void {
  write(writable().map((raw) => (keyOf(raw) === key ? change(asKept(raw)!) : raw)));
}

/**
 * One account's entries of every kind, in the order they were kept: what the sender goes
 * through. Payment screens read payments only (`entriesOf`, `useOutbox`).
 */
export function allEntriesOf(account: number): KeptEntry[] {
  return freshAll().filter((e) => e.account === account);
}

/** Keep a task created on the phone (decision 0018). Throws if it couldn't be stored. */
export function queueTask(
  entry: Omit<TaskEntry, "queuedAt" | "attempted" | "kind" | "v">,
  { attempted = false, now = new Date() }: { attempted?: boolean; now?: Date } = {},
): TaskEntry {
  const kept: TaskEntry = { kind: "task", v: 1, ...entry, queuedAt: now.toISOString(), attempted };
  write([...writable(), kept]);
  askToKeepStorage();
  return kept;
}

/**
 * Keep a tick of a task the server has. Any earlier tick of the same task by the same account is
 * replaced: only the latest counts. Throws if it couldn't be stored.
 */
export function queueTick(
  tick: { account: number; taskId: number; text: string; done: boolean; on: string },
  now = new Date(),
): TickEntry {
  const kept: TickEntry = { kind: "tick", v: 1, key: newPaymentKey(), ...tick, queuedAt: now.toISOString(), attempted: false };
  const others = writable().filter((raw) => {
    const e = asTick(raw);
    return !(e && e.account === tick.account && e.taskId === tick.taskId);
  });
  write([...others, kept]);
  askToKeepStorage();
  return kept;
}

/**
 * A tick of a task created here and not sent yet: folded into it, whether tried or not. False
 * when it has just been sent (the screen hasn't caught up): tick it again once it shows.
 */
export function setKeptTaskDone(key: string, doneOn: string | null): boolean {
  if (!writable().some((raw) => asTask(raw)?.key === key)) return false;
  update(key, (e) => ({ ...e, doneOn, ...(e.attempted ? { changedAfterTry: true } : {}) }));
  return true;
}

/**
 * A task created here, edited before any sending was tried (decision 0020): the server has never
 * seen it, so the entry is simply rewritten. False once a sending was tried (the server may hold
 * it as first sent) or when it has just been sent: it can be edited once the list shows it sent.
 */
export function editKeptTask(key: string, change: { text: string; students: TaskEntry["students"] }): boolean {
  const entry = asTask(writable().find((raw) => keyOf(raw) === key));
  if (!entry || entry.attempted || entry.refused) return false;
  update(key, (e) => ({ ...e, text: change.text, students: change.students }));
  return true;
}

/**
 * A task created here, deleted before any sending was tried (decision 0020): taken out of the
 * queue, nothing to tell the server. False once a sending was tried, as for `editKeptTask`.
 */
export function deleteKeptTask(key: string): boolean {
  const entry = asTask(writable().find((raw) => keyOf(raw) === key));
  if (!entry || entry.attempted || entry.refused) return false;
  removeEntry(key);
  takenBackHere.add(key);
  return true;
}

/**
 * Tasks deleted on the phone (`deleteKeptTask`), so the list doesn't take their leaving the queue
 * for a sending and keep them on screen (`useTaskList`). In memory: only this tab's screens care.
 */
const takenBackHere = new Set<string>();

export function wasTakenBack(key: string): boolean {
  return takenBackHere.has(key);
}

/**
 * A task created here, accepted by the server with another done state than the teacher's (a
 * resend of a create stored before the tick): in one write, the task becomes a tick for the id
 * the server gave, sent next. Returns the tick's key.
 */
export function replaceWithTick(key: string, taskId: number): string | null {
  const entry = asTask(writable().find((raw) => keyOf(raw) === key));
  if (!entry) return null;
  const tick: TickEntry = {
    kind: "tick", v: 1, key: newPaymentKey(), account: entry.account, taskId, text: entry.text,
    done: entry.doneOn !== null, on: entry.doneOn ?? entry.queuedAt.slice(0, 10),
    queuedAt: entry.queuedAt, attempted: false,
  };
  write(writable().map((raw) => (keyOf(raw) === key ? tick : raw)));
  return tick.key;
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
  allSnapshot = null;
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

/** Every payment, re-rendering when one is added, sent, refused or removed. */
export function useOutbox(): OutboxEntry[] {
  return useSyncExternalStore(subscribe, read);
}

/** Every entry of every kind (tasks and ticks too), re-rendering on any change. */
export function useOutboxAll(): KeptEntry[] {
  return useSyncExternalStore(subscribe, readAll);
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
  allSnapshot = null;
  takenBackHere.clear();
}
