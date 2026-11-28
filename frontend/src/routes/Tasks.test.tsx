import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "../test/render";
import * as endpoints from "../api/endpoints";
import { reportOffline } from "../lib/connectivity";
import { ApiError } from "../api/client";
import { Tasks } from "./Tasks";

const today = (() => {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
})();

function task(over: Partial<Record<string, unknown>>) {
  return { id: 1, text: "Vérifier", done_on: null, created_at: "2026-11-28T10:00:00", students: [], ...over };
}

const tasks = [
  task({ id: 3, text: "Appeler le propriétaire" }),
  task({
    id: 2,
    text: "Vérifier avec le propriétaire",
    students: [
      { id: 13, full_name: "Amina Benali" },
      { id: 14, full_name: "Karim Bennis" },
    ],
  }),
  task({ id: 1, text: "Demander le bon numéro", done_on: "2026-11-27" }),
];

beforeEach(() => {
  vi.spyOn(endpoints, "listTasks").mockResolvedValue(tasks as never);
  vi.spyOn(endpoints, "setTaskDone").mockResolvedValue({} as never);
  vi.spyOn(endpoints, "createTask").mockResolvedValue({} as never);
  vi.spyOn(endpoints, "updateTask").mockResolvedValue({} as never);
  vi.spyOn(endpoints, "deleteTask").mockResolvedValue(undefined);
  vi.spyOn(endpoints, "listStudents").mockResolvedValue([
    { id: 13, full_name: "Amina Benali" },
    { id: 14, full_name: "Karim Bennis" },
    { id: 15, full_name: "Mehdi Sélami" },
  ] as never);
});

const openList = () => within(screen.getByRole("list", { name: "To do" }));
const dialog = () => within(screen.getByRole("dialog"));

describe("Tasks", () => {
  it("lists what there is to do, with who it is about, and folds the done ones away", async () => {
    renderWithProviders(<Tasks />);
    await screen.findByText("Appeler le propriétaire");
    const rows = openList().getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[1]).toHaveTextContent("Amina Benali, Karim Bennis");
    expect(screen.queryByText("Demander le bon numéro")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Show completed task (1)" }));
    const doneList = within(screen.getByRole("list", { name: "Completed tasks" }));
    expect(doneList.getByText("Demander le bon numéro")).toBeInTheDocument();
    expect(doneList.getByText(/done on nov 27, 2026/i)).toBeInTheDocument();
  });

  it("says so when there is nothing to do", async () => {
    vi.mocked(endpoints.listTasks).mockResolvedValue([]);
    renderWithProviders(<Tasks />);
    expect(await screen.findByText("Nothing to do for now.")).toBeInTheDocument();
  });

  it("ticks a task on the phone's day, and unticks a done one", async () => {
    renderWithProviders(<Tasks />);
    await userEvent.click(await screen.findByRole("checkbox", { name: "Mark as done: Appeler le propriétaire" }));
    expect(endpoints.setTaskDone).toHaveBeenCalledWith(3, { done: true, on: today });
    await waitFor(() => expect(endpoints.listTasks).toHaveBeenCalledTimes(2));
    await userEvent.click(screen.getByRole("button", { name: /show completed task/i }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Mark as to do: Demander le bon numéro" }));
    expect(endpoints.setTaskDone).toHaveBeenCalledWith(1, { done: false, on: today });
  });

  it("adds a task about the students picked by name", async () => {
    renderWithProviders(<Tasks />);
    await screen.findByText("Appeler le propriétaire");
    await userEvent.click(screen.getByRole("button", { name: "New task" }));
    await userEvent.type(dialog().getByLabelText("What needs doing"), "  Vérifier les paiements  ");
    await userEvent.type(dialog().getByRole("textbox", { name: "Search for a student" }), "sela");
    await userEvent.click(await dialog().findByRole("button", { name: /Mehdi Sélami/ }));
    await userEvent.type(dialog().getByRole("textbox", { name: "Search for a student" }), "amina");
    await userEvent.click(await dialog().findByRole("button", { name: /Amina Benali/ }));
    // Picked by mistake: taken off again.
    await userEvent.click(dialog().getByRole("button", { name: "Remove Amina Benali" }));
    await userEvent.click(dialog().getByRole("button", { name: "Add task" }));
    expect(endpoints.createTask).toHaveBeenCalledWith({ text: "Vérifier les paiements", student_ids: [15] });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("asks for the text rather than sending a blank task, and lets go once typed", async () => {
    renderWithProviders(<Tasks />);
    await screen.findByText("Appeler le propriétaire");
    await userEvent.click(screen.getByRole("button", { name: "New task" }));
    await userEvent.click(dialog().getByRole("button", { name: "Add task" }));
    expect(dialog().getByText("Write what needs to be done")).toBeInTheDocument();
    expect(endpoints.createTask).not.toHaveBeenCalled();
    await userEvent.type(dialog().getByLabelText("What needs doing"), "V");
    expect(dialog().queryByText("Write what needs to be done")).toBeNull();
  });

  it("picks a name typed but not tapped when it finds one student, and says when it finds none", async () => {
    renderWithProviders(<Tasks />);
    await screen.findByText("Appeler le propriétaire");
    await userEvent.click(screen.getByRole("button", { name: "New task" }));
    await userEvent.type(dialog().getByLabelText("What needs doing"), "Appeler");
    const search = dialog().getByRole("textbox", { name: "Search for a student" });
    await userEvent.type(search, "zzz");
    expect(await dialog().findByText("No student found.")).toBeInTheDocument();
    await userEvent.clear(search);
    await userEvent.type(search, "karim");
    await dialog().findByRole("button", { name: /Karim Bennis/ });
    await userEvent.click(dialog().getByRole("button", { name: "Add task" }));
    expect(endpoints.createTask).toHaveBeenCalledWith({ text: "Appeler", student_ids: [14] });
  });

  it("ticks at once, keeps the task in place to be unticked, and says a refusal on the task", async () => {
    let answer!: (value: never) => void;
    vi.mocked(endpoints.setTaskDone).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    renderWithProviders(<Tasks />);
    const box = await screen.findByRole("checkbox", { name: "Mark as done: Appeler le propriétaire" });
    await userEvent.click(box);
    // Before the server answers.
    expect(screen.getByRole("checkbox", { name: "Mark as to do: Appeler le propriétaire" })).toBeChecked();
    answer({} as never);
    // Answered and reloaded (still "to do" in this fake list): the row is still in the open list.
    await waitFor(() => expect(endpoints.listTasks).toHaveBeenCalledTimes(2));
    expect(openList().getByText("Appeler le propriétaire")).toBeInTheDocument();

    vi.mocked(endpoints.setTaskDone).mockRejectedValueOnce(
      new ApiError(404, "This task was deleted in the meantime.", "task_not_found"),
    );
    await userEvent.click(screen.getByRole("checkbox", { name: /Avec le propriétaire|Vérifier avec le propriétaire/ }));
    expect(await openList().findByText("This task was deleted in the meantime.")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Mark as done: Vérifier avec le propriétaire" })).not.toBeChecked();
  });

  it("edits a task, and deletes one only once confirmed", async () => {
    renderWithProviders(<Tasks />);
    await userEvent.click(await screen.findByRole("button", { name: /Vérifier avec le propriétaire/ }));
    const text = dialog().getByLabelText("What needs doing");
    await userEvent.clear(text);
    await userEvent.type(text, "Vérifier avec le propriétaire lundi");
    await userEvent.click(dialog().getByRole("button", { name: "Save" }));
    expect(endpoints.updateTask).toHaveBeenCalledWith(2, {
      text: "Vérifier avec le propriétaire lundi",
      student_ids: [13, 14],
    });

    await userEvent.click(await screen.findByRole("button", { name: /Appeler le propriétaire/ }));
    await userEvent.click(dialog().getByRole("button", { name: "Delete task" }));
    expect(endpoints.deleteTask).not.toHaveBeenCalled();
    await userEvent.click(dialog().getByRole("button", { name: "Yes, delete" }));
    expect(endpoints.deleteTask).toHaveBeenCalledWith(3);
  });

  it("offline, reads the list but changes nothing (until tasks can be kept on the phone)", async () => {
    renderWithProviders(<Tasks />);
    await screen.findByText("Appeler le propriétaire");
    act(() => reportOffline());
    expect(screen.getByRole("button", { name: "New task" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Mark as done: Appeler le propriétaire" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Appeler le propriétaire/ })).toBeNull();
  });
});
