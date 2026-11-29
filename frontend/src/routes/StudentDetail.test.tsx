import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import { renderWithProviders } from "../test/render";
import * as endpoints from "../api/endpoints";
import { PaymentSheetProvider } from "../components/PaymentSheet";
import { StudentDetail } from "./StudentDetail";
import { reportStored, resetConnectivity } from "../lib/connectivity";
import { markSent, OUTBOX_KEY, queuePayment, sentOf } from "../lib/outbox";
import { SignedIn } from "../test/auth";

function student(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: 5, first_name: "Fatima", last_name: "Zahra", full_name: "Fatima Zahra", phone: null,
    is_repeating: false, join_date: "2026-09-01", status: "active", class_id: null, school_class: null,
    pack_id: null, pack: null, custom_price: "200.00", price_note: null, note: null, created_at: "2026-09-01T00:00:00",
    cumulative_drift: 0, months_overdue: 0, amount_owed: "0.00", monthly_price: "200.00", price_status: "priced",
    next_expected_date: "2026-12-01", payments_count: 0, total_paid: "0.00", first_payment_date: null,
    average_days_late: null,
    as_of: "2026-11-14", ...over,
  };
}

const ledger = { student_id: 5, as_of: "2026-11-14", cumulative_drift: 0, entries: [] };
const open = { id: 1, student_id: 5, entry_date: "2026-09-01", leave_date: null, leave_reason: null };
const closed = { ...open, leave_date: "2026-10-15" };

async function openMenu() {
  await userEvent.click(await screen.findByRole("button", { name: /more actions/i }));
}

/** The address bar, as text, so a test can see what the page did to the URL. */
function Location() {
  const { pathname, search } = useLocation();
  return <output data-testid="location">{pathname + search}</output>;
}

function renderPage(route = "/students/5", { signedIn = false } = {}) {
  const page = (
    <PaymentSheetProvider>
      <Routes>
        <Route path="/students/:id" element={<StudentDetail />} />
      </Routes>
      <Location />
    </PaymentSheetProvider>
  );
  renderWithProviders(signedIn ? <SignedIn>{page}</SignedIn> : page, { route });
}

beforeEach(() => {
  vi.spyOn(endpoints, "getLedger").mockResolvedValue(ledger as never);
  vi.spyOn(endpoints, "listTasks").mockResolvedValue([]);
});

describe("StudentDetail departure button", () => {
  it("offers to record a departure for an attending student", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student() as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    await openMenu();
    expect(await screen.findByRole("button", { name: /mark as left/i })).toBeInTheDocument();
  });

  it("offers a return once the departure is recorded", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student({ status: "inactive" }) as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([closed] as never);
    renderPage();
    await openMenu();
    expect(await screen.findByRole("button", { name: /mark as returned/i })).toBeInTheDocument();
  });

  it("follows the enrolment, not the status: an 'Inactif' student with no departure date can still be marked as left", async () => {
    // What the dashboard's "sans date de départ" warning links to. Status says inactive, but the
    // enrolment is still open, so a return would be refused and only a departure fixes it.
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student({ status: "inactive" }) as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    await openMenu();
    expect(await screen.findByRole("button", { name: /mark as left/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /mark as returned/i })).toBeNull();
  });
});

describe("StudentDetail status", () => {
  it("leads with what is owed, and a button to pay the oldest month", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(
      student({ months_overdue: 1, amount_owed: "200.00", next_expected_date: "2026-12-01" }) as never,
    );
    vi.spyOn(endpoints, "getLedger").mockResolvedValue({
      ...ledger,
      entries: [
        { cycle_number: 0, expected_due_date: "2026-09-01", paid_date: "2026-09-01", days_late: 0, amount: "200.00", cumulative_drift: 0, suspended: false, waived: false },
        { cycle_number: 1, expected_due_date: "2026-10-01", paid_date: "2026-10-09", days_late: 8, amount: "200.00", cumulative_drift: 8, suspended: false, waived: false },
        { cycle_number: 2, expected_due_date: "2026-11-01", paid_date: null, days_late: null, amount: null, cumulative_drift: 8, suspended: false, waived: false },
      ],
    } as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    expect(await screen.findByText(/1 month unpaid · 200 DH/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Record November\s2026$/ })).toBeInTheDocument();
    // The year as tiles: September paid, October paid late, November owed.
    expect(screen.getByRole("button", { name: /September 2026 · paid$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /October 2026 · paid late/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /November 2026 · to pay/ })).toBeInTheDocument();
  });

  it("says at the top that a former student left, even while the debt leads the page", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(
      student({ status: "inactive", months_overdue: 1, amount_owed: "200.00" }) as never,
    );
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([closed] as never);
    renderPage();
    expect(await screen.findByText(/1 month unpaid · 200 DH/)).toBeInTheDocument();
    expect(screen.getByText("Left on Oct 15, 2026")).toBeInTheDocument();
  });

  it("says nothing about leaving for a current student", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student() as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    await screen.findByRole("heading", { name: "Fatima Zahra" });
    expect(screen.queryByText(/^Left on/)).toBeNull();
  });

  it("says plainly when the student is up to date", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student() as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    expect(await screen.findByText("Up to date")).toBeInTheDocument();
    expect(screen.getByText(/next payment expected on/i)).toBeInTheDocument();
  });

  it("says a student free on purpose is free, not that a price is missing", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(
      student({ custom_price: "0.00", monthly_price: "0.00", price_status: "free" }) as never,
    );
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    expect(await screen.findByText("Free")).toBeInTheDocument();
    expect(screen.getByText(/pays nothing/)).toBeInTheDocument();
    expect(screen.queryByText("No price")).not.toBeInTheDocument();
    // Coming months read "free", not "to come", and the legend says what that means.
    expect(screen.queryByText("to come")).not.toBeInTheDocument();
    expect(screen.getAllByText("free").length).toBeGreaterThan(0);
    expect(screen.getByText("free, nothing owed")).toBeInTheDocument();
    // Nothing can be taken from them, not even a month in advance (decision 0014).
    await userEvent.click(screen.getByRole("button", { name: /^December 2026 · free, nothing owed/ }));
    expect(screen.queryByRole("button", { name: /^Record / })).not.toBeInTheDocument();
  });

  it("keeps the months a student was free for as free once they have a price", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(
      student({ months_overdue: 1, amount_owed: "200.00", next_expected_date: "2026-12-01" }) as never,
    );
    vi.spyOn(endpoints, "getLedger").mockResolvedValue({
      ...ledger,
      entries: [
        { cycle_number: 0, expected_due_date: "2026-09-01", paid_date: null, days_late: null, amount: null, cumulative_drift: 0, suspended: false, waived: true },
        { cycle_number: 1, expected_due_date: "2026-10-01", paid_date: null, days_late: null, amount: null, cumulative_drift: 0, suspended: false, waived: true },
        { cycle_number: 2, expected_due_date: "2026-11-01", paid_date: null, days_late: null, amount: null, cumulative_drift: 0, suspended: false, waived: false },
      ],
    } as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /September 2026 · free, nothing owed/ }));
    expect(screen.getByText(/came due while the student paid nothing/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Record September/ })).not.toBeInTheDocument();
    // November, due after the price, is owed and is the month to pay.
    expect(screen.getByRole("button", { name: /November 2026 · to pay/ })).toBeInTheDocument();
  });

  it("asks for a price when none was set", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(
      student({ custom_price: null, monthly_price: "0.00", price_status: "unset" }) as never,
    );
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    expect(await screen.findByText("No price")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose a pack" })).toBeInTheDocument();
  });
});

describe("StudentDetail contact buttons", () => {
  it("offers a call and a WhatsApp chat, with the number in international form", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student({ phone: "06 12 34 56 78" }) as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    expect(await screen.findByRole("link", { name: "Call 06 12 34 56 78" })).toHaveAttribute("href", "tel:0612345678");
    const whatsapp = screen.getByRole("link", { name: "Message 06 12 34 56 78 on WhatsApp" });
    expect(whatsapp).toHaveAttribute("href", "https://wa.me/212612345678");
    expect(whatsapp).toHaveAttribute("target", "_blank");
  });

  it("leaves WhatsApp out when the number can't be read, and shows nothing without a number", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student({ phone: "123" }) as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    expect(await screen.findByRole("link", { name: /^Call/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /WhatsApp/ })).toBeNull();
  });
});

describe("StudentDetail offline", () => {
  it("keeps calling and paying possible, and turns the menu's actions into notes for later", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student({ phone: "0612345678" }) as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    vi.spyOn(endpoints, "listStudents").mockResolvedValue([] as never);
    const create = vi.spyOn(endpoints, "createTask");
    const leave = vi.spyOn(endpoints, "recordLeave");
    renderPage("/students/5", { signedIn: true });
    await screen.findByRole("link", { name: /^Call/ });
    act(() => reportStored("2026-11-14T09:41:00"));
    // A payment taken offline is kept on the phone (decision 0017); the rest needs the server.
    expect(screen.getByRole("button", { name: /record a payment/i })).toBeEnabled();
    expect(screen.getByRole("link", { name: /^Call/ })).toBeInTheDocument(); // a phone call needs no internet
    await userEvent.click(screen.getByRole("button", { name: /more actions/i }));
    // Each action says it can only be noted, and opens a task already worded (decision 0020).
    // Said once at the top (decision 0021); each action opens a task already worded (0020).
    expect(screen.getAllByText("Offline · note it for later")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: /mark as left/i }));
    const sheet = within(screen.getByRole("dialog", { name: "New task" }));
    expect(sheet.getByLabelText("What needs doing")).toHaveValue("Mark as left");
    expect(sheet.getByRole("button", { name: "Remove Fatima Zahra" })).toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: "Add task" }));
    expect(JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? "[]")).toEqual([
      expect.objectContaining({
        kind: "task", text: "Mark as left", students: [{ id: 5, full_name: "Fatima Zahra" }], attempted: false,
      }),
    ]);
    expect(create).not.toHaveBeenCalled();
    expect(leave).not.toHaveBeenCalled();
    act(() => resetConnectivity());
  });

  it("words the note after the action: a return for a student who left, details to complete, the caret at the end", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student() as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([closed] as never);
    vi.spyOn(endpoints, "listStudents").mockResolvedValue([] as never);
    renderPage();
    await screen.findByRole("heading", { name: "Fatima Zahra" });
    act(() => reportStored("2026-11-14T09:41:00"));
    await openMenu();
    await userEvent.click(screen.getByRole("button", { name: /mark as returned/i }));
    expect(screen.getByLabelText("What needs doing")).toHaveValue("Mark as returned");
    await userEvent.click(screen.getByRole("button", { name: /close/i }));
    await openMenu();
    await userEvent.click(screen.getByRole("button", { name: /edit details/i }));
    const text = screen.getByLabelText<HTMLTextAreaElement>("What needs doing");
    expect(text).toHaveValue("Edit details: ");
    // The caret waits at the end, so typing completes the sentence.
    expect(text).toHaveFocus();
    expect(text.selectionStart).toBe("Edit details: ".length);
    act(() => resetConnectivity());
  });

  it("opens the actions themselves online, with no note for later", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student() as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    await openMenu();
    expect(screen.queryByText("Offline · note it for later")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /mark as left/i }));
    expect(screen.queryByLabelText("What needs doing")).toBeNull();
  });
});

describe("StudentDetail correcting a payment", () => {
  // October was paid on the 10th, 9 days late: the month a mistyped amount lives in.
  const paidLedger = {
    ...ledger,
    entries: [
      { cycle_number: 0, expected_due_date: "2026-09-01", paid_date: "2026-09-01", days_late: 0, amount: "200.00", cumulative_drift: 0, suspended: false, waived: false },
      { cycle_number: 1, expected_due_date: "2026-10-01", paid_date: "2026-10-10", days_late: 9, amount: "200.00", cumulative_drift: 9, suspended: false, waived: false },
    ],
  };

  async function openOctober() {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student() as never);
    vi.spyOn(endpoints, "getLedger").mockResolvedValue(paidLedger as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /^October 2026 · paid late/ }));
  }

  it("never offers to pay a month already kept on the phone, nor swaps it for another", async () => {
    // October and November owed; October is kept on the phone. The button must say November
    // and open on November, not "October" opening on whatever is left.
    queuePayment({
      key: "a", account: 7, studentId: 5, studentName: "Fatima Zahra", forMonth: "2026-10", amount: "200",
      paidDate: "2026-11-14",
    });
    vi.spyOn(endpoints, "recordPayment").mockReturnValue(new Promise(() => {}));
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(
      student({ months_overdue: 2, amount_owed: "400.00", next_expected_date: "2026-12-01" }) as never,
    );
    vi.spyOn(endpoints, "getLedger").mockResolvedValue({
      ...ledger,
      entries: [
        { cycle_number: 0, expected_due_date: "2026-09-01", paid_date: "2026-09-01", days_late: 0, amount: "200.00", cumulative_drift: 0, suspended: false, waived: false },
        { cycle_number: 1, expected_due_date: "2026-10-01", paid_date: null, days_late: null, amount: null, cumulative_drift: 0, suspended: false, waived: false },
        { cycle_number: 2, expected_due_date: "2026-11-01", paid_date: null, days_late: null, amount: null, cumulative_drift: 0, suspended: false, waived: false },
      ],
    } as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderWithProviders(
      <SignedIn>
        <PaymentSheetProvider>
          <Routes>
            <Route path="/students/:id" element={<StudentDetail />} />
          </Routes>
        </PaymentSheetProvider>
      </SignedIn>,
      { route: "/students/5" },
    );
    expect(await screen.findByText(/including 1 month kept on the phone/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^record november\s2026$/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^record october 2026$/i })).toBeNull();
    // October's tile says it is on its way, not owed; November stays owed.
    expect(screen.getByRole("button", { name: "October 2026 · paid, waiting to be sent" })).toHaveTextContent("waiting");
    expect(screen.getByRole("button", { name: "November 2026 · to pay" })).toBeInTheDocument();
    // Its details say what was kept, rather than "not paid yet".
    await userEvent.click(screen.getByRole("button", { name: /^October 2026/ }));
    expect(screen.getByText(/payment kept on the phone: 200\sDH, paid on nov 14, 2026/i)).toBeInTheDocument();
    expect(screen.queryByText(/not paid yet/i)).toBeNull();
  });

  it("can't correct or delete a month while a payment for it waits on the phone", async () => {
    // Deleted now, it would be recorded again once the phone sends it (decision 0017).
    queuePayment({
      key: "a", account: 7, studentId: 5, studentName: "Amina Benali", forMonth: "2026-10", amount: "200",
      paidDate: "2026-10-10",
    });
    vi.spyOn(endpoints, "recordPayment").mockReturnValue(new Promise(() => {}));
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student() as never);
    vi.spyOn(endpoints, "getLedger").mockResolvedValue(paidLedger as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderWithProviders(
      <SignedIn>
        <PaymentSheetProvider>
          <Routes>
            <Route path="/students/:id" element={<StudentDetail />} />
          </Routes>
        </PaymentSheetProvider>
      </SignedIn>,
      { route: "/students/5" },
    );
    await userEvent.click(await screen.findByRole("button", { name: /^October 2026 · paid late/ }));
    expect(screen.getByText(/waiting to be sent: it can be changed or deleted once sent/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /edit this payment/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /delete this payment/i })).toBeNull();
  });

  it("corrects a mistyped amount, sending only what changed", async () => {
    const update = vi.spyOn(endpoints, "updatePayment").mockResolvedValue({} as never);
    await openOctober();
    await userEvent.click(screen.getByRole("button", { name: /edit this payment/i }));
    const amount = screen.getByLabelText(/^amount/i);
    await userEvent.clear(amount);
    await userEvent.type(amount, "150");
    await userEvent.click(screen.getByRole("button", { name: /^save/i }));
    expect(update).toHaveBeenCalledWith(5, 1, { amount: "150" });
    expect(await screen.findByText(/payment corrected: october 2026/i)).toBeInTheDocument();
  });

  it("reads a French decimal comma as a decimal point", async () => {
    const update = vi.spyOn(endpoints, "updatePayment").mockResolvedValue({} as never);
    await openOctober();
    await userEvent.click(screen.getByRole("button", { name: /edit this payment/i }));
    const amount = screen.getByLabelText(/^amount/i);
    await userEvent.clear(amount);
    await userEvent.type(amount, "150,5");
    await userEvent.click(screen.getByRole("button", { name: /^save/i }));
    expect(update).toHaveBeenCalledWith(5, 1, { amount: "150.5" });
  });

  it("can't save a correction that changes nothing", async () => {
    await openOctober();
    await userEvent.click(screen.getByRole("button", { name: /edit this payment/i }));
    expect(screen.getByRole("button", { name: /^save/i })).toBeDisabled();
  });

  it("asks before deleting, and only deletes once confirmed", async () => {
    const remove = vi.spyOn(endpoints, "deletePayment").mockResolvedValue(undefined as never);
    await openOctober();
    await userEvent.click(screen.getByRole("button", { name: /delete this payment/i }));
    expect(screen.getByText(/the month will be owed again/i)).toBeInTheDocument();
    expect(remove).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    expect(remove).toHaveBeenCalledWith(5, 1);
    expect(await screen.findByText(/payment deleted: october 2026/i)).toBeInTheDocument();
  });

  it("forgets the phone's copy of a payment deleted on purpose, so « Renvoyer » never brings it back", async () => {
    vi.spyOn(endpoints, "deletePayment").mockResolvedValue(undefined as never);
    queuePayment({
      key: "oct", account: 7, studentId: 5, studentName: "Fatima Zahra", forMonth: "2026-10", amount: "200",
      paidDate: "2026-10-10",
    });
    markSent("oct");
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student() as never);
    vi.spyOn(endpoints, "getLedger").mockResolvedValue(paidLedger as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    // Signed in: the copy forgotten is this account's (numbers repeat between accounts).
    renderWithProviders(
      <SignedIn>
        <PaymentSheetProvider>
          <Routes>
            <Route path="/students/:id" element={<StudentDetail />} />
          </Routes>
        </PaymentSheetProvider>
      </SignedIn>,
      { route: "/students/5" },
    );
    await userEvent.click(await screen.findByRole("button", { name: /^October 2026 · paid late/ }));
    await userEvent.click(screen.getByRole("button", { name: /delete this payment/i }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await screen.findByText(/payment deleted: october 2026/i);
    expect(sentOf(7)).toEqual([]);
  });

  it("offers no correction while offline", async () => {
    await openOctober();
    act(() => reportStored("2026-11-14T09:41:00"));
    expect(screen.queryByRole("button", { name: /edit this payment/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /delete this payment/i })).toBeNull();
    act(() => resetConnectivity());
  });
});

describe("StudentDetail note", () => {
  it("shows the teacher's note under the status", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student({ note: "Paie le samedi, en espèces." }) as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    expect(await screen.findByText("Paie le samedi, en espèces.")).toBeInTheDocument();
  });

  it("adds a note in its own small sheet, not the whole edit form, then refreshes the page", async () => {
    const getStudent = vi.spyOn(endpoints, "getStudent").mockResolvedValue(student() as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    const listClasses = vi.spyOn(endpoints, "listClasses").mockResolvedValue([] as never);
    const update = vi.spyOn(endpoints, "updateStudent").mockResolvedValue({} as never);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /add a note/i }));
    expect(screen.queryByLabelText(/first name/i)).toBeNull();
    expect(listClasses).not.toHaveBeenCalled();
    getStudent.mockResolvedValue(student({ note: "Père : Ahmed" }) as never);
    await userEvent.type(screen.getByRole("textbox", { name: /^note$/i }), "Père : Ahmed");
    await userEvent.click(screen.getByRole("button", { name: /^save/i }));
    expect(update).toHaveBeenCalledWith(5, { note: "Père : Ahmed" });
    expect(await screen.findByText("Père : Ahmed")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(getStudent).toHaveBeenCalledTimes(2);
  });

  it("edits an existing note in the same sheet, filled in", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student({ note: "Paie le samedi" }) as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /^edit$/i }));
    expect(screen.getByRole("dialog", { name: "Note on Fatima" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /^note$/i })).toHaveValue("Paie le samedi");
  });

  it("can't be changed offline", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student({ note: "Paie le samedi" }) as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    await screen.findByText("Paie le samedi");
    act(() => reportStored("2026-11-14T09:41:00"));
    // Greyed out rather than gone, so the page doesn't jump (decision 0021).
    expect(screen.getByRole("button", { name: /^edit$/i })).toBeDisabled();
    act(() => resetConnectivity());
  });
});

describe("StudentDetail punctuality", () => {
  it("puts the usual lateness and the total in one row", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(
      student({ average_days_late: 4, cumulative_drift: 34 }) as never,
    );
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    expect(await screen.findByText("A little late")).toBeInTheDocument();
    expect(screen.getByText("Usually 4 days late · 34 days in total")).toBeInTheDocument();
    expect(screen.queryByText("Late in total")).toBeNull();
  });

  it("says a student who pays on time does, without a 0-day average", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(
      student({ average_days_late: 0, cumulative_drift: 3 }) as never,
    );
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    expect(await screen.findByText("On time")).toBeInTheDocument();
    expect(screen.getByText("Pays on time · 3 days in total")).toBeInTheDocument();
  });

  it("keeps the total visible before any average exists", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student({ cumulative_drift: 6 }) as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    expect(await screen.findByText("6 days in total")).toBeInTheDocument();
    expect(screen.queryByText("On time")).toBeNull();
  });

  it("shows no group before the first payment is due, just that nothing is late", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student() as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    expect(await screen.findByText("On track")).toBeInTheDocument();
    expect(screen.queryByText("On time")).toBeNull();
  });
});

describe("StudentDetail opened on a month", () => {
  // September paid on time, October 9 days late.
  const paidLedger = {
    ...ledger,
    entries: [
      { cycle_number: 0, expected_due_date: "2026-09-01", paid_date: "2026-09-01", days_late: 0, amount: "200.00", cumulative_drift: 0, suspended: false, waived: false },
      { cycle_number: 1, expected_due_date: "2026-10-01", paid_date: "2026-10-10", days_late: 9, amount: "200.00", cumulative_drift: 9, suspended: false, waived: false },
    ],
  };

  beforeEach(() => {
    vi.spyOn(endpoints, "getLedger").mockResolvedValue(paidLedger as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
  });

  it("opens that month's details, then takes the month out of the address", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student() as never);
    renderPage("/students/5?month=2026-10");
    const sheet = await screen.findByRole("dialog", { name: "October 2026" });
    expect(sheet).toHaveTextContent(/Lateness\s*9 days/);
    // The address is cleaned up just after the sheet opens: wait for it, a slower machine is later.
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/students\/5$/));
  });

  it("doesn't open it again once closed and the page refreshes", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student() as never);
    renderPage("/students/5?month=2026-10");
    await screen.findByRole("dialog", { name: "October 2026" });
    await userEvent.click(screen.getByRole("button", { name: /close/i }));
    act(() => window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(endpoints.getStudent).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("turns to the school year the month is in", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student({ join_date: "2025-09-01" }) as never);
    vi.spyOn(endpoints, "getLedger").mockResolvedValue({
      ...paidLedger,
      entries: [
        { cycle_number: 6, expected_due_date: "2026-03-01", paid_date: "2026-03-02", days_late: 1, amount: "200.00", cumulative_drift: 1, suspended: false, waived: false },
        ...paidLedger.entries,
      ],
    } as never);
    renderPage("/students/5?month=2026-03");
    expect(await screen.findByRole("dialog", { name: "March 2026" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "2025–2026 school year" })).toBeInTheDocument();
  });

  it("ignores a month before the student joined, whose tile can't be opened either", async () => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student({ join_date: "2026-10-01" }) as never);
    vi.spyOn(endpoints, "getLedger").mockResolvedValue({ ...paidLedger, entries: paidLedger.entries.slice(1) } as never);
    renderPage("/students/5?month=2026-09");
    expect(await screen.findByRole("button", { name: /September 2026 · not enrolled/ })).toBeDisabled();
    // The month leaves the address in the same step that would have opened the sheet.
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/students\/5$/));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(["2026-13", "octobre", "2020-01", "2026-07"])("ignores a month it can't show (%s)", async (month) => {
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student() as never);
    renderPage(`/students/5?month=${month}`);
    await screen.findByText("Fatima Zahra");
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/students\/5$/));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("StudentDetail, the student's tasks", () => {
  const tasks = [
    { id: 3, text: "Demander le bon numéro", done_on: null, created_at: "2026-11-28T10:00:00", students: [{ id: 5, full_name: "Fatima Zahra" }] },
    {
      id: 2, text: "Vérifier avec le propriétaire", done_on: null, created_at: "2026-11-27T10:00:00",
      students: [{ id: 5, full_name: "Fatima Zahra" }, { id: 8, full_name: "Karim Bennis" }],
    },
    { id: 1, text: "Appeler le propriétaire", done_on: null, created_at: "2026-11-26T10:00:00", students: [] },
    { id: 4, text: "Déjà fait", done_on: "2026-11-20", created_at: "2026-11-19T10:00:00", students: [{ id: 5, full_name: "Fatima Zahra" }] },
  ];

  it("shows the tasks still to do about this student, naming only the others", async () => {
    vi.mocked(endpoints.listTasks).mockResolvedValue(tasks as never);
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student() as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    const section = within(await screen.findByRole("list", { name: "To do" }));
    const rows = section.getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("Demander le bon numéro"),
      expect.stringContaining("Vérifier avec le propriétairewith Karim Bennis"),
    ]);
    expect(section.queryByText(/Fatima Zahra/)).toBeNull();
    expect(screen.queryByText("Appeler le propriétaire")).toBeNull();
    expect(screen.queryByText("Déjà fait")).toBeNull();
  });

  it("adds a task with the student already picked", async () => {
    const create = vi.spyOn(endpoints, "createTask").mockResolvedValue({} as never);
    vi.spyOn(endpoints, "listStudents").mockResolvedValue([] as never);
    vi.spyOn(endpoints, "getStudent").mockResolvedValue(student() as never);
    vi.spyOn(endpoints, "listPeriods").mockResolvedValue([open] as never);
    renderPage();
    // No task yet: a quiet link, like the note's.
    await userEvent.click(await screen.findByRole("button", { name: "Add a task" }));
    const sheet = within(screen.getByRole("dialog"));
    expect(sheet.getByRole("button", { name: "Remove Fatima Zahra" })).toBeInTheDocument();
    await userEvent.type(sheet.getByLabelText("What needs doing"), "Demander le bon numéro");
    await userEvent.click(sheet.getByRole("button", { name: "Add task" }));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ text: "Demander le bon numéro", student_ids: [5] }));
  });
});
