import { beforeEach, describe, expect, it, vi } from "vitest";
import * as endpoints from "../api/endpoints";
import { ApiError } from "../api/client";
import {
  allEntriesOf,
  cancelQueued,
  holdWhileSending,
  markAttempted,
  outboxEntries,
  queuePayment,
  queueTask,
  queueTick,
  releaseHold,
  resetOutboxForTests,
  sentOf,
  setKeptTaskDone,
} from "./outbox";
import { sendOutbox } from "./outboxSender";
import { lastSend } from "./offlineHealth";

function keep(key: string, { account = 7, forMonth = "2026-10" } = {}) {
  queuePayment({
    key, account, studentId: 13, studentName: "Amina Benali", forMonth, amount: "200", paidDate: "2026-10-20",
  });
}

beforeEach(() => {
  vi.spyOn(endpoints, "recordPayment").mockResolvedValue({} as never);
});

describe("sendOutbox", () => {
  it("sends each waiting payment with its key and its date, and forgets it once accepted", async () => {
    keep("a");
    keep("b", { forMonth: "2026-11" });
    expect(await sendOutbox(7)).toEqual({ sent: 2, refused: 0 });
    expect(endpoints.recordPayment).toHaveBeenNthCalledWith(1, 13, {
      paid_date: "2026-10-20", amount: "200", for_month: "2026-10", idempotency_key: "a",
      // The server refuses it if another account is signed in by now.
      account_id: 7,
    });
    expect(outboxEntries()).toEqual([]);
    expect(sentOf(7).map((e) => e.key)).toEqual(["a", "b"]); // kept 30 days, against a restored backup
  });

  it("only sends the signed-in account's payments: student numbers repeat between teachers", async () => {
    keep("mine", { account: 7 });
    keep("theirs", { account: 8 });
    await sendOutbox(7);
    expect(endpoints.recordPayment).toHaveBeenCalledTimes(1);
    expect(outboxEntries().map((e) => e.key)).toEqual(["theirs"]);
  });

  it("keeps a refused payment apart with the server's reason, and goes on with the next", async () => {
    keep("a");
    keep("b", { forMonth: "2026-11" });
    vi.mocked(endpoints.recordPayment).mockRejectedValueOnce(
      new ApiError(400, "Cet élève ne paie rien", "payment_student_free"),
    );
    expect(await sendOutbox(7)).toEqual({ sent: 1, refused: 1 });
    expect(outboxEntries()).toMatchObject([
      { key: "a", attempted: true, refused: { message: "Cet élève ne paie rien", code: "payment_student_free" } },
    ]);
  });

  it("puts its own words on a request the server couldn't read (422)", async () => {
    keep("a");
    vi.mocked(endpoints.recordPayment).mockRejectedValueOnce(
      new ApiError(422, [{ loc: ["body", "paid_date"], msg: "in the future", type: "value_error" }]),
    );
    await sendOutbox(7);
    expect(outboxEntries()[0]!.refused?.message).toMatch(/ardoise couldn't record this payment/i);
  });

  it("never sends a refused payment again", async () => {
    keep("a");
    vi.mocked(endpoints.recordPayment).mockRejectedValueOnce(new ApiError(409, "duplicate", "duplicate_payment"));
    await sendOutbox(7);
    await sendOutbox(7);
    expect(endpoints.recordPayment).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no network", new ApiError(0, "network", "network")],
    ["the server down", new ApiError(502, "Bad Gateway")],
    ["signed out", new ApiError(401, "Not signed in", "not_authenticated")],
    ["another account signed in", new ApiError(409, "Another account", "payment_for_another_account")],
    ["too many requests", new ApiError(429, "Too many")],
  ])("keeps everything for later with %s, and stops there", async (_case, error) => {
    keep("a");
    keep("b", { forMonth: "2026-11" });
    vi.mocked(endpoints.recordPayment).mockRejectedValueOnce(error);
    expect(await sendOutbox(7)).toEqual({ sent: 0, refused: 0 });
    expect(endpoints.recordPayment).toHaveBeenCalledTimes(1);
    expect(outboxEntries()).toMatchObject([
      // Tried: the server may have it, so it can't be taken back on the phone any more.
      { key: "a", attempted: true },
      { key: "b", attempted: false },
    ]);
    expect(outboxEntries().some((e) => e.refused)).toBe(false);
  });

  it("never sends a payment taken back on the phone while an earlier one was on its way", async () => {
    keep("a");
    keep("b", { forMonth: "2026-11" });
    let answer!: (value: never) => void;
    vi.mocked(endpoints.recordPayment).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const run = sendOutbox(7);
    await vi.waitFor(() => expect(endpoints.recordPayment).toHaveBeenCalledTimes(1));
    expect(cancelQueued("b")).toBe(true); // "b" was never tried
    answer({} as never);
    expect(await run).toEqual({ sent: 1, refused: 0 });
    expect(endpoints.recordPayment).toHaveBeenCalledTimes(1);
  });

  it("keeps a payment another tab added while this one was sending", async () => {
    keep("a");
    let answer!: (value: never) => void;
    vi.mocked(endpoints.recordPayment).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const run = sendOutbox(7);
    await vi.waitFor(() => expect(endpoints.recordPayment).toHaveBeenCalledTimes(1));
    // Another tab writes straight to storage; this tab hasn't seen it yet.
    const stored = JSON.parse(localStorage.getItem("ardoise.outbox")!);
    localStorage.setItem("ardoise.outbox", JSON.stringify([...stored, { ...stored[0], key: "other-tab", attempted: false }]));
    vi.mocked(endpoints.recordPayment).mockReturnValue(new Promise(() => {}));
    answer({} as never);
    await vi.waitFor(() => expect(outboxEntries().map((e) => e.key)).toEqual(["other-tab"]));
    void run;
  });

  it("sends one payment at a time even when asked twice at once", async () => {
    keep("a");
    const first = sendOutbox(7);
    const second = sendOutbox(7);
    await Promise.all([first, second]);
    expect(endpoints.recordPayment).toHaveBeenCalledTimes(1);
  });
});

describe("what the last sending leaves for the health panel", () => {
  it("records how many went, and why it stopped", async () => {
    keep("a");
    keep("b", { forMonth: "2026-11" });
    vi.mocked(endpoints.recordPayment)
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(new ApiError(503, "Service Unavailable"));
    await sendOutbox(7);
    expect(lastSend(7)).toMatchObject({ account: 7, sent: 1, refused: 0, stopped: "server" });
    expect(lastSend(8)).toBeNull(); // another account's panel shows nothing
  });

  it("records nothing when there was nothing to send", async () => {
    await sendOutbox(7);
    expect(lastSend(7)).toBeNull();
  });
});

describe("payments stored by an earlier version", () => {
  it("are still sent", async () => {
    localStorage.setItem(
      "ardoise.outbox",
      JSON.stringify([
        { key: "old", account: 7, studentId: 13, studentName: "Amina Benali", forMonth: "2026-10",
          amount: "200", paidDate: "2026-10-20", queuedAt: "2026-10-20T09:00:00.000Z", attempted: false },
      ]),
    );
    resetOutboxForTests();
    expect(await sendOutbox(7)).toEqual({ sent: 1, refused: 0 });
    expect(endpoints.recordPayment).toHaveBeenCalledWith(13, expect.objectContaining({ idempotency_key: "old" }));
  });
});

describe("payments the form is sending itself", () => {
  it("are left alone while it does", async () => {
    keep("a");
    holdWhileSending("a");
    expect(await sendOutbox(7)).toEqual({ sent: 0, refused: 0 });
    expect(endpoints.recordPayment).not.toHaveBeenCalled();
    releaseHold("a");
    expect(await sendOutbox(7)).toEqual({ sent: 1, refused: 0 });
  });

  it("go with the student's creation time when the phone knew it", async () => {
    queuePayment({
      key: "b", account: 7, studentId: 13, studentName: "Amina Benali", forMonth: "2026-10", amount: "200",
      paidDate: "2026-10-20", studentCreatedAt: "2026-09-01T08:00:00",
    });
    await sendOutbox(7);
    expect(endpoints.recordPayment).toHaveBeenCalledWith(13, expect.objectContaining({ student_created_at: "2026-09-01T08:00:00" }));
  });
});

describe("answers that don't come from Ardoise, and a phone out of space", () => {
  it("never refuses a payment on a page that isn't Ardoise's (a Wi-Fi login page)", async () => {
    keep("a");
    keep("b", { forMonth: "2026-11" });
    vi.mocked(endpoints.recordPayment).mockRejectedValueOnce(new ApiError(404, "Not Found", undefined, false));
    expect(await sendOutbox(7)).toEqual({ sent: 0, refused: 0 });
    expect(outboxEntries().some((e) => e.refused)).toBe(false);
    expect(lastSend(7)).toMatchObject({ stopped: "network" });
  });

  it("leaves alone, but keeps, a payment whose refusal can't even be noted, and goes on", async () => {
    keep("a");
    keep("b", { forMonth: "2026-11" });
    vi.mocked(endpoints.recordPayment)
      .mockRejectedValueOnce(new ApiError(409, "duplicate", "duplicate_payment"))
      .mockResolvedValue({} as never);
    const real = Storage.prototype.setItem;
    let calls = 0;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      // markAttempted goes through; the refusal's note finds the phone full.
      if (key === "ardoise.outbox" && ++calls === 2) throw new Error("QuotaExceededError");
      real.call(this, key, value);
    });
    expect(await sendOutbox(7)).toEqual({ sent: 1, refused: 0 }); // "b" still went
    vi.mocked(Storage.prototype.setItem).mockRestore();
    expect(outboxEntries().map((e) => e.key)).toEqual(["a"]); // kept, not marked
    // Not sent again (and refused again) every minute.
    await sendOutbox(7);
    expect(endpoints.recordPayment).toHaveBeenCalledTimes(2);
  });
});

describe("tasks and ticks kept on the phone (decision 0018)", () => {
  const task = (key: string, doneOn: string | null = null, account = 7) =>
    queueTask({ key, account, text: "Rappeler Karim", students: [{ id: 14, full_name: "Karim Bennis" }], doneOn });
  const stored = () => allEntriesOf(7);

  beforeEach(() => {
    vi.spyOn(endpoints, "createTask").mockImplementation(async (body) => ({ id: 40, done_on: body.done_on ?? null }) as never);
    vi.spyOn(endpoints, "setTaskDone").mockResolvedValue({} as never);
  });

  it("are sent even when no payment waits, in the order they were kept, with key and account", async () => {
    task("t1", "2026-11-28");
    queueTick({ account: 7, taskId: 3, text: "Appeler", done: true, on: "2026-11-28" });
    expect(await sendOutbox(7)).toEqual({ sent: 0, refused: 0, tasksSent: 2 });
    expect(endpoints.createTask).toHaveBeenCalledWith({
      text: "Rappeler Karim", student_ids: [14], done_on: "2026-11-28", idempotency_key: "t1", account_id: 7,
    });
    expect(endpoints.setTaskDone).toHaveBeenCalledWith(3, { done: true, on: "2026-11-28", account_id: 7 });
    expect(stored()).toEqual([]);
    // The health panel's « Dernier envoi » speaks of payments only.
    expect(lastSend(7)).toBeNull();
  });

  it("send the teacher's tick on its own when a resend comes back as first stored", async () => {
    task("t1");
    markAttempted("t1"); // tried, the answer lost
    setKeptTaskDone("t1", "2026-11-28");
    vi.mocked(endpoints.createTask).mockResolvedValueOnce({ id: 40, done_on: null } as never);
    await sendOutbox(7);
    expect(endpoints.setTaskDone).toHaveBeenCalledWith(40, { done: true, on: "2026-11-28", account_id: 7 });
    expect(stored()).toEqual([]);
  });

  it("leave alone a tick made on another device meanwhile: the phone changed nothing", async () => {
    task("t1");
    markAttempted("t1"); // tried, the answer lost; then ticked on a computer
    vi.mocked(endpoints.createTask).mockResolvedValueOnce({ id: 40, done_on: "2026-11-27" } as never);
    expect(await sendOutbox(7)).toEqual({ sent: 0, refused: 0, tasksSent: 1 });
    expect(endpoints.setTaskDone).not.toHaveBeenCalled();
    expect(stored()).toEqual([]);
  });

  it("never let a create or a tick that doesn't answer hold up the payments behind it", async () => {
    vi.useFakeTimers();
    task("t1");
    keep("p1");
    // No answer at all: the request is given up (a status 0 ApiError, as the client throws it).
    vi.mocked(endpoints.createTask).mockImplementationOnce(
      () => new Promise((_, reject) => setTimeout(() => reject(new ApiError(0, "Timed out")), 15_000)),
    );
    const run = sendOutbox(7);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await run).toEqual({ sent: 0, refused: 0 });
    // Kept, with its key, and the next run sends both.
    expect(await sendOutbox(7)).toEqual({ sent: 1, refused: 0, tasksSent: 1 });
    vi.useRealTimers();
  });

  it("go on with the rest when the phone can't note what the server accepted", async () => {
    task("t1");
    keep("p1");
    markAttempted("t1");
    setKeptTaskDone("t1", "2026-11-28");
    vi.mocked(endpoints.createTask).mockResolvedValue({ id: 40, done_on: null } as never);
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (value.includes('"kind":"tick"')) throw new Error("QuotaExceededError");
      real.call(this, key, value);
    });
    await sendOutbox(7);
    await sendOutbox(7);
    // Sent once, skipped afterwards in this session; the payment behind it went.
    expect(endpoints.createTask).toHaveBeenCalledTimes(1);
    expect(endpoints.recordPayment).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it("don't lose a tick folded into a task while its create was on its way", async () => {
    task("t1");
    vi.mocked(endpoints.createTask).mockImplementationOnce(async () => {
      setKeptTaskDone("t1", "2026-11-28");
      return { id: 40, done_on: null } as never;
    });
    await sendOutbox(7);
    expect(endpoints.setTaskDone).toHaveBeenCalledWith(40, { done: true, on: "2026-11-28", account_id: 7 });
  });

  it("drop a tick for a task deleted meanwhile, and keep a refused task apart", async () => {
    queueTick({ account: 7, taskId: 3, text: "Appeler", done: true, on: "2026-11-28" });
    task("t1");
    vi.mocked(endpoints.setTaskDone).mockRejectedValueOnce(new ApiError(404, "Deleted.", "task_not_found"));
    vi.mocked(endpoints.createTask).mockRejectedValueOnce(new ApiError(404, "No such student.", "student_not_found"));
    expect(await sendOutbox(7)).toEqual({ sent: 0, refused: 0, tasksSent: 1, tasksRefused: 1 });
    expect(stored()).toEqual([expect.objectContaining({ key: "t1", refused: { message: "No such student.", code: "student_not_found" } })]);
  });

  it("stay kept, with payments, when the server can't be reached", async () => {
    task("t1");
    keep("p1");
    vi.mocked(endpoints.createTask).mockRejectedValueOnce(new ApiError(0, "Network error"));
    expect(await sendOutbox(7)).toEqual({ sent: 0, refused: 0 });
    expect(endpoints.recordPayment).not.toHaveBeenCalled();
    expect(stored().map((e) => [e.key, e.attempted])).toEqual([
      ["t1", true],
      ["p1", false],
    ]);
  });
});
