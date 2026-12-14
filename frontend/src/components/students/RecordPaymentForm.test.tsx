import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "../../test/render";
import * as endpoints from "../../api/endpoints";
import { ApiError } from "../../api/client";
import { SignedIn } from "../../test/auth";
import { reportOffline } from "../../lib/connectivity";
import { isHeldHere, markRefused, outboxEntries, queuePayment, sentOf } from "../../lib/outbox";
import { RecordPaymentForm } from "./RecordPaymentForm";

const today = (() => {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
})();

function student(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: 13, full_name: "Amina Benali", monthly_price: "250.00", months_overdue: 1,
    amount_owed: "250.00", price_status: "priced", next_expected_date: "2026-11-05", created_at: "2026-09-01T08:00:00", ...over,
  };
}

/** Joined in September; paid 200 for September; October is owed. */
const ledger = {
  student_id: 13, as_of: "2026-10-20", cumulative_drift: 0,
  entries: [
    { cycle_number: 0, expected_due_date: "2026-09-05", paid_date: "2026-09-05", days_late: 0, amount: "200.00", cumulative_drift: 0, suspended: false, waived: false },
    { cycle_number: 1, expected_due_date: "2026-10-05", paid_date: null, days_late: null, amount: null, cumulative_drift: 0, suspended: false, waived: false },
  ],
};

const onSuccess = vi.fn();
const onKept = vi.fn();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

beforeEach(() => {
  onSuccess.mockReset();
  onKept.mockReset();
  vi.spyOn(endpoints, "recordPayment").mockResolvedValue({ student_id: 13, cycle_number: 1, amount: "200.00" } as never);
  vi.spyOn(endpoints, "getStudent").mockResolvedValue(student() as never);
  vi.spyOn(endpoints, "getLedger").mockResolvedValue(ledger as never);
});

function renderForm(props: { initialMonth?: string } = {}) {
  renderWithProviders(
    <SignedIn>
      <RecordPaymentForm studentId={13} onSuccess={onSuccess} onKept={onKept} onCancel={vi.fn()} {...props} />
    </SignedIn>,
  );
}

/** A payment waiting on the phone for Amina, as the form would have kept it. */
function kept(forMonth: string) {
  queuePayment({
    key: `k-${forMonth}`, account: 7, studentId: 13, studentName: "Amina Benali",
    forMonth, amount: "200", paidDate: "2026-10-20",
  });
}

/** The form has loaded: the usual amount is a line, not a field, so the keyboard stays shut. */
const formLoaded = () => screen.findByRole("button", { name: /change the amount/i });

/** The teacher's tap on « Modifier le montant »: the line becomes the field. */
async function editAmount() {
  await userEvent.click(await formLoaded());
  return screen.getByRole("textbox", { name: /amount/i });
}

/** A payment of 200 each time, then a price (set per test) the last one is compared with. */
const paidOnce = (amount: string) => ({
  ...ledger,
  entries: [{ ...ledger.entries[0]!, amount }, ledger.entries[1]!],
});

describe("RecordPaymentForm", () => {
  it("opens filled in: oldest unpaid month, last amount paid, today", async () => {
    renderForm();
    // Not the 250 price: they pay 200. Shown as a line, with no field to tap.
    expect(await screen.findByText("200 DH · same as last time")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /amount/i })).toBeNull();
    expect(screen.queryByText(/up to/i)).toBeNull();
    expect(screen.getByRole("radio", { name: "October 2026" })).toBeChecked();
    expect(screen.getByRole("radio", { name: /today/i })).toBeChecked();
  });

  it("records in one tap in the usual case", async () => {
    renderForm();
    await userEvent.click(await screen.findByRole("button", { name: /^record 200\sDH$/i }));
    await waitFor(() =>
      expect(endpoints.recordPayment).toHaveBeenCalledWith(13, {
        paid_date: today,
        amount: "200",
        for_month: "2026-10",
        // So a request lost on the way can be sent again safely (decision 0017).
        idempotency_key: expect.stringMatching(UUID),
        // Refused under another account (another tab), or for another student with this number.
        account_id: 7,
        student_created_at: "2026-09-01T08:00:00",
      }),
    );
    // The cycle comes back with it, so the confirmation can offer to undo exactly this payment.
    expect(onSuccess).toHaveBeenCalledWith("200", "Amina Benali", 1, expect.stringMatching(UUID));
  });

  it("offers the next month in advance, after the months owed", async () => {
    renderForm();
    await formLoaded();
    expect(screen.getByRole("radio", { name: /November 2026.*in advance/i })).not.toBeChecked();
  });

  it("refuses more than the monthly price before sending anything", async () => {
    renderForm();
    const field = await editAmount();
    await userEvent.clear(field);
    await userEvent.type(field, "300");
    await userEvent.click(screen.getByRole("button", { name: /record 300/i }));
    expect(await screen.findByText(/more than this student's monthly price/i)).toBeInTheDocument();
    expect(endpoints.recordPayment).not.toHaveBeenCalled();
  });

  it("refuses an amount that is not a plain number, even one Number() reads", async () => {
    renderForm();
    const field = await editAmount();
    await userEvent.keyboard("1e2");
    await userEvent.click(screen.getByRole("button", { name: /^record/i }));
    expect(await screen.findByText(/enter an amount greater than 0/i)).toBeInTheDocument();
    expect(endpoints.recordPayment).not.toHaveBeenCalled();
    expect(field).toHaveValue("1e2");
  });

  it("puts focus on the amount, selected, when it is refused, to be retyped", async () => {
    renderForm();
    const field = await editAmount();
    await userEvent.keyboard("300");
    await userEvent.click(screen.getByRole("button", { name: /record 300/i }));
    await screen.findByText(/more than this student's monthly price/i);
    expect(field).toHaveFocus();
    expect((field as HTMLInputElement).selectionStart).toBe(0);
    expect((field as HTMLInputElement).selectionEnd).toBe(3);
  });

  it("says the student has no price, not that they are up to date, when nothing is owed", async () => {
    vi.mocked(endpoints.getStudent).mockResolvedValue(
      student({ monthly_price: "0.00", months_overdue: 0, amount_owed: "0.00", price_status: "unset" }) as never,
    );
    renderForm();
    await formLoaded();
    expect(screen.getByText("No price")).toBeInTheDocument();
    expect(screen.queryByText("Up to date")).toBeNull();
  });

  it("still says up to date for a priced student who owes nothing", async () => {
    vi.mocked(endpoints.getStudent).mockResolvedValue(
      student({ months_overdue: 0, amount_owed: "0.00", price_status: "priced" }) as never,
    );
    renderForm();
    await formLoaded();
    expect(screen.getByText("Up to date")).toBeInTheDocument();
  });

  it("accepts a French decimal comma and sends a decimal point", async () => {
    renderForm();
    const field = await editAmount();
    await userEvent.clear(field);
    await userEvent.type(field, "199,5");
    await userEvent.click(screen.getByRole("button", { name: /record/i }));
    await waitFor(() =>
      expect(endpoints.recordPayment).toHaveBeenCalledWith(13, expect.objectContaining({ amount: "199.5" })),
    );
  });

  it("refuses a paid date in the future before the server can answer in English", async () => {
    renderForm();
    await formLoaded();
    await userEvent.click(screen.getByRole("radio", { name: /another date/i }));
    await userEvent.type(screen.getByLabelText(/paid date/i), "2999-01-01");
    await userEvent.click(screen.getByRole("button", { name: /record 200/i }));
    expect(await screen.findByText(/can't be in the future/i)).toBeInTheDocument();
    expect(endpoints.recordPayment).not.toHaveBeenCalled();
  });

  it("has no cap when the student has no price", async () => {
    vi.mocked(endpoints.getStudent).mockResolvedValue(student({ monthly_price: "0.00" }) as never);
    renderForm();
    const field = await editAmount();
    expect(screen.queryByText(/up to/i)).toBeNull();
    await userEvent.clear(field);
    await userEvent.type(field, "450");
    await userEvent.click(screen.getByRole("button", { name: /record 450/i }));
    await waitFor(() => expect(endpoints.recordPayment).toHaveBeenCalled());
  });

  it("starts on the month it was opened for, when that month can be paid", async () => {
    renderForm({ initialMonth: "2026-11" });
    await formLoaded();
    expect(screen.getByRole("radio", { name: /November 2026/i })).toBeChecked();
  });
});

describe("RecordPaymentForm's amount line", () => {
  it("records the usual amount with nothing typed, and never shows the field", async () => {
    renderForm();
    await userEvent.click(await screen.findByRole("button", { name: /^record 200\sDH$/i }));
    await waitFor(() => expect(endpoints.recordPayment).toHaveBeenCalledWith(13, expect.objectContaining({ amount: "200" })));
    expect(screen.queryByRole("textbox", { name: /amount/i })).toBeNull();
  });

  it("turns into the field with the cap, selected and focused, when the amount is to be changed", async () => {
    renderForm();
    const field = await editAmount();
    expect(field).toHaveValue("200");
    expect(field).toHaveFocus();
    expect((field as HTMLInputElement).selectionStart).toBe(0);
    expect((field as HTMLInputElement).selectionEnd).toBe(3);
    // The cap is said with the field; the line, and its button, are gone.
    expect(screen.getByText("Up to 250 DH")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /change the amount/i })).toBeNull();
    // Typing replaces what was offered, and the button says what will be sent.
    await userEvent.keyboard("180");
    expect(field).toHaveValue("180");
    await userEvent.click(screen.getByRole("button", { name: /^record 180\sDH$/i }));
    await waitFor(() => expect(endpoints.recordPayment).toHaveBeenCalledWith(13, expect.objectContaining({ amount: "180" })));
    expect(onSuccess).toHaveBeenCalledWith("180", "Amina Benali", 1, expect.stringMatching(UUID));
  });

  it("sends the original string of an amount with cents, never a number", async () => {
    vi.mocked(endpoints.getLedger).mockResolvedValue(paidOnce("199.50") as never);
    renderForm();
    // Shown as money (« 199,50 DH » in French); "199.50" is what goes to the server.
    expect(await screen.findByText(/^199[.,]50\sDH · same as last time$/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /^record 199[.,]50\sDH$/i }));
    await waitFor(() => expect(endpoints.recordPayment).toHaveBeenCalledWith(13, expect.objectContaining({ amount: "199.50" })));
  });

  it("says it is the monthly price, not the last payment, when the last one is above the price", async () => {
    vi.mocked(endpoints.getLedger).mockResolvedValue(paidOnce("300.00") as never);
    renderForm();
    expect(await screen.findByText(/^250\sDH · monthly price$/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /^record 250\sDH$/i }));
    await waitFor(() => expect(endpoints.recordPayment).toHaveBeenCalledWith(13, expect.objectContaining({ amount: "250" })));
  });

  it("says it is the monthly price for a first payment", async () => {
    vi.mocked(endpoints.getLedger).mockResolvedValue({ ...ledger, entries: [ledger.entries[1]!] } as never);
    renderForm();
    expect(await screen.findByText(/^250\sDH · monthly price$/)).toBeInTheDocument();
  });

  it("says same as last time when the last payment is exactly the price", async () => {
    vi.mocked(endpoints.getLedger).mockResolvedValue(paidOnce("250.00") as never);
    renderForm();
    expect(await screen.findByText(/^250\sDH · same as last time$/)).toBeInTheDocument();
  });

  it("shows the field straight away when there is nothing to offer", async () => {
    vi.mocked(endpoints.getStudent).mockResolvedValue(student({ monthly_price: "0.00" }) as never);
    vi.mocked(endpoints.getLedger).mockResolvedValue({ ...ledger, entries: [ledger.entries[1]!] } as never);
    renderForm();
    const field = await screen.findByRole("textbox", { name: /amount/i });
    expect(field).toHaveValue("");
    expect(screen.queryByRole("button", { name: /change the amount/i })).toBeNull();
    // Typing the first digit doesn't swap it back for a line.
    await userEvent.type(field, "150");
    expect(screen.getByRole("textbox", { name: /amount/i })).toHaveValue("150");
    await userEvent.click(screen.getByRole("button", { name: /^record 150\sDH$/i }));
    await waitFor(() => expect(endpoints.recordPayment).toHaveBeenCalledWith(13, expect.objectContaining({ amount: "150" })));
  });

  it("shows the field rather than a line of 0 DH when the last payment stored was 0", async () => {
    vi.mocked(endpoints.getLedger).mockResolvedValue(paidOnce("0.00") as never);
    renderForm();
    expect(await screen.findByRole("textbox", { name: /amount/i })).toHaveValue("0");
    expect(screen.queryByRole("button", { name: /change the amount/i })).toBeNull();
    expect(screen.queryByText(/same as last time/i)).toBeNull();
  });

  it("brings the field back, with the reason, when the server refuses the amount", async () => {
    vi.mocked(endpoints.recordPayment).mockRejectedValue(
      new ApiError(422, [{ loc: ["body", "amount"], msg: "Input should be greater than 0", type: "greater_than" }]),
    );
    renderForm();
    await userEvent.click(await screen.findByRole("button", { name: /^record 200\sDH$/i }));
    expect(await screen.findByText(/greater than 0/i)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /amount/i })).toHaveValue("200");
    expect(outboxEntries()).toEqual([]);
  });
});

describe("RecordPaymentForm without a connection (decision 0017)", () => {
  it("keeps the payment on the phone, for this account, without trying to send it", async () => {
    renderForm();
    await formLoaded();
    act(() => reportOffline());
    await userEvent.click(screen.getByRole("button", { name: /^record 200\sDH$/i }));
    expect(endpoints.recordPayment).not.toHaveBeenCalled();
    const [entry] = outboxEntries();
    expect(entry).toMatchObject({
      account: 7, studentId: 13, studentName: "Amina Benali", forMonth: "2026-10",
      amount: "200", paidDate: today, attempted: false,
    });
    expect(entry!.key).toMatch(UUID);
    expect(onKept).toHaveBeenCalledWith("200", "Amina Benali", entry!.key);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("says before the button that the payment will only be kept on the phone", async () => {
    renderForm();
    await formLoaded();
    expect(screen.queryByText(/will be kept on the phone and sent later/i)).toBeNull();
    act(() => reportOffline());
    expect(screen.getByText(/will be kept on the phone and sent later/i)).toBeInTheDocument();
  });

  it("keeps it with the key it was sent with when the request is lost on the way", async () => {
    // It may have reached the server: sent again with the same key, it can't be counted twice.
    vi.mocked(endpoints.recordPayment).mockRejectedValue(new ApiError(0, "network", "network"));
    renderForm();
    await userEvent.click(await screen.findByRole("button", { name: /^record 200\sDH$/i }));
    await waitFor(() => expect(onKept).toHaveBeenCalled());
    const sentKey = vi.mocked(endpoints.recordPayment).mock.calls[0]![1].idempotency_key;
    expect(outboxEntries().map((e) => e.key)).toEqual([sentKey]);
    // Tried: the server may have it, so it can't be taken back on the phone alone.
    expect(outboxEntries()[0]!.attempted).toBe(true);
  });

  it("keeps it when the server is down", async () => {
    vi.mocked(endpoints.recordPayment).mockRejectedValue(new ApiError(503, "Service Unavailable"));
    renderForm();
    await userEvent.click(await screen.findByRole("button", { name: /^record 200\sDH$/i }));
    await waitFor(() => expect(onKept).toHaveBeenCalled());
    expect(outboxEntries()).toHaveLength(1);
  });

  it("keeps what was typed when the session ran out meanwhile, to send once signed back in", async () => {
    vi.mocked(endpoints.recordPayment).mockRejectedValue(new ApiError(401, "Not signed in", "not_authenticated"));
    renderForm();
    await userEvent.click(await screen.findByRole("button", { name: /^record 200\sDH$/i }));
    await waitFor(() => expect(onKept).toHaveBeenCalled());
    expect(outboxEntries()[0]!.attempted).toBe(false); // refused at the door: not recorded
  });

  it("keeps the payment on the phone before sending it, and forgets it once accepted", async () => {
    // iOS can kill the app mid-request: the payment must then be on the phone, never nowhere.
    let answer!: (value: never) => void;
    vi.mocked(endpoints.recordPayment).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    renderForm();
    await userEvent.click(await screen.findByRole("button", { name: /^record 200\sDH$/i }));
    await waitFor(() => expect(outboxEntries()).toHaveLength(1));
    const entry = outboxEntries()[0]!;
    expect(entry).toMatchObject({ attempted: true, studentCreatedAt: "2026-09-01T08:00:00", forMonth: "2026-10" });
    expect(isHeldHere(entry.key)).toBe(true); // the sender leaves it alone meanwhile
    // The month stays on offer under the button while it goes.
    expect(screen.getByRole("radio", { name: "October 2026" })).toBeChecked();
    act(() => answer({ student_id: 13, cycle_number: 1, amount: "200.00" } as never));
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(outboxEntries()).toEqual([]);
    // Kept 30 more days, in case a server backup is restored.
    expect(sentOf(7).map((e) => e.key)).toEqual([entry.key]);
    expect(isHeldHere(entry.key)).toBe(false);
  });

  it("forgets the payment kept ahead when the server refuses it in the form", async () => {
    vi.mocked(endpoints.recordPayment).mockRejectedValue(
      new ApiError(409, "A payment is already recorded for the month due 5 Oct 2026", "duplicate_payment"),
    );
    renderForm();
    await userEvent.click(await screen.findByRole("button", { name: /^record 200\sDH$/i }));
    expect(await screen.findByText(/already recorded for the month/i)).toBeInTheDocument();
    expect(outboxEntries()).toEqual([]);
  });

  it.each([
    ["another account is signed in", new ApiError(409, "Another account", "payment_for_another_account"), false],
    ["the server is too busy", new ApiError(429, "Too many"), true],
  ])("keeps it when %s, as the sender would", async (_case, error, tried) => {
    vi.mocked(endpoints.recordPayment).mockRejectedValue(error);
    renderForm();
    await userEvent.click(await screen.findByRole("button", { name: /^record 200\sDH$/i }));
    await waitFor(() => expect(onKept).toHaveBeenCalled());
    expect(outboxEntries()).toHaveLength(1);
    expect(outboxEntries()[0]!.attempted).toBe(tried);
  });

  it("keeps an edited amount on the phone as the original decimal string", async () => {
    renderForm();
    const field = await editAmount();
    act(() => reportOffline());
    await userEvent.keyboard("199,5");
    expect(field).toHaveValue("199,5");
    await userEvent.click(screen.getByRole("button", { name: /^record 199[.,]50\sDH$/i }));
    await waitFor(() => expect(onKept).toHaveBeenCalled());
    expect(endpoints.recordPayment).not.toHaveBeenCalled();
    expect(outboxEntries()).toHaveLength(1);
    expect(outboxEntries()[0]).toMatchObject({ amount: "199.5", forMonth: "2026-10", attempted: false });
    expect(onKept).toHaveBeenCalledWith("199.5", "Amina Benali", expect.stringMatching(UUID));
  });

  it("refuses more than two decimals before keeping anything", async () => {
    renderForm();
    const field = await editAmount();
    act(() => reportOffline());
    await userEvent.clear(field);
    await userEvent.type(field, "199,999");
    await userEvent.click(screen.getByRole("button", { name: /^record/i }));
    expect(await screen.findByText(/at most two digits/i)).toBeInTheDocument();
    expect(outboxEntries()).toEqual([]);
  });

  it("offers again a month whose payment the server refused, to type it again", async () => {
    kept("2026-10");
    markRefused("k-2026-10", { message: "Refused" });
    renderForm();
    await formLoaded();
    expect(screen.getByRole("radio", { name: "October 2026" })).toBeChecked();
  });

  it("shows a refusal from the server, and keeps nothing", async () => {
    vi.mocked(endpoints.recordPayment).mockRejectedValue(
      new ApiError(409, "A payment is already recorded for the month due 5 Oct 2026", "duplicate_payment"),
    );
    renderForm();
    await userEvent.click(await screen.findByRole("button", { name: /^record 200\sDH$/i }));
    expect(await screen.findByText(/already recorded for the month/i)).toBeInTheDocument();
    expect(outboxEntries()).toEqual([]);
    expect(onKept).not.toHaveBeenCalled();
  });

  it("doesn't offer a month whose payment is already on the phone", async () => {
    kept("2026-10");
    renderForm();
    await formLoaded();
    expect(screen.queryByRole("radio", { name: "October 2026" })).toBeNull();
    expect(screen.getByRole("radio", { name: /November 2026/i })).toBeChecked();
  });

  it("says so when every month is paid or on the phone", async () => {
    kept("2026-10");
    kept("2026-11");
    renderForm();
    expect(await screen.findByText(/nothing to record for amina benali/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^record/i })).toBeNull();
  });

  it("never says it kept a payment the phone couldn't store", async () => {
    renderForm();
    await formLoaded();
    act(() => reportOffline());
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    await userEvent.click(screen.getByRole("button", { name: /^record 200\sDH$/i }));
    expect(await screen.findByText(/couldn't be kept on the phone/i)).toBeInTheDocument();
    expect(onKept).not.toHaveBeenCalled();
    vi.mocked(Storage.prototype.setItem).mockRestore();
  });
});
