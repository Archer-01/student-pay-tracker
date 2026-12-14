import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useDismissKeyboardOnTap } from "./useDismissKeyboard";

function Page() {
  useDismissKeyboardOnTap();
  return (
    <div>
      <input aria-label="Name" />
      <input aria-label="Other" />
      <button>Save</button>
      <p>Empty space</p>
    </div>
  );
}

/** jsdom has no PointerEvent with coordinates for touch: fire plain events with the fields set. */
function tap(el: Element, { moveBy = 0, pointerType = "touch" } = {}) {
  fireEvent.pointerDown(el, { pointerType, clientX: 10, clientY: 10 });
  fireEvent.pointerUp(el, { pointerType, clientX: 10 + moveBy, clientY: 10 });
}

describe("tap on empty space", () => {
  it("closes the keyboard", () => {
    render(<Page />);
    screen.getByLabelText("Name").focus();
    tap(screen.getByText("Empty space"));
    expect(screen.getByLabelText("Name")).not.toHaveFocus();
  });

  it("leaves a button's tap alone", () => {
    render(<Page />);
    screen.getByLabelText("Name").focus();
    tap(screen.getByText("Save"));
    expect(screen.getByLabelText("Name")).toHaveFocus();
  });

  it("keeps the keyboard when the tap is on another field", () => {
    render(<Page />);
    screen.getByLabelText("Name").focus();
    tap(screen.getByLabelText("Other"));
    expect(screen.getByLabelText("Name")).toHaveFocus();
  });

  it("keeps the keyboard while scrolling (the finger moved)", () => {
    render(<Page />);
    screen.getByLabelText("Name").focus();
    tap(screen.getByText("Empty space"), { moveBy: 40 });
    expect(screen.getByLabelText("Name")).toHaveFocus();
  });

  it("ignores a mouse", () => {
    render(<Page />);
    screen.getByLabelText("Name").focus();
    tap(screen.getByText("Empty space"), { pointerType: "mouse" });
    expect(screen.getByLabelText("Name")).toHaveFocus();
  });
});
