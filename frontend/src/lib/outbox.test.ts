import { afterEach, describe, expect, it, vi } from "vitest";
import { clearOfflineData } from "./offlineData";
import {
  OUTBOX_DAMAGED_KEY,
  OUTBOX_KEY,
  cancelQueued,
  entriesOf,
  markAttempted,
  newPaymentKey,
  outboxDamaged,
  outboxEntries,
  removeEntry,
  queuePayment,
  resetOutboxForTests,
  sumAmounts,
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
