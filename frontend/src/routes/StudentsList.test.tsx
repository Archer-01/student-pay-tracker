import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "../test/render";
import { SignedIn } from "../test/auth";
import * as endpoints from "../api/endpoints";
import { reportStored, resetConnectivity } from "../lib/connectivity";
import { OUTBOX_KEY } from "../lib/outbox";
import { StudentsList } from "./StudentsList";

function student(over: Partial<Record<string, unknown>>) {
  return {
    id: 1, full_name: "Amina Benali", is_repeating: false, status: "active",
    school_class: { id: 5, level: "2BAC", name: "Groupe A" }, cumulative_drift: 0,
    months_overdue: 0, amount_owed: "0.00", monthly_price: "240.00", price_status: "priced", average_days_late: 0, ...over,
  };
}

const rows = [
  student({ id: 3, full_name: "Youssef El Amrani", months_overdue: 2, amount_owed: "600.00", cumulative_drift: 9, average_days_late: 9 }),
  student({ id: 1, full_name: "Amina Benali" }),
  student({ id: 2, full_name: "Karim Bennis", months_overdue: 1, amount_owed: "190.00", school_class: null, average_days_late: 4 }),
  student({ id: 4, full_name: "Zineb Nouri", average_days_late: null }),
];

const former = [student({ id: 9, full_name: "Mehdi Alaoui", status: "inactive", months_overdue: 1, amount_owed: "240.00" })];

beforeEach(() => {
  vi.spyOn(endpoints, "listStudents").mockImplementation(
    async (params = {}) => (params.status === "inactive" ? former : rows) as never,
  );
  vi.spyOn(endpoints, "listClasses").mockResolvedValue([{ id: 5, level: "2BAC", name: "Groupe A" }] as never);
});

/** The search is behind the magnifier: tap it, then type. */
async function typeSearch(text: string) {
  await userEvent.click(screen.getByRole("button", { name: "Search" }));
  await userEvent.type(screen.getByRole("searchbox"), text);
}

/** The pills past « Tous » and « Impayés » sit behind « Filtrer »: open it, pick one. */
async function pickFromMenu(name: string) {
  await userEvent.click(screen.getByRole("button", { name: "Filter" }));
  await userEvent.click(screen.getByRole("radio", { name }));
}

const list = () => within(screen.getByRole("list", { name: "Students" }));

describe("StudentsList", () => {
  it("lists current students alphabetically, one line each", async () => {
    renderWithProviders(<StudentsList />);
    await screen.findByText("Amina Benali");
    const names = list().getAllByRole("link").map((a) => a.textContent);
    expect(names[0]).toMatch(/^AB.*Amina Benali/);
    expect(names[1]).toMatch(/Karim Bennis/);
    expect(names[2]).toMatch(/Youssef El Amrani/);
    expect(endpoints.listStudents).toHaveBeenCalledWith(expect.objectContaining({ status: "active" }));
  });

  it("says on each row what is owed, how many months and how late", async () => {
    renderWithProviders(<StudentsList />);
    const row = (await screen.findByText("Youssef El Amrani")).closest("a")!;
    expect(row).toHaveTextContent("600 DH");
    expect(row).toHaveTextContent("2 months unpaid");
    expect(row).toHaveTextContent("9 days late");
    expect(row).toHaveTextContent("2BAC — Groupe A");
    expect(row).toHaveAttribute("href", "/students/3");
  });

  it("shows who owes money, most first, with one tap", async () => {
    renderWithProviders(<StudentsList />);
    await screen.findByText("Amina Benali");
    await userEvent.click(screen.getByRole("radio", { name: /^Unpaid/ }));
    await waitFor(() => expect(list().getAllByRole("link")).toHaveLength(2));
    const names = list().getAllByRole("link").map((a) => a.textContent);
    expect(names[0]).toMatch(/Youssef/);
    expect(names[1]).toMatch(/Karim/);
  });

  it("opens on the filter and search in the address, so « ‹ Élèves » finds the list as it was left", async () => {
    renderWithProviders(<StudentsList />, { route: "/students?filter=owing&q=you" });
    await waitFor(() => expect(list().getAllByRole("link")).toHaveLength(1));
    expect(screen.getByRole("radio", { name: /^Unpaid/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("searchbox")).toHaveValue("you");
    expect(list().getByRole("link")).toHaveTextContent("Youssef");
  });

  it("keeps the search behind a magnifier: no box and no keyboard until it is tapped", async () => {
    renderWithProviders(<StudentsList />);
    await screen.findByText("Amina Benali");
    expect(screen.queryByRole("searchbox")).toBeNull();
    const magnifier = screen.getByRole("button", { name: "Search" });
    expect(magnifier).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(magnifier);
    // Focused from inside the tap, or iOS wouldn't open the keyboard.
    expect(screen.getByRole("searchbox")).toHaveFocus();
    expect(magnifier).toHaveAttribute("aria-expanded", "true");
  });

  it("puts the box away again when it is left empty, and keeps it while it holds a search", async () => {
    renderWithProviders(<StudentsList />);
    await screen.findByText("Amina Benali");
    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    await userEvent.click(document.body); // tapped away, nothing typed
    await waitFor(() => expect(screen.queryByRole("searchbox")).toBeNull());

    await typeSearch("karim");
    await userEvent.click(document.body);
    expect(screen.getByRole("searchbox")).toHaveValue("karim");
    // Emptied by hand and tapped away: closed, and the address holds no search.
    await userEvent.clear(screen.getByRole("searchbox"));
    await userEvent.click(document.body);
    await waitFor(() => expect(screen.queryByRole("searchbox")).toBeNull());
    expect(await screen.findByText("Zineb Nouri")).toBeInTheDocument();
  });

  it("keeps the row until a tap on a chip has finished, or the page would move under the finger", async () => {
    renderWithProviders(<StudentsList />);
    await screen.findByText("Amina Benali");
    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    // The tap blurs the empty field; the chip must still be where it was when the tap ends.
    await userEvent.click(screen.getByRole("radio", { name: /^Unpaid/ }));
    expect(screen.getByRole("radio", { name: /^Unpaid/ })).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(screen.queryByRole("searchbox")).toBeNull());
    // Closing the row must not write the address back as it was before the tap.
    expect(screen.getByRole("radio", { name: /^Unpaid/ })).toHaveAttribute("aria-checked", "true");
  });

  it("tapping the magnifier while the box is open leaves it open and focused", async () => {
    renderWithProviders(<StudentsList />);
    await screen.findByText("Amina Benali");
    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByRole("searchbox")).toHaveFocus();
  });

  it("counts everyone and who owes on their chips, whichever chip is picked", async () => {
    renderWithProviders(<StudentsList />);
    expect(await screen.findByRole("radio", { name: "All · 4" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Unpaid · 2" })).toBeInTheDocument();
    await pickFromMenu("2BAC — Groupe A");
    expect(screen.getByRole("radio", { name: "All · 4" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Unpaid · 2" })).toBeInTheDocument();
  });

  it("keeps « Ponctualité », the groups and « Anciens » behind « Filtrer », and folds them once one is chosen", async () => {
    renderWithProviders(<StudentsList />);
    await screen.findByText("Amina Benali");
    expect(screen.queryByRole("radio", { name: "Punctuality" })).toBeNull();
    const button = screen.getByRole("button", { name: "Filter" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("radio", { name: "Punctuality" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "2BAC — Groupe A" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Former" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "2BAC — Groupe A" }));
    expect(screen.queryByRole("radio", { name: "Punctuality" })).toBeNull();
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("shows the filter that is on, whole, under the line, and one tap takes it off", async () => {
    renderWithProviders(<StudentsList />);
    await screen.findByText("Amina Benali");
    await pickFromMenu("2BAC — Groupe A");
    const on = screen.getByRole("button", { name: "Remove the filter: 2BAC — Groupe A" });
    expect(on).toHaveTextContent("2BAC — Groupe A");
    expect(list().queryByText("Karim Bennis")).toBeNull();
    await userEvent.click(on);
    expect(screen.queryByRole("button", { name: /^Remove the filter/ })).toBeNull();
    expect(await screen.findByText("Karim Bennis")).toBeInTheDocument();
  });

  it("opens on a filter from the address with its pill showing, menu shut", async () => {
    renderWithProviders(<StudentsList />, { route: "/students?filter=punctuality" });
    expect(await screen.findByRole("button", { name: "Remove the filter: Punctuality" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Filter" })).toHaveAttribute("aria-expanded", "false");
  });

  it("folds the menu when « Tous » or « Impayés » is tapped instead", async () => {
    renderWithProviders(<StudentsList />);
    await screen.findByText("Amina Benali");
    await userEvent.click(screen.getByRole("button", { name: "Filter" }));
    await userEvent.click(screen.getByRole("radio", { name: /^Unpaid/ }));
    expect(screen.queryByRole("radio", { name: "Punctuality" })).toBeNull();
    expect(screen.getByRole("radio", { name: /^Unpaid/ })).toHaveAttribute("aria-checked", "true");
  });

  it("counts only the students the search finds", async () => {
    renderWithProviders(<StudentsList />);
    await screen.findByRole("radio", { name: "All · 4" });
    await typeSearch("Karim");
    expect(await screen.findByRole("radio", { name: "All · 1" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Unpaid · 1" })).toBeInTheDocument();
  });

  it("searches on the phone, so it works offline, without case or accents", async () => {
    // A search sent to the server has an address of its own, never copied for offline use: the
    // teacher in class got « Pas encore disponible hors ligne » for typing a name.
    renderWithProviders(<StudentsList />);
    await screen.findByText("Karim Bennis");
    await typeSearch("AMRÂNI");
    await waitFor(() => expect(screen.queryByText("Karim Bennis")).not.toBeInTheDocument());
    expect(list().getAllByRole("link").map((a) => a.textContent)).toEqual([expect.stringMatching(/Youssef El Amrani/)]);
    for (const [params] of vi.mocked(endpoints.listStudents).mock.calls) {
      // The stored copies' exact addresses: never a search of its own.
      expect([{ status: "active" }, { status: "inactive" }]).toContainEqual(params);
    }
  });

  it("finds former students too when a name is typed, after the current ones, marked as left", async () => {
    renderWithProviders(<StudentsList />);
    await screen.findByText("Karim Bennis");
    expect(screen.queryByText("Mehdi Alaoui")).toBeNull(); // not in the plain list
    await typeSearch("al");
    await waitFor(() => expect(list().getAllByRole("link")).toHaveLength(2));
    const [current, left] = list().getAllByRole("link");
    expect(current).toHaveTextContent("Amina Benali");
    expect(current).not.toHaveTextContent("Left");
    expect(left).toHaveTextContent("Mehdi Alaoui");
    expect(left).toHaveTextContent(/^MAMehdi AlaouiLeft/);
    expect(left).toHaveAttribute("href", "/students/9");
    // The chips still count current students only.
    expect(screen.getByRole("radio", { name: "All · 1" })).toBeInTheDocument();
  });

  it("keeps the other chips to current students, search or not", async () => {
    renderWithProviders(<StudentsList />);
    await screen.findByText("Karim Bennis");
    await userEvent.click(screen.getByRole("radio", { name: /^Unpaid/ }));
    await typeSearch("mehdi");
    expect(await screen.findByText("Everyone is up to date.")).toBeInTheDocument();
  });

  it("filters by class on the phone, without asking the server again", async () => {
    renderWithProviders(<StudentsList />);
    await screen.findByText("Karim Bennis");
    await pickFromMenu("2BAC — Groupe A");
    await waitFor(() => expect(screen.queryByText("Karim Bennis")).not.toBeInTheDocument());
    expect(list().getAllByRole("link").map((a) => a.textContent)).toEqual([
      expect.stringMatching(/Amina Benali/),
      expect.stringMatching(/Youssef El Amrani/),
      expect.stringMatching(/Zineb Nouri/),
    ]);
    expect(endpoints.listStudents).not.toHaveBeenCalledWith(expect.objectContaining({ class_id: expect.anything() }));
  });

  it("keeps former students behind their own chip", async () => {
    renderWithProviders(<StudentsList />);
    await screen.findByText("Amina Benali");
    vi.mocked(endpoints.listStudents).mockImplementation(async (params) =>
      (params?.status === "inactive" ? [student({ id: 9, full_name: "Omar Tazi", status: "inactive" })] : rows) as never,
    );
    await pickFromMenu("Former");
    await waitFor(() =>
      expect(endpoints.listStudents).toHaveBeenLastCalledWith(expect.objectContaining({ status: "inactive" })),
    );
    expect(await screen.findByText("Omar Tazi")).toBeInTheDocument();
    expect(screen.queryByText("Amina Benali")).not.toBeInTheDocument();
    // The counts are still the current students'.
    expect(screen.getByRole("radio", { name: "All · 4" })).toBeInTheDocument();
  });

  it("ranks who pays late, worst first, leaving out students with nothing due yet", async () => {
    renderWithProviders(<StudentsList />);
    await screen.findByText("Amina Benali");
    await pickFromMenu("Punctuality");
    const shown = list().getAllByRole("link").map((a) => a.textContent);
    expect(shown).toEqual([
      expect.stringMatching(/Youssef El Amrani.*Usually 9 days late.*Often late/),
      expect.stringMatching(/Karim Bennis.*Usually 4 days late.*A little late/),
      expect.stringMatching(/Amina Benali.*Pays on time.*On time/),
    ]);
  });

  it("offline, « + Student » opens a task worded « Enroll a student: », to finish typing and do back online (0028)", async () => {
    const create = vi.spyOn(endpoints, "createTask");
    renderWithProviders(
      <SignedIn>
        <StudentsList />
      </SignedIn>,
    );
    await screen.findByText("Amina Benali");
    act(() => reportStored("2026-11-14T09:41:00"));
    // Tappable, not greyed out, and in the same place: the page doesn't move.
    await userEvent.click(screen.getByRole("button", { name: /student/i }));
    const text = screen.getByLabelText<HTMLTextAreaElement>("What needs doing");
    expect(text).toHaveValue("Enroll a student: ");
    expect(text).toHaveFocus();
    expect(text.selectionStart).toBe("Enroll a student: ".length); // the caret waits at the end
    await userEvent.type(text, "Sara, 0612345678");
    await userEvent.click(screen.getByRole("button", { name: "Add task" }));
    expect(JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? "[]")).toEqual([
      expect.objectContaining({ kind: "task", text: "Enroll a student: Sara, 0612345678", students: [], attempted: false }),
    ]);
    expect(create).not.toHaveBeenCalled();
    act(() => resetConnectivity());
  });

  it("online, « + Student » is the link to the enrolment form", async () => {
    renderWithProviders(<StudentsList />);
    await screen.findByText("Amina Benali");
    expect(screen.getByRole("link", { name: /student/i })).toHaveAttribute("href", "/students/new");
  });
});
