import { afterEach, describe, expect, it, vi } from "vitest";
import { clearOfflineData } from "./offlineData";
import {
  OUTBOX_DAMAGED_KEY,
  OUTBOX_KEY,
  allEntriesOf,
  cancelQueued,
  deleteKeptTask,
  editKeptTask,
  entriesOf,
  markAttempted,
  markRefused,
  newPaymentKey,
  outboxDamaged,
  outboxEntries,
  forgetSent,
  markSent,
  removeEntry,
  queuePayment,
  queueTask,
  queueTick,
  replaceWithTick,
  resendSent,
  setKeptTaskDone,
  sentOf,
  updateSent,
  resetOutboxForTests,
  sumAmounts,
  wasTakenBack,
} from "./outbox";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function keep(key: string, account = 7) {
  return queuePayment({
    key, account, studentId: 13, studentName: "Amina Benali", forMonth: "2026-10", amount: "200", paidDate: "2026-10-20",
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("the outbox", () => {
  it("survives a page load", () => {
    keep("a");
    resetOutboxForTests(); // as a fresh start of the app would
    expect(outboxEntries().map((e) => e.key)).toEqual(["a"]);
  });

  it("survives the wipe of the stored screens on sign-in, sign-out and an expired session", async () => {
    // The screens can be fetched again; a payment typed in class can't.
    keep("a");
    await clearOfflineData();
    resetOutboxForTests();
    expect(outboxEntries()).toHaveLength(1);
  });

  it("gives each account only its own payments", () => {
    keep("mine", 7);
    keep("theirs", 8);
    expect(entriesOf(7).map((e) => e.key)).toEqual(["mine"]);
  });

  it("lets a payment be taken back only while it was never sent", () => {
    keep("a");
    keep("b");
    markAttempted("b");
    expect(cancelQueued("a")).toBe(true);
    // Once a sending was tried, the server may have it: taken back from the student's page.
    expect(cancelQueued("b")).toBe(false);
    expect(outboxEntries().map((e) => e.key)).toEqual(["b"]);
  });

  it("asks the browser to keep its storage once a payment is kept", () => {
    const persist = vi.fn().mockResolvedValue(true);
    vi.stubGlobal("navigator", { ...navigator, storage: { persist } });
    keep("a");
    expect(persist).toHaveBeenCalled();
  });
});

describe("sumAmounts", () => {
  it("adds money in cents, never in floats", () => {
    expect(sumAmounts(["0.1", "0.2"])).toBe("0.30");
    expect(sumAmounts(["199.5", "300", "250.25"])).toBe("749.75");
    expect(sumAmounts([])).toBe("0.00");
  });
});

describe("newPaymentKey", () => {
  it("is a random UUID", () => {
    expect(newPaymentKey()).toMatch(UUID);
    expect(newPaymentKey()).not.toBe(newPaymentKey());
  });

  it("is still one where randomUUID is missing (plain http on a local network)", () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    expect(newPaymentKey()).toMatch(UUID);
  });
});

describe("the stored format (it must outlive the version that wrote it)", () => {
  const today = {
    kind: "payment", v: 1, key: "k1", account: 7, studentId: 13, studentName: "Amina Benali",
    forMonth: "2026-10", amount: "200", paidDate: "2026-10-20", queuedAt: "2026-10-20T09:00:00.000Z",
    attempted: false,
  };

  it("reads a payment exactly as this version stores it, and the first, unlabelled ones", () => {
    const unlabelled: Record<string, unknown> = { ...today };
    delete unlabelled.kind;
    delete unlabelled.v;
    localStorage.setItem(OUTBOX_KEY, JSON.stringify([today, { ...unlabelled, key: "k0" }]));
    resetOutboxForTests();
    expect(outboxEntries().map((e) => [e.key, e.kind, e.v])).toEqual([
      ["k1", "payment", 1],
      ["k0", "payment", 1],
    ]);
  });

  it("stores what it keeps with its kind and version", () => {
    keep("a");
    expect(JSON.parse(localStorage.getItem(OUTBOX_KEY)!)[0]).toMatchObject({ kind: "payment", v: 1, key: "a" });
  });

  it("leaves entries it doesn't know untouched, and never lists or sends them", () => {
    const newer = { kind: "task", v: 1, key: "t1", account: 7, text: "Vérifier" };
    const later = { ...today, v: 2, key: "k2" };
    localStorage.setItem(OUTBOX_KEY, JSON.stringify([newer, today, later]));
    resetOutboxForTests();
    expect(outboxEntries().map((e) => e.key)).toEqual(["k1"]);
    keep("a");
    removeEntry("k1");
    expect(JSON.parse(localStorage.getItem(OUTBOX_KEY)!)).toEqual([newer, later, expect.objectContaining({ key: "a" })]);
  });

  const setAside = () =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith(`${OUTBOX_DAMAGED_KEY}.`))
      .map((k) => localStorage.getItem(k));

  it("sets an unreadable list aside, each one under its own key, instead of writing over it", () => {
    localStorage.setItem(OUTBOX_KEY, "[{not json");
    resetOutboxForTests();
    expect(outboxEntries()).toEqual([]);
    expect(outboxDamaged()).toBe(true);
    keep("a");
    expect(setAside()).toEqual(["[{not json"]);
    // A second damaged list is set aside too, never dropped.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 1000);
    localStorage.setItem(OUTBOX_KEY, "garbage");
    outboxEntries();
    expect(setAside().sort()).toEqual(["[{not json", "garbage"]);
    vi.restoreAllMocks();
  });

  it("never writes over an unreadable list it couldn't set aside", () => {
    localStorage.setItem(OUTBOX_KEY, "[{trunc");
    resetOutboxForTests();
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (key.startsWith(OUTBOX_DAMAGED_KEY)) throw new Error("QuotaExceededError");
      real.call(this, key, value);
    });
    // The payment form turns this into « Le paiement n'a pas pu être gardé ».
    expect(() => keep("a")).toThrow();
    expect(localStorage.getItem(OUTBOX_KEY)).toBe("[{trunc");
    vi.restoreAllMocks();
  });

  it("leaves a list in a format it doesn't know exactly where it is, and writes nothing over it", () => {
    // A newer version that stored the list as an object, then rolled back.
    const newer = JSON.stringify({ v: 2, entries: [{ key: "p" }] });
    localStorage.setItem(OUTBOX_KEY, newer);
    resetOutboxForTests();
    expect(outboxEntries()).toEqual([]);
    expect(outboxDamaged()).toBe(true);
    expect(() => keep("a")).toThrow();
    expect(localStorage.getItem(OUTBOX_KEY)).toBe(newer);
    expect(setAside()).toEqual([]);
  });
});

describe("the 30-day copy of sent payments (against a restored server backup)", () => {
  it("keeps a sent payment out of the queue, for 30 days", () => {
    keep("a");
    markSent("a", new Date("2026-11-01T10:00:00Z"));
    expect(outboxEntries()).toEqual([]);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-20T10:00:00Z"));
    expect(sentOf(7).map((e) => e.key)).toEqual(["a"]);
    vi.setSystemTime(new Date("2026-12-02T10:00:00Z"));
    expect(sentOf(7)).toEqual([]);
    vi.useRealTimers();
  });

  it("sends them all again with their own keys, never twice in the queue, for this account only", () => {
    keep("a");
    keep("b", 8);
    markSent("a");
    markSent("b");
    keep("a2");
    expect(resendSent(7, ["a", "b"])).toBe(1); // "b" is account 8's: never this account's to send
    expect(outboxEntries().map((e) => [e.key, e.attempted])).toEqual([
      ["a2", false],
      ["a", true],
    ]);
    expect(sentOf(7)).toEqual([]);
    expect(sentOf(8).map((e) => e.key)).toEqual(["b"]);
  });

  it("forgets a payment deleted on purpose, by its key or its student and month", () => {
    keep("a");
    queuePayment({
      key: "b", account: 7, studentId: 14, studentName: "Karim", forMonth: "2026-11", amount: "200", paidDate: "2026-11-20",
    });
    markSent("a");
    markSent("b");
    forgetSent({ key: "a" });
    forgetSent({ account: 7, studentId: 14, forMonth: "2026-11" });
    expect(sentOf(7)).toEqual([]);
  });
});

describe("the copy follows what is done in the app", () => {
  it("follows a correction, and forgets only this account's month", () => {
    keep("a");
    keep("b", 9); // another account, same student number and month
    markSent("a");
    markSent("b");
    updateSent({ account: 7, studentId: 13, forMonth: "2026-10" }, { amount: "300", paidDate: "2026-10-21" });
    expect(sentOf(7)[0]).toMatchObject({ amount: "300", paidDate: "2026-10-21" });
    expect(sentOf(9)[0]).toMatchObject({ amount: "200" });
    forgetSent({ account: 9, studentId: 13, forMonth: "2026-10" });
    expect(sentOf(7)).toHaveLength(1);
    expect(sentOf(9)).toEqual([]);
  });

  it("treats an unreadable sending date as expired, never as kept forever", () => {
    keep("a");
    markSent("a");
    const stored = JSON.parse(localStorage.getItem("ardoise.outbox.sent")!);
    localStorage.setItem("ardoise.outbox.sent", JSON.stringify([{ ...stored[0], sentAt: "nonsense" }]));
    expect(sentOf(7)).toEqual([]);
  });
});

describe("tasks and ticks in the same queue (decision 0018)", () => {
  const task = (key: string, account = 7) =>
    queueTask({ key, account, text: "Rappeler Karim", students: [], doneOn: null });

  it("live beside payments: neither kind's writes touch the other", () => {
    task("t1");
    keep("p1");
    queueTick({ account: 7, taskId: 3, text: "Appeler", done: true, on: "2026-11-28" });
    removeEntry("p1");
    cancelQueued("nothing");
    expect(allEntriesOf(7).map((e) => e.kind)).toEqual(["task", "tick"]);
    expect(entriesOf(7)).toEqual([]); // payment screens see payments only
    keep("p2");
    setKeptTaskDone("t1", "2026-11-28");
    expect(entriesOf(7).map((e) => e.key)).toEqual(["p2"]);
    resetOutboxForTests(); // a fresh start of the app
    expect(allEntriesOf(7).map((e) => e.key)).toEqual(["t1", expect.any(String), "p2"]);
  });

  it("keep only the latest tick of a task, per account", () => {
    queueTick({ account: 7, taskId: 3, text: "Appeler", done: true, on: "2026-11-27" });
    queueTick({ account: 8, taskId: 3, text: "Autre", done: true, on: "2026-11-27" });
    queueTick({ account: 7, taskId: 3, text: "Appeler", done: false, on: "2026-11-28" });
    expect(allEntriesOf(7)).toEqual([expect.objectContaining({ kind: "tick", done: false, on: "2026-11-28" })]);
    expect(allEntriesOf(8)).toHaveLength(1);
  });

  it("fold a tick into a task not sent yet, and say when it has just gone", () => {
    task("t1");
    expect(setKeptTaskDone("t1", "2026-11-28")).toBe(true);
    expect(allEntriesOf(7)[0]).toMatchObject({ doneOn: "2026-11-28" });
    removeEntry("t1");
    expect(setKeptTaskDone("t1", null)).toBe(false);
    expect(allEntriesOf(7)).toEqual([]);
  });

  it("edit or delete a task kept here until a sending is tried, never after (decision 0020)", () => {
    task("t1");
    task("t2");
    task("t3");
    keep("p1");
    const karim = [{ id: 14, full_name: "Karim Bennis" }];
    expect(editKeptTask("t1", { text: "Rappeler Karim lundi", students: karim })).toBe(true);
    expect(deleteKeptTask("t2")).toBe(true);
    expect(wasTakenBack("t2")).toBe(true);
    expect(allEntriesOf(7)).toEqual([
      expect.objectContaining({ key: "t1", text: "Rappeler Karim lundi", students: karim, attempted: false }),
      expect.objectContaining({ key: "t3" }),
      expect.objectContaining({ key: "p1" }),
    ]);
    // Tried: the server may hold it as first sent. Refused: listed apart, to be checked.
    markAttempted("t1");
    markRefused("t3", { message: "Refusée" });
    for (const key of ["t1", "t3", "p1", "gone"]) {
      expect(editKeptTask(key, { text: "Autre", students: [] })).toBe(false);
      expect(deleteKeptTask(key)).toBe(false);
    }
    expect(allEntriesOf(7).map((e) => [e.key, "text" in e ? e.text : null])).toEqual([
      ["t1", "Rappeler Karim lundi"],
      ["t3", "Rappeler Karim"],
      ["p1", null],
    ]);
  });

  it("turn a task into a tick for the id the server gave, in its place", () => {
    task("t1");
    keep("p1");
    setKeptTaskDone("t1", "2026-11-28");
    const tick = replaceWithTick("t1", 40);
    expect(allEntriesOf(7)).toEqual([
      expect.objectContaining({ kind: "tick", key: tick, taskId: 40, done: true, on: "2026-11-28", text: "Rappeler Karim" }),
      expect.objectContaining({ key: "p1" }),
    ]);
  });
});
