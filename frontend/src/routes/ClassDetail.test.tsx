import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { renderWithProviders } from "../test/render";
import * as endpoints from "../api/endpoints";
import { ApiError } from "../api/client";
import { reportOffline, resetConnectivity } from "../lib/connectivity";
import { ClassDetail } from "./ClassDetail";

const schoolClass = {
  id: 5, level: "2BAC", name: "Groupe A", created_at: "2026-09-01T00:00:00", student_count: 3,
  cumulative_drift: 12, as_of: "2026-11-21",
};

function student(over: Partial<Record<string, unknown>>) {
  return {
    id: 1, full_name: "Amina Benali", status: "active", cumulative_drift: 0, months_overdue: 0,
    amount_owed: "0.00", monthly_price: "300.00", price_status: "priced", ...over,
  };
}

// Deliberately not in alphabetical order: the page sorts the roster by name.
const roster = [
  student({ id: 3, full_name: "Youssef El Amrani", months_overdue: 2, amount_owed: "600.00", cumulative_drift: 9 }),
  student({ id: 1, full_name: "Amina Benali" }),
  student({ id: 2, full_name: "Karim Bennis", status: "inactive" }),
];

beforeEach(() => {
  vi.spyOn(endpoints, "getClass").mockResolvedValue(schoolClass as never);
  vi.spyOn(endpoints, "listStudents").mockResolvedValue(roster as never);
  vi.spyOn(endpoints, "updateClass").mockResolvedValue({} as never);
  vi.spyOn(endpoints, "deleteClass").mockResolvedValue(undefined as never);
  vi.spyOn(endpoints, "downloadClassRoster").mockResolvedValue(undefined as never);
});

afterEach(() => {
  resetConnectivity();
  vi.restoreAllMocks();
});

async function renderClass() {
  renderWithProviders(
    <Routes>
      <Route path="/settings/classes/:id" element={<ClassDetail />} />
      <Route path="/settings/classes" element={<p>All the classes</p>} />
    </Routes>,
    { route: "/settings/classes/5" },
  );
  await screen.findByRole("heading", { name: "2BAC — Groupe A" });
}

const rosterList = () => within(screen.getByRole("list", { name: "2BAC — Groupe A" }));
const dialog = () => within(screen.getByRole("dialog"));

describe("ClassDetail", () => {
  it("reads the class and its students from the id in the address", async () => {
    await renderClass();
    expect(endpoints.getClass).toHaveBeenCalledWith(5);
    expect(endpoints.listStudents).toHaveBeenCalledWith({ class_id: 5 });
    // Two current students: Karim has left, and is counted apart.
    expect(screen.getByText("2 students · 12 days late")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /levels and groups/i })).toHaveAttribute("href", "/settings/classes");
  });

  it("leaves lateness out of the summary when nobody is late", async () => {
    vi.mocked(endpoints.getClass).mockResolvedValue({ ...schoolClass, cumulative_drift: 0 } as never);
    await renderClass();
    expect(screen.getByText("2 students")).toBeInTheDocument();
  });

  it("lists its current students by name, and those who left apart, each row linking to the student", async () => {
    await renderClass();
    const rows = rosterList().getAllByRole("link");
    expect(rows.map((r) => r.getAttribute("href"))).toEqual(["/students/1", "/students/3"]);
    expect(rows[0]).toHaveTextContent("Amina Benali");
    expect(rows[0]).toHaveTextContent("Up to date");
    expect(rows[1]).toHaveTextContent("600 DH");
    expect(rows[1]).toHaveTextContent("2 months unpaid · 9 days late");
    const former = within(screen.getByRole("list", { name: "Former" })).getAllByRole("link");
    expect(former.map((r) => r.getAttribute("href"))).toEqual(["/students/2"]);
    expect(former[0]).toHaveTextContent("Karim Bennis");
  });

  it("says so when the class has no students yet", async () => {
    vi.mocked(endpoints.listStudents).mockResolvedValue([] as never);
    await renderClass();
    expect(screen.getByText("No students in this group yet.")).toBeInTheDocument();
  });

  it("shows a failed load", async () => {
    vi.mocked(endpoints.getClass).mockRejectedValue(new ApiError(404, "Class not found.", "class_not_found"));
    renderWithProviders(
      <Routes>
        <Route path="/settings/classes/:id" element={<ClassDetail />} />
      </Routes>,
      { route: "/settings/classes/5" },
    );
    expect(await screen.findByText("Class not found.")).toBeInTheDocument();
  });

  it("adds a student with the class already chosen", async () => {
    await renderClass();
    expect(screen.getByRole("link", { name: "Add student" })).toHaveAttribute("href", "/students/new?class_id=5");
  });

  it("downloads the roster as a PDF named after the class, as of the class's date", async () => {
    await renderClass();
    await userEvent.click(screen.getByRole("button", { name: "Download roster (PDF)" }));
    expect(endpoints.downloadClassRoster).toHaveBeenCalledWith(5, "2bac-groupe-a-roster.pdf", "2026-11-21");
  });

  it("says why when the roster can't be downloaded, instead of doing nothing", async () => {
    vi.mocked(endpoints.downloadClassRoster).mockRejectedValue(new ApiError(503, "No connection.", "offline"));
    await renderClass();
    await userEvent.click(screen.getByRole("button", { name: "Download roster (PDF)" }));
    expect(await screen.findByText(/Not available offline yet/)).toBeInTheDocument();
  });

  it("renames the class, trimmed, then refreshes", async () => {
    await renderClass();
    await userEvent.click(screen.getByRole("button", { name: "Rename" }));
    const name = dialog().getByLabelText("Group name");
    expect(name).toHaveValue("Groupe A");
    await userEvent.clear(name);
    await userEvent.type(name, " Groupe B ");
    await userEvent.click(dialog().getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(endpoints.updateClass).toHaveBeenCalledWith(5, { name: "Groupe B" });
    await waitFor(() => expect(endpoints.getClass).toHaveBeenCalledTimes(2));
  });

  it("won't rename to a blank name, and shows the backend's reason for a refusal", async () => {
    vi.mocked(endpoints.updateClass).mockRejectedValue(
      new ApiError(409, "A class 2BAC — Groupe C already exists.", "class_exists"),
    );
    await renderClass();
    await userEvent.click(screen.getByRole("button", { name: "Rename" }));
    const name = dialog().getByLabelText("Group name");
    await userEvent.clear(name);
    await userEvent.type(name, "   ");
    await userEvent.click(dialog().getByRole("button", { name: "Rename" }));
    expect(await dialog().findByText("The group's name is required")).toBeInTheDocument();
    expect(endpoints.updateClass).not.toHaveBeenCalled();

    await userEvent.clear(name);
    await userEvent.type(name, "Groupe C");
    await userEvent.click(dialog().getByRole("button", { name: "Rename" }));
    expect(await dialog().findByText("A class 2BAC — Groupe C already exists.")).toBeInTheDocument();

    await userEvent.click(dialog().getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(endpoints.getClass).toHaveBeenCalledTimes(1);
  });

  it("offers to delete only an empty group, and says what to do otherwise", async () => {
    await renderClass(); // three students assigned, a former one among them
    expect(screen.queryByRole("button", { name: "Delete the group" })).toBeNull();
    expect(screen.getByText("To delete this group, first move all its students, former ones included, to another group.")).toBeInTheDocument();
  });

  describe("an empty group", () => {
    beforeEach(() => {
      vi.mocked(endpoints.getClass).mockResolvedValue({ ...schoolClass, student_count: 0 } as never);
      vi.mocked(endpoints.listStudents).mockResolvedValue([] as never);
    });

    it("deletes it once confirmed in the page, never in a browser pop-up, and goes back to the groups", async () => {
      const confirm = vi.spyOn(window, "confirm");
      await renderClass();
      await userEvent.click(screen.getByRole("button", { name: "Delete the group" }));
      expect(screen.getByText("Delete this group?")).toBeInTheDocument();
      expect(endpoints.deleteClass).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
      expect(await screen.findByText("All the classes")).toBeInTheDocument();
      expect(endpoints.deleteClass).toHaveBeenCalledWith(5);
      expect(confirm).not.toHaveBeenCalled();
    });

    it("goes back without deleting", async () => {
      await renderClass();
      await userEvent.click(screen.getByRole("button", { name: "Delete the group" }));
      await userEvent.click(screen.getByRole("button", { name: "No, go back" }));
      expect(endpoints.deleteClass).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Delete the group" })).toBeInTheDocument();
    });

    it("still says the server's reason if it refuses (a student added meanwhile)", async () => {
      vi.mocked(endpoints.deleteClass).mockRejectedValue(
        new ApiError(409, "This class still has 1 student. Move them first.", "class_not_empty"),
      );
      await renderClass();
      await userEvent.click(screen.getByRole("button", { name: "Delete the group" }));
      await userEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
      expect(await screen.findByText("This class still has 1 student. Move them first.")).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "2BAC — Groupe A" })).toBeInTheDocument();
    });

    it("offline, can't be deleted", async () => {
      reportOffline();
      await renderClass();
      expect(screen.getByRole("button", { name: "Delete the group" })).toBeDisabled();
    });
  });

  it("offline, shows the class but switches off every change", async () => {
    reportOffline();
    await renderClass();
    expect(screen.getByRole("button", { name: "Rename" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move students" })).toBeDisabled();
    // Greyed out, not hidden: no link to follow, but the page doesn't change shape.
    expect(screen.queryByRole("link", { name: "Add student" })).toBeNull();
    expect(screen.getByText("Add student")).toHaveAttribute("aria-disabled", "true");
    expect(rosterList().getAllByRole("link")).toHaveLength(2);
  });
});

describe("ClassDetail, moving students to another group", () => {
  const groups = [
    { id: 9, level: "1BAC", name: "Groupe A", created_at: "2026-09-01T00:00:00", student_count: 0, cumulative_drift: 0 },
    { id: 5, level: "2BAC", name: "Groupe A", created_at: "2026-09-01T00:00:00", student_count: 3, cumulative_drift: 12 },
    { id: 6, level: "2BAC", name: "Groupe B", created_at: "2026-09-01T00:00:00", student_count: 0, cumulative_drift: 0 },
  ];

  async function openMove() {
    vi.spyOn(endpoints, "listClasses").mockResolvedValue(groups as never);
    await renderClass();
    await userEvent.click(screen.getByRole("button", { name: "Move students" }));
    return within(await screen.findByRole("dialog"));
  }

  it("moves the ticked students in one go, to the same level's other group by default", async () => {
    const move = vi.spyOn(endpoints, "moveStudentsToClass").mockResolvedValue(undefined);
    const sheet = await openMove();
    expect(await sheet.findByLabelText("Move to")).toHaveValue("6"); // 2BAC — Groupe B first
    expect(sheet.getByRole("button", { name: "Tick the students to move" })).toBeDisabled();
    await userEvent.click(sheet.getByRole("checkbox", { name: "Amina Benali" }));
    await userEvent.click(sheet.getByRole("checkbox", { name: /Karim Bennis/ })); // a former student too
    await userEvent.click(sheet.getByRole("button", { name: "Move 2 students" }));
    expect(move).toHaveBeenCalledWith(6, [1, 2]);
    expect(await screen.findByRole("status")).toHaveTextContent("2 students moved to 2BAC — Groupe B.");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(endpoints.getClass).toHaveBeenCalledTimes(2)); // the page reloads
  });

  it("ticks and unticks everyone at once, and moves to any other group chosen", async () => {
    const move = vi.spyOn(endpoints, "moveStudentsToClass").mockResolvedValue(undefined);
    const sheet = await openMove();
    await userEvent.selectOptions(await sheet.findByLabelText("Move to"), "9");
    await userEvent.click(sheet.getByRole("button", { name: "Tick all" }));
    expect(sheet.getAllByRole("checkbox").every((box) => (box as HTMLInputElement).checked)).toBe(true);
    await userEvent.click(sheet.getByRole("button", { name: "Untick all" }));
    expect(sheet.getAllByRole("checkbox").some((box) => (box as HTMLInputElement).checked)).toBe(false);
    await userEvent.click(sheet.getByRole("button", { name: "Tick all" }));
    await userEvent.click(sheet.getByRole("button", { name: "Move 3 students" }));
    // Former students too, listed last: a group can only be deleted once empty.
    expect(move).toHaveBeenCalledWith(9, expect.arrayContaining([1, 2, 3]));
    expect(vi.mocked(move).mock.calls[0]![1]).toHaveLength(3);
  });

  it("never picks a group at another level by itself", async () => {
    // 2BAC has no other group yet: 1BAC must be chosen on purpose, not by coming first.
    const move = vi.spyOn(endpoints, "moveStudentsToClass").mockResolvedValue(undefined);
    vi.spyOn(endpoints, "listClasses").mockResolvedValue([groups[0], groups[1]] as never);
    await renderClass();
    await userEvent.click(screen.getByRole("button", { name: "Move students" }));
    const sheet = within(await screen.findByRole("dialog"));
    expect(await sheet.findByLabelText("Move to")).toHaveValue("");
    await userEvent.click(sheet.getByRole("checkbox", { name: "Amina Benali" }));
    expect(sheet.getByRole("button", { name: "Move 1 student" })).toBeDisabled();
    await userEvent.selectOptions(sheet.getByLabelText("Move to"), "9");
    await userEvent.click(sheet.getByRole("button", { name: "Move 1 student" }));
    expect(move).toHaveBeenCalledWith(9, [1]);
  });

  it("says so when there is no other group to move to yet", async () => {
    vi.spyOn(endpoints, "listClasses").mockResolvedValue([groups[1]] as never);
    await renderClass();
    await userEvent.click(screen.getByRole("button", { name: "Move students" }));
    expect(await screen.findByText(/no other group yet/i)).toBeInTheDocument();
  });

  it("keeps the sheet open with the server's reason when the move is refused", async () => {
    vi.spyOn(endpoints, "moveStudentsToClass").mockRejectedValue(new ApiError(404, "No student with id 1", "student_not_found"));
    const sheet = await openMove();
    await userEvent.click(await sheet.findByRole("checkbox", { name: "Amina Benali" }));
    await userEvent.click(sheet.getByRole("button", { name: "Move 1 student" }));
    expect(await sheet.findByText("No student with id 1")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
