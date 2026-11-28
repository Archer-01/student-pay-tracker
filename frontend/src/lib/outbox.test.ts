import { afterEach, describe, expect, it, vi } from "vitest";
import { clearOfflineData } from "./offlineData";
import {
  cancelQueued,
  entriesOf,
  markAttempted,
  newPaymentKey,
  outboxEntries,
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
