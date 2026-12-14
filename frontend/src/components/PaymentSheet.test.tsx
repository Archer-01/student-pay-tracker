import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "../test/render";
import * as endpoints from "../api/endpoints";
import { ApiError } from "../api/client";
import { reportOffline, reportStored, resetConnectivity } from "../lib/connectivity";
import { outboxEntries, queuePayment, sentOf } from "../lib/outbox";
import { SignedIn } from "../test/auth";
import { usePaymentSheet } from "../lib/paymentSheetContext";
import { PaymentSheetProvider } from "./PaymentSheet";

/** Owes October; paid 200 for September. */
const student = {
  id: 13, full_name: "Amina Benali", monthly_price: "250.00", price_status: "priced", months_overdue: 1,
  amount_owed: "250.00", next_expected_date: "2026-11-05",
};
const ledger = {
  student_id: 13, as_of: "2026-10-20", cumulative_drift: 0,
  entries: [
    { cycle_number: 0, expected_due_date: "2026-09-05", paid_date: "2026-09-05", days_late: 0, amount: "200.00", cumulative_drift: 0, suspended: false, waived: false },
    { cycle_number: 1, expected_due_date: "2026-10-05", paid_date: null, days_late: null, amount: null, cumulative_drift: 0, suspended: false, waived: false },
  ],
};

/** A screen that opens the sheet and shows the refresh counter every money screen depends on. */
function Screen() {
  const sheet = usePaymentSheet();
  return (
    <>
      <button type="button" onClick={() => sheet.open(13)}>Take a payment</button>
      <output aria-label="version">{sheet.version}</output>
    </>
  );
}

beforeEach(() => {
  vi.spyOn(endpoints, "getStudent").mockResolvedValue(student as never);
  vi.spyOn(endpoints, "getLedger").mockResolvedValue(ledger as never);
  vi.spyOn(endpoints, "recordPayment").mockResolvedValue({ student_id: 13, cycle_number: 1, amount: "200.00" } as never);
  vi.spyOn(endpoints, "deletePayment").mockResolvedValue(undefined);
});

afterEach(() => {
  resetConnectivity();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function recordOne(user = userEvent.setup()) {
  renderWithProviders(
    <PaymentSheetProvider>
      <Screen />
    </PaymentSheetProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Take a payment" }));
  await user.click(await screen.findByRole("button", { name: /^record 200\sDH$/i }));
  await screen.findByText(/payment recorded: 200\sDH for Amina Benali/i);
  return user;
}

const version = () => screen.getByLabelText("version").textContent;

describe("PaymentSheetProvider", () => {
  it("offers to undo the payment just recorded, and undoing it refreshes every screen", async () => {
    const user = await recordOne();
    expect(version()).toBe("1");

    await user.click(screen.getByRole("button", { name: "Undo" }));

    expect(endpoints.deletePayment).toHaveBeenCalledWith(13, 1);
    expect(await screen.findByText("Payment undone")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(version()).toBe("2");
  });

  it("says why when the payment could not be undone, and leaves the screens as they are", async () => {
    vi.mocked(endpoints.deletePayment).mockRejectedValue(new ApiError(404, "No payment for that month", "x"));
    const user = await recordOne();

    await user.click(screen.getByRole("button", { name: "Undo" }));

    expect(await screen.findByText("No payment for that month")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(version()).toBe("1");
  });

  it("offers no undo once the app is read only", async () => {
    await recordOne();
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();

    act(() => reportStored("2026-11-21T10:00:00Z"));

    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(screen.getByText(/payment recorded/i)).toBeInTheDocument();
  });

  it("keeps the undo on screen for about six seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await recordOne(userEvent.setup({ advanceTimers: vi.advanceTimersByTime }));

    act(() => vi.advanceTimersByTime(5200)); // the plain confirmation would be gone by 5 s
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(900));
    await waitFor(() => expect(screen.queryByText(/payment recorded/i)).toBeNull());
  });

  it("keeps the message up while the undo is on its way", async () => {
    vi.mocked(endpoints.deletePayment).mockReturnValue(new Promise(() => {}));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = await recordOne(userEvent.setup({ advanceTimers: vi.advanceTimersByTime }));

    await user.click(screen.getByRole("button", { name: "Undo" }));
    act(() => vi.advanceTimersByTime(10_000));

    expect(screen.getByText(/payment recorded/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
  });
});

describe("choosing who paid", () => {
  // A phone or a tablet: a finger for a pointer, so a focused field opens the keyboard.
  function stubTouchScreen() {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    onTestFinished(() => void vi.unstubAllGlobals());
  }

  const brief = (id: number, level: string, name: string) => ({ id, level, name });
  function stubStudents() {
    vi.spyOn(endpoints, "listStudents").mockResolvedValue([
      { ...student, id: 13, full_name: "Amina Benali", school_class: brief(2, "2BAC", "Groupe A") },
      { ...student, id: 14, full_name: "Omar Tazi", months_overdue: 2, school_class: brief(1, "TC", "Groupe A") },
      { ...student, id: 15, full_name: "Bilal Idrissi", months_overdue: 0, school_class: null },
      { ...student, id: 16, full_name: "Imrane Free", price_status: "free", months_overdue: 0, school_class: brief(3, "3AC", "Groupe C") },
    ] as never);
  }
  function openPicker() {
    function Picker() {
      const sheet = usePaymentSheet();
      return <button type="button" onClick={() => sheet.open()}>Take any payment</button>;
    }
    renderWithProviders(
      <PaymentSheetProvider>
        <Picker />
      </PaymentSheetProvider>,
    );
    return userEvent.click(screen.getByRole("button", { name: "Take any payment" }));
  }
  const names = () => screen.queryAllByRole("button").map((b) => b.textContent ?? "").filter((t) => /Benali|Tazi|Idrissi|Free/.test(t));

  it("on a computer shows the search field, focused, as before", async () => {
    stubStudents();
    await openPicker();
    expect(await screen.findByText("Omar Tazi")).toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
  });

  it("on a phone opens on the list, with no keyboard: the search is behind a button", async () => {
    stubTouchScreen();
    stubStudents();
    await openPicker();
    expect(await screen.findByText("Omar Tazi")).toBeInTheDocument();
    // Nothing to type in, and nothing focused that would open the keyboard.
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByRole("dialog")).toHaveFocus();
    // Who owes most first, as before.
    expect(names()[0]).toMatch(/Omar Tazi/);

    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    const field = screen.getByRole("searchbox");
    expect(field).toHaveFocus();
    await userEvent.type(field, "ami");
    await waitFor(() => expect(screen.queryByText("Omar Tazi")).toBeNull());
    expect(screen.getByText("Amina Benali")).toBeInTheDocument();
  });

  it("narrows the list by group from chips behind a Filter button, then folds them away", async () => {
    stubTouchScreen();
    stubStudents();
    await openPicker();
    await screen.findByText("Omar Tazi");
    expect(screen.queryByRole("radio")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Filter" }));
    // Groups in school order, and only those of students who can be paid: not 3AC, whose only
    // student is free.
    expect(screen.getAllByRole("radio").map((r) => r.textContent)).toEqual([
      "All",
      "TC — Groupe A",
      "2BAC — Groupe A",
    ]);
    await userEvent.click(screen.getByRole("radio", { name: "2BAC — Groupe A" }));
    expect(screen.queryByRole("radio")).toBeNull();
    // Focus goes back to the button that opened the chips, not to the page behind the sheet.
    expect(screen.getByRole("button", { name: "Filter" })).toHaveFocus();
    expect(names().map((n) => n.replace(/\s+/g, " "))).toEqual([expect.stringMatching(/Amina Benali/)]);
    // A pill says which group is on, so a short list isn't taken for the whole one.
    const pill = screen.getByRole("button", { name: "Remove the filter: 2BAC — Groupe A" });
    expect(pill).toHaveTextContent("2BAC — Groupe A");

    // One tap on it takes the filter off: everyone is back, including a student with no group.
    await userEvent.click(pill);
    expect(screen.getByText("Bilal Idrissi")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remove the filter/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Filter" })).toHaveFocus();

    // Or from the chips: « All » is back on.
    await userEvent.click(screen.getByRole("button", { name: "Filter" }));
    expect(screen.getByRole("radio", { name: "All" })).toHaveAttribute("aria-checked", "true");
  });

  it("combines the group with the search, and a student picked still opens the form", async () => {
    stubTouchScreen();
    stubStudents();
    await openPicker();
    await screen.findByText("Omar Tazi");
    await userEvent.click(screen.getByRole("button", { name: "Filter" }));
    await userEvent.click(screen.getByRole("radio", { name: "TC — Groupe A" }));
    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    await userEvent.type(screen.getByRole("searchbox"), "ami");
    // Amina is in another group: nobody matches both.
    expect(await screen.findByText("No students found.")).toBeInTheDocument();
    await userEvent.clear(screen.getByRole("searchbox"));
    await userEvent.click(await screen.findByRole("button", { name: /Omar Tazi/ }));
    expect(await screen.findByRole("button", { name: /^record 200\sDH$/i })).toBeInTheDocument();
  });

  it("folds the chips away when the group already chosen is chosen again", async () => {
    stubTouchScreen();
    stubStudents();
    await openPicker();
    await screen.findByText("Omar Tazi");
    await userEvent.click(screen.getByRole("button", { name: "Filter" }));
    // « All » is the one already on: a radio would send no change, a button does.
    await userEvent.click(screen.getByRole("radio", { name: "All" }));
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByRole("button", { name: "Filter" })).toHaveFocus();
  });

  it("stops filtering on a group a fresh list no longer has, rather than hiding everyone", async () => {
    stubTouchScreen();
    stubStudents();
    await openPicker();
    await screen.findByText("Omar Tazi");
    await userEvent.click(screen.getByRole("button", { name: "Filter" }));
    await userEvent.click(screen.getByRole("radio", { name: "TC — Groupe A" }));
    expect(screen.queryByText("Amina Benali")).toBeNull();

    // The list is read again (the phone is back online) and Omar, TC's only student, is gone.
    vi.mocked(endpoints.listStudents).mockResolvedValue([
      { ...student, id: 13, full_name: "Amina Benali", school_class: brief(2, "2BAC", "Groupe A") },
    ] as never);
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(await screen.findByText("Amina Benali")).toBeInTheDocument();
    expect(screen.queryByText("No students found.")).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove the filter/ })).toBeNull(); // no filter is on
  });

  it("offers the Filter button on a computer too", async () => {
    stubStudents();
    await openPicker();
    await screen.findByText("Omar Tazi");
    expect(screen.getByRole("searchbox")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Filter" })).toBeInTheDocument();
  });

  it("offers no Filter button when no student has a group", async () => {
    stubTouchScreen();
    vi.spyOn(endpoints, "listStudents").mockResolvedValue([
      { ...student, id: 15, full_name: "Bilal Idrissi", school_class: null },
    ] as never);
    await openPicker();
    await screen.findByText("Bilal Idrissi");
    expect(screen.queryByRole("button", { name: "Filter" })).toBeNull();
  });

  it("leaves out students free on purpose: they can't be sent a payment", async () => {
    vi.spyOn(endpoints, "listStudents").mockResolvedValue([
      { ...student, id: 13, full_name: "Amina Benali" },
      { ...student, id: 14, full_name: "Imrane Free", price_status: "free", months_overdue: 0, amount_owed: "0.00" },
    ] as never);
    function Picker() {
      const sheet = usePaymentSheet();
      return <button type="button" onClick={() => sheet.open()}>Take any payment</button>;
    }
    renderWithProviders(
      <PaymentSheetProvider>
        <Picker />
      </PaymentSheetProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Take any payment" }));
    expect(await screen.findByText("Amina Benali")).toBeInTheDocument();
    expect(screen.queryByText("Imrane Free")).not.toBeInTheDocument();
  });

  it("offers the next student's own amount, not one typed for the previous student", async () => {
    vi.spyOn(endpoints, "listStudents").mockResolvedValue([
      { ...student, id: 13, full_name: "Amina Benali" },
      { ...student, id: 14, full_name: "Bilal Idrissi", months_overdue: 0, amount_owed: "0.00" },
    ] as never);
    // Bilal paid 150 last time; Amina 200.
    vi.mocked(endpoints.getStudent).mockImplementation(
      async (id: number) => ({ ...student, id, full_name: id === 13 ? "Amina Benali" : "Bilal Idrissi" }) as never,
    );
    vi.mocked(endpoints.getLedger).mockImplementation(
      async (id: number) =>
        ({
          ...ledger,
          student_id: id,
          entries: [{ ...ledger.entries[0]!, amount: id === 13 ? "200.00" : "150.00" }, ledger.entries[1]!],
        }) as never,
    );
    function Picker() {
      const sheet = usePaymentSheet();
      return <button type="button" onClick={() => sheet.open()}>Take any payment</button>;
    }
    renderWithProviders(
      <PaymentSheetProvider>
        <Picker />
      </PaymentSheetProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Take any payment" }));
    await userEvent.click(await screen.findByRole("button", { name: /Amina Benali/ }));
    await userEvent.click(await screen.findByRole("button", { name: /change the amount/i }));
    await userEvent.keyboard("240");
    expect(screen.getByRole("textbox", { name: /amount/i })).toHaveValue("240");

    await userEvent.click(screen.getByRole("button", { name: "Change" }));
    await userEvent.click(await screen.findByRole("button", { name: /Bilal Idrissi/ }));
    expect(await screen.findByText("150 DH · same as last time")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /amount/i })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /^record 150\sDH$/i }));
    await waitFor(() =>
      expect(endpoints.recordPayment).toHaveBeenCalledWith(14, expect.objectContaining({ amount: "150" })),
    );
  });

  it("says why when the search finds only students who pay nothing", async () => {
    vi.spyOn(endpoints, "listStudents").mockResolvedValue([
      { ...student, id: 14, full_name: "Imrane Free", price_status: "free", months_overdue: 0, amount_owed: "0.00" },
    ] as never);
    function Picker() {
      const sheet = usePaymentSheet();
      return <button type="button" onClick={() => sheet.open()}>Take any payment</button>;
    }
    renderWithProviders(
      <PaymentSheetProvider>
        <Picker />
      </PaymentSheetProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Take any payment" }));
    expect(await screen.findByText("This student pays nothing: there is nothing to record.")).toBeInTheDocument();
  });
});

describe("taking a payment without a connection (decision 0017)", () => {
  function renderSheet() {
    renderWithProviders(
      <SignedIn>
        <PaymentSheetProvider>
          <Screen />
        </PaymentSheetProvider>
      </SignedIn>,
    );
  }

  function kept(key: string, account = 7) {
    queuePayment({
      key, account, studentId: 13, studentName: "Amina Benali", forMonth: "2026-10", amount: "200", paidDate: "2026-10-20",
    });
  }

  it("opens offline, keeps the payment on the phone, and can take it back from there", async () => {
    const user = userEvent.setup();
    act(() => reportOffline());
    renderSheet();
    await user.click(screen.getByRole("button", { name: "Take a payment" }));
    await user.click(await screen.findByRole("button", { name: /^record 200\sDH$/i }));

    expect(await screen.findByText(/payment kept: 200\sDH for Amina Benali/i)).toBeInTheDocument();
    expect(endpoints.recordPayment).not.toHaveBeenCalled();
    expect(outboxEntries()).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Payment undone")).toBeInTheDocument();
    expect(outboxEntries()).toEqual([]);
  });

  it("can't take back on the phone a payment that may already be on the server", async () => {
    // Sent online, answer lost: kept with the key it was sent with, but the server may have it.
    const user = userEvent.setup();
    vi.mocked(endpoints.recordPayment).mockRejectedValueOnce(new ApiError(0, "network", "network"));
    vi.mocked(endpoints.recordPayment).mockReturnValue(new Promise(() => {}));
    renderSheet();
    await user.click(screen.getByRole("button", { name: "Take a payment" }));
    await user.click(await screen.findByRole("button", { name: /^record 200\sDH$/i }));
    await screen.findByText(/payment kept: 200\sDH for Amina Benali/i);
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText(/already been sent: delete it from the student's page/i)).toBeInTheDocument();
    expect(outboxEntries()).toHaveLength(1);
  });

  it("forgets the phone's copy of a payment taken back with Undo", async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.click(screen.getByRole("button", { name: "Take a payment" }));
    await user.click(await screen.findByRole("button", { name: /^record 200\sDH$/i }));
    await screen.findByText(/payment recorded: 200\sDH for Amina Benali/i);
    expect(sentOf(7)).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await screen.findByText("Payment undone");
    expect(sentOf(7)).toEqual([]);
  });

  it("sends what waits as soon as the server answers, and refreshes every screen", async () => {
    kept("a");
    renderSheet();
    expect(await screen.findByText("Payment sent")).toBeInTheDocument();
    expect(endpoints.recordPayment).toHaveBeenCalledWith(13, expect.objectContaining({ idempotency_key: "a" }));
    expect(outboxEntries()).toEqual([]);
    expect(version()).toBe("1");
  });

  it("waits for the server to be reached before sending", async () => {
    kept("a");
    act(() => reportOffline());
    renderSheet();
    expect(endpoints.recordPayment).not.toHaveBeenCalled();
    act(() => resetConnectivity()); // a screen got a fresh answer
    expect(await screen.findByText("Payment sent")).toBeInTheDocument();
  });

  it("sends what waits as soon as the phone says it is back online", async () => {
    // Airplane mode off in class: the phone fires `online` before any screen has asked anything.
    kept("a");
    act(() => reportOffline());
    renderSheet();
    expect(endpoints.recordPayment).not.toHaveBeenCalled();
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(await screen.findByText("Payment sent")).toBeInTheDocument();
    expect(outboxEntries()).toEqual([]);
  });

  it("sends what waits when the app comes back on screen", async () => {
    kept("a");
    act(() => reportOffline());
    renderSheet();
    expect(endpoints.recordPayment).not.toHaveBeenCalled();
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await screen.findByText("Payment sent")).toBeInTheDocument();
  });

  it("doesn't try when the app comes back on screen while the phone says it has no network", async () => {
    // Airplane mode in class: a try could only fail, and would make the entry tried, no longer
    // the phone's to take back or change (decision 0020).
    kept("a");
    act(() => reportOffline());
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    onTestFinished(() => onLine.mockRestore());
    renderSheet();
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {});
    expect(endpoints.recordPayment).not.toHaveBeenCalled();
    expect(outboxEntries()[0]).toMatchObject({ attempted: false });
    // Back in range: it goes.
    onLine.mockRestore();
    act(() => resetConnectivity());
    expect(await screen.findByText("Payment sent")).toBeInTheDocument();
  });

  it("still tries when the app comes back on screen if reads succeed though the phone says no network", async () => {
    // `onLine` can be wrong: a payment kept after a server hiccup mustn't wait for a relaunch.
    kept("a");
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    onTestFinished(() => onLine.mockRestore());
    act(() => reportOffline());
    renderSheet();
    act(() => resetConnectivity()); // a screen got a fresh answer
    expect(await screen.findByText("Payment sent")).toBeInTheDocument();
    kept("b");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(outboxEntries()).toEqual([]));
  });

  it("says when the server refused one, which stays on the phone to be checked", async () => {
    kept("a");
    vi.mocked(endpoints.recordPayment).mockRejectedValue(new ApiError(400, "Cet élève ne paie rien", "payment_student_free"));
    renderSheet();
    expect(await screen.findByText("A waiting payment was refused: see Home")).toBeInTheDocument();
    expect(outboxEntries()[0]!.refused?.message).toBe("Cet élève ne paie rien");
  });

  it("never sends another account's payments", async () => {
    kept("theirs", 8);
    renderSheet();
    await screen.findByRole("button", { name: "Take a payment" });
    await act(async () => {});
    expect(endpoints.recordPayment).not.toHaveBeenCalled();
  });

  it("marks in the list who already has a payment waiting on the phone", async () => {
    kept("a"); // Amina, student 13
    act(() => reportOffline());
    vi.spyOn(endpoints, "listStudents").mockResolvedValue([student] as never);
    renderWithProviders(
      <SignedIn>
        <PaymentSheetProvider>
          <OpenPicker />
        </PaymentSheetProvider>
      </SignedIn>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Pick someone" }));
    expect(await screen.findByRole("button", { name: /Amina Benali.*Payment waiting to be sent/ })).toBeInTheDocument();
  });

  it("searches the stored list of students, so it works offline, without case or accents", async () => {
    const user = userEvent.setup();
    vi.spyOn(endpoints, "listStudents").mockResolvedValue([
      { ...student, id: 13, full_name: "Amina Benali" },
      { ...student, id: 14, full_name: "Mehdi Sélami" },
    ] as never);
    renderWithProviders(
      <PaymentSheetProvider>
        <OpenPicker />
      </PaymentSheetProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Pick someone" }));
    await screen.findByText("Amina Benali");
    await user.type(screen.getByRole("searchbox"), "SELA");
    await waitFor(() => expect(screen.queryByText("Amina Benali")).toBeNull());
    expect(screen.getByText("Mehdi Sélami")).toBeInTheDocument();
    // One address, the one copied for offline use (offlineWarmup.ts).
    expect(vi.mocked(endpoints.listStudents).mock.calls.every(([params]) => JSON.stringify(params) === '{"status":"active"}')).toBe(true);
  });
});

function OpenPicker() {
  const sheet = usePaymentSheet();
  return (
    <button type="button" onClick={() => sheet.open()}>
      Pick someone
    </button>
  );
}
