import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, screen, within } from "@testing-library/react";
import { renderWithProviders } from "../test/render";
import * as endpoints from "../api/endpoints";
import { PaymentSheetProvider } from "../components/PaymentSheet";
import { Dashboard } from "./Dashboard";
import { reportStored, resetConnectivity } from "../lib/connectivity";
import { outboxEntries, queuePayment, markRefused } from "../lib/outbox";
import { SignedIn } from "../test/auth";

function digest(over: Partial<Record<string, unknown>> = {}) {
  return {
    student_id: 1, name: "Amina Benali", class_label: "2BAC — Groupe A",
    monthly_price: "300.00", price_status: "priced", cumulative_drift: 25, months_overdue: 2,
    amount_owed: "600.00", ...over,
  };
}

function summary(over: Partial<Record<string, unknown>> = {}) {
  return {
    as_of: "2026-11-14",
    total_collected_this_month: "1300.00",
    share_this_month: { percent: "25", school: "325.00", teacher: "975.00" },
    total_outstanding: "6400.00",
    active_students: 4,
    leavers_with_debt: 0,
    owed_by_leavers: "0",
    top_debtors: [],
    unbilled_students: [],
    missing_leave_date: [],
    this_month: { expected: "0", settled: "0", students_expected: 0, students_settled: 0 },
    due_this_week: [],
    school_share_pending: null,
    recorded_today: [],
    ...over,
  };
}

function renderHome() {
  renderWithProviders(
    <PaymentSheetProvider>
      <Dashboard />
    </PaymentSheetProvider>,
  );
}

const chaseList = () => within(screen.getByRole("list", { name: /who to chase/i }));
/** Opens a folded line of Accueil (« À traiter », « Cette semaine »), as the teacher would. */
const openFold = async (name: RegExp) => userEvent.click(await screen.findByRole("button", { name }));

beforeEach(() => {
  vi.spyOn(endpoints, "getDashboardSummary");
  vi.spyOn(endpoints, "listTasks").mockResolvedValue([]);
});

describe("Accueil", () => {
  it("names the month and shows what came in, leaving older debts to « À relancer »", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(summary() as never);
    renderHome();
    expect(await screen.findByRole("heading", { level: 1, name: "November 2026" })).toBeInTheDocument();
    expect(screen.getByText("Collected")).toBeInTheDocument();
    expect(screen.getByText("1,300 DH")).toBeInTheDocument();
    // The total owed (older months included) isn't on the card: « À relancer » gives it.
    expect(screen.queryByText("6,400 DH")).toBeNull();
  });

  it("puts taking a payment one tap away", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(summary() as never);
    vi.spyOn(endpoints, "listStudents").mockResolvedValue([]);
    renderHome();
    await userEvent.click(await screen.findByRole("button", { name: /record a payment/i }));
    // No student given, so the sheet starts by asking who.
    expect(await screen.findByRole("dialog", { name: /record a payment/i })).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/search for a student/i)).toBeInTheDocument();
  });

  it("ranks who to chase by money, one short line each: months unpaid and class", async () => {
    // Lateness is left to Ponctualité: on a phone it pushed the class off the end of the line.
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(
      summary({
        top_debtors: [
          digest({ student_id: 2, name: "Youssef El Amrani", amount_owed: "900.00", months_overdue: 3, cumulative_drift: 1 }),
          digest({ student_id: 1, name: "Amina Benali", amount_owed: "240.00", months_overdue: 1, cumulative_drift: 25 }),
        ],
      }) as never,
    );
    renderHome();
    await screen.findByText("Youssef El Amrani");
    const rows = chaseList().getAllByRole("link");
    expect(rows[0]).toHaveTextContent("Youssef El Amrani");
    expect(rows[0]).toHaveTextContent("900 DH");
    expect(rows[0]).toHaveTextContent("3 months unpaid · 2BAC — Groupe A");
    expect(rows[0]).toHaveAttribute("href", "/students/2");
    expect(rows[1]).toHaveTextContent("240 DH");
    expect(rows[1]).toHaveTextContent("1 month unpaid · 2BAC — Groupe A");
    expect(chaseList().queryByText(/late/)).toBeNull();
  });

  it("shows the five who owe most, then the others on a tap", async () => {
    const debtors = ["A", "B", "C", "D", "E", "F", "G"].map((letter, i) =>
      digest({ student_id: i + 1, name: `Élève ${letter}`, amount_owed: String(700 - i * 100) }),
    );
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(summary({ top_debtors: debtors }) as never);
    renderHome();
    // The count and the total of the rows, beside the heading.
    expect(await screen.findByText(/7\sstudents\s·\s2,800\sDH/)).toBeInTheDocument();
    expect(chaseList().getAllByRole("link")).toHaveLength(5);
    await userEvent.click(screen.getByRole("button", { name: "Show the 2 other students" }));
    expect(chaseList().getAllByRole("link")).toHaveLength(7);
    await userEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(chaseList().getAllByRole("link")).toHaveLength(5);
  });

  it("says so plainly when nobody owes anything", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(summary() as never);
    renderHome();
    expect(await screen.findByText(/everyone is up to date/i)).toBeInTheDocument();
  });

  it("stays quiet when there is nothing needing attention, and no leavers owe", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(summary() as never);
    renderHome();
    await screen.findByText("1,300 DH");
    expect(screen.queryByText(/needs attention/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/left owing/i)).not.toBeInTheDocument();
  });

  it("flags a student with no price, with a way to fix it", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(
      summary({ unbilled_students: [digest({ student_id: 6, name: "Mehdi Alaoui", amount_owed: "0" })] }) as never,
    );
    renderHome();
    // Folded under « À traiter », amber, which says there is something to check.
    await openFold(/^To handle.*1\sto check/);
    expect(screen.getByText(/needs attention/i)).toBeInTheDocument();
    expect(screen.getByText(/Mehdi Alaoui has no price/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /choose a pack/i })).toHaveAttribute("href", "/students/6");
  });

  it("flags someone marked as gone whose billing is still running", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(
      summary({ missing_leave_date: [digest({ student_id: 5, name: "Fatima Zahra" })] }) as never,
    );
    renderHome();
    await openFold(/^To handle/);
    expect(screen.getByText(/no departure date/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /fix/i })).toHaveAttribute("href", "/students/5");
  });

  it("links to former students who left owing, when there are some", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(
      summary({ leavers_with_debt: 2, owed_by_leavers: "6170.00" }) as never,
    );
    renderHome();
    const link = await screen.findByRole("link", { name: /left owing/i });
    expect(link).toHaveAttribute("href", "/reports/leavers");
    expect(link).toHaveTextContent("6,170 DH");
    expect(link).toHaveTextContent("2");
  });

  it("surfaces a failed load instead of an empty page", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockRejectedValue(new Error("down"));
    renderHome();
    expect(await screen.findByText(/something went wrong/i)).toBeInTheDocument();
  });

  it("says how much of this month's money is yours, after the school's share", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(summary() as never);
    renderHome();
    expect(await screen.findByText("Your share")).toBeInTheDocument();
    expect(screen.getByText("975 DH")).toBeInTheDocument();
  });

  it("says nothing about a share when there is none", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(
      summary({ share_this_month: { percent: "0", school: "0.00", teacher: "1300.00" } }) as never,
    );
    renderHome();
    await screen.findByText("1,300 DH");
    expect(screen.queryByText(/is yours/)).toBeNull();
  });

  it("keeps taking a payment possible offline, since it is kept on the phone", async () => {
    // Decision 0017: payments are handed over in class, where there is no signal.
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(summary() as never);
    renderHome();
    await screen.findByText("1,300 DH");
    act(() => reportStored("2026-11-14T09:41:00"));
    expect(screen.getByRole("button", { name: /record a payment/i })).toBeEnabled();
    act(() => resetConnectivity());
  });
});

describe("Accueil, this month's fees and the week ahead", () => {
  it("shows how far along this month's fees are", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(
      summary({
        this_month: { expected: "3200.00", settled: "2450.00", students_expected: 12, students_settled: 9 },
      }) as never,
    );
    renderHome();
    // A ring « 9/12 have paid », named for screen readers, and what is still to come this month.
    expect(await screen.findByRole("img", { name: /9 of 12 students paid/i })).toBeInTheDocument();
    expect(screen.getByText("9/12")).toBeInTheDocument();
    expect(screen.getByText("Due this month")).toBeInTheDocument();
    expect(screen.getByText("have paid")).toBeInTheDocument();
    expect(screen.getByText("750 DH")).toBeInTheDocument(); // 3,200 − 2,450, in cents
  });

  it("leaves the fees out when nothing is due this month", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(summary() as never);
    renderHome();
    await screen.findByText("Collected");
    expect(screen.queryByRole("img", { name: /students paid/i })).toBeNull();
    expect(screen.queryByText("Due this month")).toBeNull();
  });

  it("lists who is due this week, saying today and tomorrow in words", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(
      summary({
        due_this_week: [
          { student_id: 4, name: "Omar Tazi", class_label: "TC — Groupe A", due_date: "2026-11-14", amount: "200.00" },
          { student_id: 7, name: "Sara Idrissi", class_label: null, due_date: "2026-11-15", amount: "220.00" },
          { student_id: 9, name: "Ilyas Tahiri", class_label: null, due_date: "2026-11-18", amount: "150.00" },
        ],
      }) as never,
    );
    renderHome();
    // One line with the count and the total, opening on a tap.
    await openFold(/^This week.*3\spayments due\s·\s570\sDH/);
    const week = within(screen.getByRole("list", { name: /this week/i }));
    const rows = week.getAllByRole("link");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/Omar Tazi.*Due today.*200\sDH/),
      expect.stringMatching(/Sara Idrissi.*Due tomorrow.*220\sDH/),
      expect.stringMatching(/Ilyas Tahiri.*Due Wednesday.*150\sDH/),
    ]);
  });

  it("leaves the week out when nobody is due", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(summary() as never);
    renderHome();
    await screen.findByText("Collected");
    expect(screen.queryByRole("list", { name: /this week/i })).toBeNull();
  });
});

describe("Accueil, the school's share", () => {
  it("reminds that last month's share is still to hand over, with a link to do it", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(
      summary({ school_share_pending: { year: 2026, month: 10, remaining: "402.50" } }) as never,
    );
    renderHome();
    await openFold(/^To handle/);
    expect(screen.getByText(/school's share to hand over \(October 2026\)/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /hand over/i })).toHaveAttribute("href", "/reports/school");
  });
});

describe("Accueil, what was recorded today", () => {
  const recorded = (over: Partial<Record<string, unknown>> = {}) => ({
    student_id: 3, name: "Omar Tazi", class_label: "TC — Groupe A", cycle_number: 2,
    for_month: "2026-11", paid_date: "2026-11-14", amount: "200.00", ...over,
  });

  it("lists today's payments right under the pay button, each opening its month", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(
      summary({
        recorded_today: [
          recorded(),
          // Back-dated: September's, paid on 5 September, typed in today.
          recorded({ student_id: 8, name: "Sara Idrissi", for_month: "2026-09", paid_date: "2026-09-05", amount: "240.00" }),
        ],
      }) as never,
    );
    renderHome();
    await openFold(/^To handle.*2\spayments today/);
    const heading = screen.getByRole("heading", { name: "Collected today · 2" });
    const rows = within(screen.getByRole("list", { name: "Collected today" })).getAllByRole("link");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/Omar Tazi.*November 2026.*200\sDH/),
      expect.stringMatching(/Sara Idrissi.*September 2026 · paid on Sep 5.*240\sDH/),
    ]);
    // Paid today goes without saying.
    expect(rows[0]).not.toHaveTextContent(/paid on/);
    expect(rows[0]).toHaveAttribute("href", "/students/3?month=2026-11");
    expect(rows[1]).toHaveAttribute("href", "/students/8?month=2026-09");
    expect(screen.getByText("Tap a line to fix a typo.")).toBeInTheDocument();
    // Inside « À traiter » (shown right after the pay button, by CSS order, before the chase list).
    expect(screen.getByRole("button", { name: /^To handle/ }).closest("section")).toContainElement(heading);
  });

  it("leaves the section out when nothing was recorded today", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(summary() as never);
    renderHome();
    await screen.findByText("Collected");
    expect(screen.queryByText(/collected today/i)).toBeNull();
    expect(screen.queryByText(/fix a typo/i)).toBeNull();
  });
});

describe("Accueil, payments kept on the phone (decision 0017)", () => {
  function kept(key: string, over: { account?: number; studentName?: string; forMonth?: string; amount?: string } = {}) {
    queuePayment({
      key, account: 7, studentId: 13, studentName: "Amina Benali", forMonth: "2026-10", amount: "200",
      paidDate: "2026-10-20", ...over,
    });
  }

  function renderSignedIn() {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(summary() as never);
    // Sending never finishes here, so what waits stays waiting.
    vi.spyOn(endpoints, "recordPayment").mockReturnValue(new Promise(() => {}));
    renderWithProviders(
      <SignedIn>
        <PaymentSheetProvider>
          <Dashboard />
        </PaymentSheetProvider>
      </SignedIn>,
    );
  }

  it("says what waits to be sent, and its total, apart from the figures", async () => {
    kept("a");
    kept("b", { studentName: "Mehdi Sélami", forMonth: "2026-11", amount: "199.5" });
    kept("theirs", { account: 8, amount: "1000" });
    renderSignedIn();
    expect(await screen.findByRole("heading", { name: "2 payments waiting to be sent" })).toBeInTheDocument();
    expect(screen.getByText(/399\.50\sDH/)).toBeInTheDocument();
    // Said plainly: nothing goes while Ardoise is closed (no background sending on iOS).
    expect(screen.getByText(/they will be sent when Ardoise is open and online/i)).toBeInTheDocument();
    expect(screen.getByText("Mehdi Sélami")).toBeInTheDocument();
    // The server's figures stay the server's.
    expect(screen.getByText("1,300 DH")).toBeInTheDocument();
  });

  it("shows a refused payment with the server's reason until the teacher has checked it", async () => {
    kept("a");
    markRefused("a", { message: "Cet élève ne paie rien", code: "payment_student_free" });
    renderSignedIn();
    expect(await screen.findByRole("heading", { name: "1 payment not recorded: please check" })).toBeInTheDocument();
    expect(screen.getByText("Cet élève ne paie rien")).toBeInTheDocument();
    // What was typed, so it can be entered again before clearing the card.
    expect(screen.getByText(/paid on oct 20, 2026/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Amina Benali\s*October 2026/ })).toHaveAttribute(
      "href",
      "/students/13?month=2026-10",
    );
    await userEvent.click(screen.getByRole("button", { name: "I've checked" }));
    expect(screen.queryByRole("heading", { name: /not recorded/ })).toBeNull();
    expect(outboxEntries()).toEqual([]);
  });

  it("still shows what waits when Accueil itself has nothing stored offline", async () => {
    kept("a");
    vi.mocked(endpoints.getDashboardSummary).mockRejectedValue(new Error("offline"));
    vi.spyOn(endpoints, "recordPayment").mockReturnValue(new Promise(() => {}));
    renderWithProviders(
      <SignedIn>
        <PaymentSheetProvider>
          <Dashboard />
        </PaymentSheetProvider>
      </SignedIn>,
    );
    expect(await screen.findByRole("heading", { name: "1 payment waiting to be sent" })).toBeInTheDocument();
  });

  it("marks a student to chase whose payment waits on the phone", async () => {
    kept("a"); // Amina, student 13
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(
      summary({
        top_debtors: [digest({ student_id: 13, name: "Amina Benali", amount_owed: "240.00", months_overdue: 1 })],
      }) as never,
    );
    vi.spyOn(endpoints, "recordPayment").mockReturnValue(new Promise(() => {}));
    renderWithProviders(
      <SignedIn>
        <PaymentSheetProvider>
          <Dashboard />
        </PaymentSheetProvider>
      </SignedIn>,
    );
    await screen.findByRole("heading", { name: "1 payment waiting to be sent" });
    expect(chaseList().getByRole("link")).toHaveTextContent("Payment waiting to be sent · 1 month unpaid");
  });

  it("says how long payments have waited, and to open Ardoise online once it's days", async () => {
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
    queuePayment(
      { key: "old", account: 7, studentId: 13, studentName: "Amina Benali", forMonth: "2026-10", amount: "200", paidDate: "2026-10-20" },
      { now: daysAgo(3) },
    );
    queuePayment(
      { key: "new", account: 7, studentId: 14, studentName: "Karim Bennis", forMonth: "2026-11", amount: "200", paidDate: "2026-11-20" },
    );
    renderSignedIn();
    const weekday = new Intl.DateTimeFormat("en", { weekday: "long" }).format(daysAgo(3));
    expect(
      await screen.findByText(`Waiting since ${weekday}. Open Ardoise with a connection to send them.`),
    ).toBeInTheDocument();
  });

  it.each([
    [0, "Waiting since today."],
    [1, "Waiting since yesterday."],
  ])("says a payment kept %i day(s) ago has waited since then, quietly", async (n, text) => {
    queuePayment(
      { key: "a", account: 7, studentId: 13, studentName: "Amina Benali", forMonth: "2026-10", amount: "200", paidDate: "2026-10-20" },
      { now: new Date(Date.now() - n * 86_400_000) },
    );
    renderSignedIn();
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("gives the date once it's over a week", async () => {
    const tenDays = new Date(Date.now() - 10 * 86_400_000);
    queuePayment(
      { key: "a", account: 7, studentId: 13, studentName: "Amina Benali", forMonth: "2026-10", amount: "200", paidDate: "2026-10-20" },
      { now: tenDays },
    );
    renderSignedIn();
    const date = new Intl.DateTimeFormat("en", { day: "numeric", month: "short" }).format(tenDays);
    expect(await screen.findByText(new RegExp(`^Waiting since ${date}\\.`))).toBeInTheDocument();
  });

  it("shows nothing about another account's payments", async () => {
    kept("theirs", { account: 8 });
    renderSignedIn();
    await screen.findByText("1,300 DH");
    expect(screen.queryByRole("heading", { name: /waiting to be sent/ })).toBeNull();
  });
});

describe("Accueil, the to-do list", () => {
  it("says how many tasks are left, leading to them, and nothing when none", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(summary() as never);
    vi.mocked(endpoints.listTasks).mockResolvedValue([
      { id: 2, text: "A", done_on: null, created_at: "2026-11-28T10:00:00", students: [] },
      { id: 1, text: "B", done_on: "2026-11-27", created_at: "2026-11-27T10:00:00", students: [] },
    ] as never);
    renderHome();
    await openFold(/^To handle.*1 task to do/);
    expect(screen.getByRole("link", { name: "1 task to do" })).toHaveAttribute("href", "/tasks");
  });

  it("stays quiet when there is nothing to do", async () => {
    vi.mocked(endpoints.getDashboardSummary).mockResolvedValue(summary() as never);
    renderHome();
    await screen.findByText("1,300 DH");
    expect(screen.queryByRole("link", { name: /to do/ })).toBeNull();
  });
});
