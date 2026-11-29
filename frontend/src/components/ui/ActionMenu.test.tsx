import { afterEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "../../test/render";
import { ActionMenu } from "./ActionMenu";

function wide(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

function Host({ onPick = () => {} }: { onPick?: (what: string) => void }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={anchor} onClick={() => setOpen(!open)}>More</button>
      <button>Elsewhere</button>
      {open && (
        <ActionMenu title="Amina Benali" anchor={anchor} onClose={() => setOpen(false)}>
          <button onClick={() => onPick("edit")}>Edit details</button>
          <button onClick={() => onPick("leave")}>Mark as left</button>
        </ActionMenu>
      )}
    </>
  );
}

afterEach(() => vi.unstubAllGlobals());

// The menu takes focus only once placed under its button, as a browser won't focus it while hidden.
it("stays unfocused until it knows where its button is", async () => {
  wide(true);
  renderWithProviders(<Host />);
  await userEvent.click(screen.getByRole("button", { name: "More" }));
  expect(screen.getByRole("dialog", { name: "Amina Benali" })).toHaveStyle({ top: "8px" });
});

describe("ActionMenu (decision 0021, D2)", () => {
  it("is a bottom sheet with a title on a phone", async () => {
    wide(false);
    renderWithProviders(<Host />);
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("dialog", { name: "Amina Benali" })).toHaveAttribute("aria-modal", "true");
    expect(screen.getByRole("heading", { name: "Amina Benali" })).toBeInTheDocument();
  });

  it("on a computer, opens as a menu under its button, focused on the first action, arrows moving", async () => {
    wide(true);
    const picked: string[] = [];
    renderWithProviders(<Host onPick={(w) => picked.push(w)} />);
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    const menu = screen.getByRole("dialog", { name: "Amina Benali" });
    expect(menu).not.toHaveAttribute("aria-modal");
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.getByRole("button", { name: "Edit details" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: "Mark as left" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(picked).toEqual(["leave"]);
  });

  it("closes on Escape, giving focus back to its button, and on a click outside", async () => {
    wide(true);
    renderWithProviders(<Host />);
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "More" })).toHaveFocus();

    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes again from its own button, rather than closing and reopening", async () => {
    wide(true);
    renderWithProviders(<Host />);
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
