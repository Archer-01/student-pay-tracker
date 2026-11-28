import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "../test/render";
import * as endpoints from "../api/endpoints";
import { ApiError } from "../api/client";
import { reportOffline, resetConnectivity } from "../lib/connectivity";
import { ClassesList } from "./ClassesList";

function schoolClass(over: Partial<Record<string, unknown>>) {
  return {
    id: 1, level: "TC", name: "Groupe A", created_at: "2026-09-01T00:00:00", student_count: 0,
    cumulative_drift: 0, ...over,
  };
}

// The server returns classes in school order; "1BAC" would sort before "2AC" alphabetically.
const classes = [
  schoolClass({ id: 2, level: "2AC", name: "Groupe B", student_count: 1, cumulative_drift: 0 }),
  schoolClass({ id: 7, level: "1BAC", name: "Sciences", student_count: 14, cumulative_drift: 23 }),
];

beforeEach(() => {
  vi.spyOn(endpoints, "listClasses").mockResolvedValue(classes as never);
  vi.spyOn(endpoints, "createClass").mockResolvedValue({} as never);
});

afterEach(() => {
  resetConnectivity();
  vi.restoreAllMocks();
});

const dialog = () => within(screen.getByRole("dialog"));

async function openCreate() {
  renderWithProviders(<ClassesList />);
  await screen.findByText("Sciences");
  await userEvent.click(screen.getByRole("button", { name: "New group" }));
}

describe("ClassesList", () => {
  it("lists each level in school order with its groups under it, each with its size and lateness", async () => {
    renderWithProviders(<ClassesList />);
    await screen.findByText("Sciences");
    // The level is said once, as a heading, never typed again in the group's name.
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["2AC", "1BAC"]);
    const ac = within(screen.getByRole("list", { name: "2AC" })).getAllByRole("link");
    expect(ac).toHaveLength(1);
    expect(ac[0]).toHaveTextContent("Groupe B");
    expect(ac[0]).toHaveTextContent("1 student");
    expect(ac[0]).not.toHaveTextContent("late");
    expect(ac[0]).toHaveAttribute("href", "/settings/classes/2");
    const bac = within(screen.getByRole("list", { name: "1BAC" })).getAllByRole("link");
    expect(bac[0]).toHaveTextContent("14 students · 23 days late");
    expect(bac[0]).toHaveAttribute("href", "/settings/classes/7");
    expect(screen.getByRole("link", { name: /settings/i })).toHaveAttribute("href", "/settings");
  });

  it("says so when there are no classes yet", async () => {
    vi.mocked(endpoints.listClasses).mockResolvedValue([] as never);
    renderWithProviders(<ClassesList />);
    expect(await screen.findByText("No groups yet. Pick a level, then name the group (e.g. Groupe A).")).toBeInTheDocument();
  });

  it("shows a failed load and fetches again on Retry", async () => {
    vi.mocked(endpoints.listClasses).mockRejectedValueOnce(new ApiError(500, "Server unavailable"));
    renderWithProviders(<ClassesList />);
    expect(await screen.findByText("Server unavailable")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Sciences")).toBeInTheDocument();
    expect(endpoints.listClasses).toHaveBeenCalledTimes(2);
  });

  it("adds a group to a level from that level, with the level already chosen", async () => {
    renderWithProviders(<ClassesList />);
    await screen.findByText("Sciences");
    await userEvent.click(screen.getByRole("button", { name: "Add a group to 1BAC" }));
    expect(dialog().getByLabelText("Level")).toHaveValue("1BAC");
    await userEvent.type(dialog().getByLabelText("Group name"), "Groupe B");
    await userEvent.click(dialog().getByRole("button", { name: "Create group" }));
    expect(endpoints.createClass).toHaveBeenCalledWith({ level: "1BAC", name: "Groupe B" });
  });

  it("creates a class at the chosen level, trimmed, then refreshes the list", async () => {
    await openCreate();
    expect(dialog().getByLabelText("Level")).toHaveValue("1AC");
    await userEvent.selectOptions(dialog().getByLabelText("Level"), "TC");
    await userEvent.type(dialog().getByLabelText("Group name"), "  Groupe A  ");
    await userEvent.click(dialog().getByRole("button", { name: "Create group" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(endpoints.createClass).toHaveBeenCalledWith({ level: "TC", name: "Groupe A" });
    await waitFor(() => expect(endpoints.listClasses).toHaveBeenCalledTimes(2));
  });

  it("asks for a name rather than sending a blank one", async () => {
    await openCreate();
    await userEvent.type(dialog().getByLabelText("Group name"), "   ");
    await userEvent.click(dialog().getByRole("button", { name: "Create group" }));
    expect(await dialog().findByText("The group's name is required")).toBeInTheDocument();
    expect(endpoints.createClass).not.toHaveBeenCalled();
  });

  it("shows the backend's reason when the class already exists, and keeps the form open", async () => {
    vi.mocked(endpoints.createClass).mockRejectedValue(
      new ApiError(409, "A class TC — Groupe A already exists.", "class_exists"),
    );
    await openCreate();
    await userEvent.type(dialog().getByLabelText("Group name"), "Groupe A");
    await userEvent.click(dialog().getByRole("button", { name: "Create group" }));
    expect(await dialog().findByText("A class TC — Groupe A already exists.")).toBeInTheDocument();
    expect(endpoints.listClasses).toHaveBeenCalledTimes(1);
  });

  it("puts a validation error on the field it is about", async () => {
    vi.mocked(endpoints.createClass).mockRejectedValue(
      new ApiError(422, [{ loc: ["body", "name"], msg: "String should have at most 50 characters", type: "string_too_long" }]),
    );
    await openCreate();
    await userEvent.type(dialog().getByLabelText("Group name"), "Groupe A");
    await userEvent.click(dialog().getByRole("button", { name: "Create group" }));
    expect(await dialog().findByText("String should have at most 50 characters")).toBeInTheDocument();
  });

  it("falls back to a generic message for an unexpected failure", async () => {
    vi.mocked(endpoints.createClass).mockRejectedValue(new TypeError("boom"));
    await openCreate();
    await userEvent.type(dialog().getByLabelText("Group name"), "Groupe A");
    await userEvent.click(dialog().getByRole("button", { name: "Create group" }));
    expect(await dialog().findByText("Something went wrong. Please try again.")).toBeInTheDocument();
  });

  it("closes the form without creating anything", async () => {
    await openCreate();
    await userEvent.click(dialog().getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(endpoints.createClass).not.toHaveBeenCalled();
  });

  it("can't create a class offline, but still lists them", async () => {
    reportOffline();
    renderWithProviders(<ClassesList />);
    await screen.findByText("Sciences");
    expect(screen.getByRole("button", { name: "New group" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /add a group/i })).toBeNull();
  });
});
