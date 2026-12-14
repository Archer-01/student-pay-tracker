import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "../test/render";
import * as endpoints from "../api/endpoints";
import { reportOffline } from "../lib/connectivity";
import { ApiError } from "../api/client";
import { editKeptTask, markAttempted, markRefused, OUTBOX_KEY, queueTask, queueTick, removeEntry } from "../lib/outbox";
import { SignedIn } from "../test/auth";
import { Tasks } from "./Tasks";

const stored = () => JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? "[]");
const renderSignedIn = () =>
  renderWithProviders(
    <SignedIn>
      <Tasks />
    </SignedIn>,
  );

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
    expect(endpoints.createTask).toHaveBeenCalledWith({
      text: "Vérifier les paiements",
      student_ids: [15],
      idempotency_key: expect.any(String),
    });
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
    expect(endpoints.createTask).toHaveBeenCalledWith(expect.objectContaining({ text: "Appeler", student_ids: [14] }));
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

  it("opens on the text with the keyboard on a phone: the sheet is for typing (decision 0024)", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" }));
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    renderWithProviders(<Tasks />);
    await userEvent.click(await screen.findByRole("button", { name: "New task" }));
    await waitFor(() => expect(dialog().getByLabelText("What needs doing")).toHaveFocus());
  });

  it("closes the sheet with « Annuler », saving nothing", async () => {
    renderWithProviders(<Tasks />);
    await userEvent.click(await screen.findByRole("button", { name: "New task" }));
    await userEvent.type(dialog().getByLabelText("What needs doing"), "Rappeler Karim");
    await userEvent.click(dialog().getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(endpoints.createTask).not.toHaveBeenCalled();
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

  it("offline, edits no task the server has, but adds and ticks on the phone (decision 0018)", async () => {
    renderSignedIn();
    await screen.findByText("Appeler le propriétaire");
    act(() => reportOffline());
    // Editing the server's tasks needs a connection: their text no longer opens them.
    expect(screen.queryByRole("button", { name: /Appeler le propriétaire/ })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "New task" }));
    expect(dialog().getByText(/this task will be kept on the phone/)).toBeInTheDocument();
    await userEvent.type(dialog().getByLabelText("What needs doing"), "Rappeler Karim");
    await userEvent.click(dialog().getByRole("button", { name: "Add task" }));
    expect(endpoints.createTask).not.toHaveBeenCalled();
    // On top, said to be waiting, and still the phone's to change (decision 0020).
    const first = within(openList().getAllByRole("listitem")[0]!);
    expect(first.getByText("Rappeler Karim")).toBeInTheDocument();
    expect(first.getByText("Waiting to be sent")).toBeInTheDocument();
    expect(first.getByRole("button", { name: /Rappeler Karim/ })).toBeInTheDocument();

    // Ticking it goes into the task itself; ticking a server task keeps a tick.
    await userEvent.click(screen.getByRole("checkbox", { name: "Mark as done: Rappeler Karim" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Mark as done: Appeler le propriétaire" }));
    expect(endpoints.setTaskDone).not.toHaveBeenCalled();
    expect(stored()).toEqual([
      expect.objectContaining({ kind: "task", account: 7, text: "Rappeler Karim", doneOn: today, attempted: false }),
      expect.objectContaining({ kind: "tick", account: 7, taskId: 3, done: true, on: today }),
    ]);
  });

  describe("quick phrases in a new task", () => {
    const openNew = async () => {
      await userEvent.click(await screen.findByRole("button", { name: "New task" }));
      return dialog().getByLabelText("What needs doing") as HTMLTextAreaElement;
    };
    const phrases = () => within(screen.getByRole("list", { name: "Quick phrases" }));

    it("fills an empty box, keeps the field focused, and the text still sends", async () => {
      renderSignedIn();
      const box = await openNew();
      await userEvent.click(phrases().getByRole("button", { name: "Check the payment" }));
      expect(box).toHaveValue("Check the payment");
      // Tapping a chip must not take focus from the field (that would close the phone's keyboard).
      expect(box).toHaveFocus();
      expect(box.selectionStart).toBe(box.value.length);

      await userEvent.click(dialog().getByRole("button", { name: "Add task" }));
      expect(endpoints.createTask).toHaveBeenCalledWith(
        expect.objectContaining({ text: "Check the payment", student_ids: [] }),
      );
    });

    it("goes after what is typed, the text stays editable, the caret ends up at the end", async () => {
      renderSignedIn();
      const box = await openNew();
      await userEvent.type(box, "Ask about the room");
      await userEvent.click(phrases().getByRole("button", { name: "Chase the payment" }));
      expect(box).toHaveValue("Ask about the room. Chase the payment");
      expect(box).toHaveFocus();
      expect(box.selectionStart).toBe(box.value.length);

      await userEvent.type(box, " today");
      expect(box).toHaveValue("Ask about the room. Chase the payment today");
      await userEvent.click(dialog().getByRole("button", { name: "Add task" }));
      expect(endpoints.createTask).toHaveBeenCalledWith(
        expect.objectContaining({ text: "Ask about the room. Chase the payment today" }),
      );
    });

    it("clears the « write something » error, and can't go past the server's limit", async () => {
      renderSignedIn();
      const box = await openNew();
      await userEvent.click(dialog().getByRole("button", { name: "Add task" }));
      expect(await dialog().findByText("Write what needs to be done")).toBeInTheDocument();
      await userEvent.click(phrases().getByRole("button", { name: "Check their number" }));
      expect(dialog().queryByText("Write what needs to be done")).toBeNull();

      await userEvent.clear(box);
      await userEvent.click(box);
      // Pasted rather than typed: 500 characters, the server's limit.
      await userEvent.paste("x".repeat(495));
      expect(phrases().getByRole("button", { name: "Check their number" })).toBeDisabled();
      expect(phrases().getByRole("button", { name: "Check the payment" })).toBeDisabled();
    });

    it("works offline: nothing calls the API, the task is kept on the phone", async () => {
      renderSignedIn();
      await screen.findByText("Appeler le propriétaire");
      act(() => reportOffline());
      await userEvent.click(screen.getByRole("button", { name: "New task" }));
      await userEvent.click(phrases().getByRole("button", { name: "Chase the payment" }));
      await userEvent.click(dialog().getByRole("button", { name: "Add task" }));
      expect(endpoints.createTask).not.toHaveBeenCalled();
      expect(stored()).toEqual([expect.objectContaining({ kind: "task", text: "Chase the payment" })]);
    });

    it("is not offered when editing a task", async () => {
      renderSignedIn();
      await userEvent.click(await screen.findByRole("button", { name: /Appeler le propriétaire/ }));
      expect(screen.queryByRole("list", { name: "Quick phrases" })).toBeNull();
    });
  });

  it("offline, edits and deletes a task added on the phone until it starts being sent (decision 0020)", async () => {
    queueTask({ key: "k1", account: 7, text: "Rappeler Karim", students: [], doneOn: null });
    queueTask({ key: "k2", account: 7, text: "Demander le numéro", students: [], doneOn: null }, { attempted: true });
    renderSignedIn();
    await screen.findByText("Appeler le propriétaire");
    act(() => reportOffline());
    // Tried already: the server may have it, so it waits as it is.
    const tried = within(screen.getByText("Demander le numéro").closest("li")!);
    expect(tried.getByText("Waiting to be sent, editable once sent")).toBeInTheDocument();
    expect(tried.queryByRole("button")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /Rappeler Karim/ }));
    expect(dialog().getByText(/this task will be kept on the phone/)).toBeInTheDocument();
    const text = dialog().getByLabelText("What needs doing");
    await userEvent.clear(text);
    await userEvent.type(text, "Rappeler Karim lundi");
    await userEvent.type(dialog().getByRole("textbox", { name: "Search for a student" }), "Karim");
    await userEvent.click(dialog().getByRole("button", { name: "Karim Bennis" }));
    await userEvent.click(dialog().getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(stored()[0]).toMatchObject({
      key: "k1", text: "Rappeler Karim lundi", students: [{ id: 14, full_name: "Karim Bennis" }], attempted: false,
    });

    await userEvent.click(screen.getByRole("button", { name: /Rappeler Karim lundi/ }));
    await userEvent.click(dialog().getByRole("button", { name: "Delete task" }));
    await userEvent.click(dialog().getByRole("button", { name: "Yes, delete" }));
    // Gone at once, and nothing was asked of the server.
    expect(screen.queryByText("Rappeler Karim lundi")).toBeNull();
    expect(stored()).toEqual([expect.objectContaining({ key: "k2" })]);
    expect(endpoints.updateTask).not.toHaveBeenCalled();
    expect(endpoints.deleteTask).not.toHaveBeenCalled();
  });

  it("says so when a task kept on the phone starts being sent while it is open", async () => {
    queueTask({ key: "k1", account: 7, text: "Rappeler Karim", students: [], doneOn: null });
    renderSignedIn();
    await screen.findByText("Appeler le propriétaire");
    act(() => reportOffline());
    await userEvent.click(screen.getByRole("button", { name: /Rappeler Karim/ }));
    await userEvent.type(dialog().getByLabelText("What needs doing"), " lundi");
    act(() => markAttempted("k1")); // the queue picked it up meanwhile
    await userEvent.click(dialog().getByRole("button", { name: "Save" }));
    expect(dialog().getByText("This task is being sent: you can change or delete it once it's sent.")).toBeInTheDocument();
    expect(stored()[0]).toMatchObject({ text: "Rappeler Karim" });
    await userEvent.click(dialog().getByRole("button", { name: "Delete task" }));
    await userEvent.click(dialog().getByRole("button", { name: "Yes, delete" }));
    expect(dialog().getByText("This task is being sent: you can change or delete it once it's sent.")).toBeInTheDocument();
    expect(stored()).toHaveLength(1);
  });

  it("keeps a new task untried when the phone says it has no network, even before a read failed", async () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    onTestFinished(() => onLine.mockRestore());
    renderSignedIn();
    await userEvent.click(await screen.findByRole("button", { name: "New task" }));
    await userEvent.type(dialog().getByLabelText("What needs doing"), "Rappeler Karim");
    await userEvent.click(dialog().getByRole("button", { name: "Add task" }));
    expect(endpoints.createTask).not.toHaveBeenCalled();
    expect(stored()).toEqual([expect.objectContaining({ text: "Rappeler Karim", attempted: false })]);
  });

  it("shows a task that has just been sent as it last stood, edited and tried, until the list is read again", async () => {
    queueTask({ key: "k1", account: 7, text: "Rappeler Karim", students: [], doneOn: null });
    let answer!: (value: never) => void;
    renderSignedIn();
    await screen.findByText("Rappeler Karim");
    act(() => {
      editKeptTask("k1", { text: "Rappeler Karim lundi", students: [] });
    });
    vi.mocked(endpoints.listTasks).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    act(() => markAttempted("k1")); // the queue sends it…
    act(() => removeEntry("k1")); // …and the server has it
    const row = within(screen.getByText("Rappeler Karim lundi").closest("li")!);
    expect(screen.queryByText("Rappeler Karim")).toBeNull();
    expect(row.queryByRole("button")).toBeNull(); // tried: no longer the phone's to change
    await act(async () => answer([task({ id: 9, text: "Rappeler Karim lundi" }), ...tasks] as never));
    expect(screen.getByRole("button", { name: "Rappeler Karim lundi" })).toBeInTheDocument();
  });

  it("shows what waits on the phone after the app is reopened, ticks folded in", async () => {
    queueTask({ key: "k1", account: 7, text: "Rappeler Karim", students: [], doneOn: null });
    queueTick({ account: 7, taskId: 1, text: "Demander le bon numéro", done: false, on: today });
    queueTick({ account: 8, taskId: 3, text: "Appeler le propriétaire", done: true, on: today }); // another account's
    renderSignedIn();
    await screen.findByText("Appeler le propriétaire");
    expect(openList().getByText("Rappeler Karim")).toBeInTheDocument();
    // Unticked on the phone: back in the list to do, waiting to be sent.
    expect(screen.getByRole("checkbox", { name: "Mark as done: Demander le bon numéro" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Mark as done: Appeler le propriétaire" })).not.toBeChecked();
  });

  it("keeps a task the server couldn't be reached for, with the key it was sent with", async () => {
    vi.mocked(endpoints.createTask).mockRejectedValueOnce(new ApiError(0, "Network error"));
    renderSignedIn();
    await userEvent.click(await screen.findByRole("button", { name: "New task" }));
    await userEvent.type(dialog().getByLabelText("What needs doing"), "Rappeler Karim");
    await userEvent.click(dialog().getByRole("button", { name: "Add task" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const sentKey = vi.mocked(endpoints.createTask).mock.calls[0]![0].idempotency_key;
    expect(vi.mocked(endpoints.createTask).mock.calls[0]![0].account_id).toBe(7);
    expect(stored()).toEqual([expect.objectContaining({ kind: "task", key: sentKey, attempted: true })]);
  });

  it("keeps a tick the server couldn't be reached for, and still says a real refusal on the task", async () => {
    vi.mocked(endpoints.setTaskDone).mockRejectedValueOnce(new ApiError(503, "Unavailable"));
    renderSignedIn();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Mark as done: Appeler le propriétaire" }));
    await waitFor(() => expect(stored()).toEqual([expect.objectContaining({ kind: "tick", taskId: 3, done: true })]));
    expect(screen.getByRole("checkbox", { name: "Mark as to do: Appeler le propriétaire" })).toBeChecked();
  });

  it("never lets a late failure of an older tap override a newer one", async () => {
    let fail!: (err: unknown) => void;
    vi.mocked(endpoints.setTaskDone).mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    renderSignedIn();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Mark as done: Appeler le propriétaire" }));
    // The signal drops; the teacher unticks: kept on the phone.
    act(() => reportOffline());
    await userEvent.click(screen.getByRole("checkbox", { name: "Mark as to do: Appeler le propriétaire" }));
    await act(async () => fail(new ApiError(0, "Network error")));
    expect(stored()).toEqual([expect.objectContaining({ kind: "tick", taskId: 3, done: false })]);
    expect(screen.getByRole("checkbox", { name: "Mark as done: Appeler le propriétaire" })).not.toBeChecked();
  });

  it("keeps a task that has just been sent on screen until the list is read again", async () => {
    queueTask({ key: "k1", account: 7, text: "Rappeler Karim", students: [], doneOn: null });
    let answer!: (value: never) => void;
    renderSignedIn();
    await screen.findByText("Rappeler Karim");
    vi.mocked(endpoints.listTasks).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    act(() => removeEntry("k1")); // sent by the queue
    expect(screen.getByText("Rappeler Karim")).toBeInTheDocument();
    await act(async () => answer([task({ id: 9, text: "Rappeler Karim" }), ...tasks] as never));
    // Now the server's: no longer waiting, and it can be opened.
    expect(screen.getByRole("button", { name: "Rappeler Karim" })).toBeInTheDocument();
    expect(screen.queryByText(/Waiting to be sent/)).toBeNull();
  });

  it("lists what the server refused, with its reason, until checked", async () => {
    queueTask({ key: "k1", account: 7, text: "Mark as left", students: [{ id: 14, full_name: "Karim Bennis" }], doneOn: null });
    markRefused("k1", { message: "A student in this task no longer exists." });
    renderSignedIn();
    const card = within(await screen.findByRole("region", { name: "1 task not recorded: please check" }));
    expect(card.getByText("Mark as left")).toBeInTheDocument();
    expect(card.getByText("Karim Bennis")).toBeInTheDocument(); // the text alone doesn't say who
    expect(card.getByText("A student in this task no longer exists.")).toBeInTheDocument();
    // Not in the list as if it were waiting.
    expect(openList().queryByText("Mark as left")).toBeNull();
    await userEvent.click(card.getByRole("button", { name: "I've checked" }));
    expect(screen.queryByRole("region", { name: /not recorded/ })).toBeNull();
    expect(stored()).toEqual([]);
  });
});
