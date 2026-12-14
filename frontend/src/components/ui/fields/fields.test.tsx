import { describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { render, screen } from "@testing-library/react";
import { useState } from "react";
import { MoneyField } from "./MoneyField";
import { PasswordField } from "./PasswordField";
import { TextField } from "./TextField";

function Form({ onSubmit = () => {} }: { onSubmit?: () => void }) {
  const [first, setFirst] = useState("");
  const [phone, setPhone] = useState("");
  const [price, setPrice] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <TextField id="first" label="First name" value={first} onChange={setFirst} autoCapitalize="words" autoCorrect="off" />
      <TextField id="phone" label="Phone" value={phone} onChange={setPhone} inputMode="tel" autoCorrect="off" />
      <MoneyField id="price" label="Price" value={price} onChange={setPrice} />
      <button type="submit">Save</button>
    </form>
  );
}

describe("keyboard attributes", () => {
  it("reach the input", () => {
    render(<Form />);
    const first = screen.getByLabelText("First name");
    expect(first).toHaveAttribute("autocapitalize", "words");
    expect(first).toHaveAttribute("autocorrect", "off");
    expect(screen.getByLabelText("Phone")).toHaveAttribute("inputmode", "tel");
    expect(screen.getByLabelText("Price")).toHaveAttribute("inputmode", "decimal");
  });

  it("leaves them off when a field doesn't ask", () => {
    render(<TextField id="x" label="X" value="" onChange={() => {}} />);
    const input = screen.getByLabelText("X");
    expect(input).not.toHaveAttribute("inputmode");
    expect(input).not.toHaveAttribute("autocapitalize");
  });
});

describe("the Enter key", () => {
  it("says next until the last field of the form, which says done", () => {
    render(<Form />);
    expect(screen.getByLabelText("First name")).toHaveAttribute("enterkeyhint", "next");
    expect(screen.getByLabelText("Phone")).toHaveAttribute("enterkeyhint", "next");
    expect(screen.getByLabelText("Price")).toHaveAttribute("enterkeyhint", "done");
  });

  it("follows a field that appears later", () => {
    function Later() {
      const [more, setMore] = useState(false);
      return (
        <form>
          <TextField id="a" label="A" value="" onChange={() => setMore(true)} />
          {more && <TextField id="b" label="B" value="" onChange={() => {}} />}
        </form>
      );
    }
    render(<Later />);
    expect(screen.getByLabelText("A")).toHaveAttribute("enterkeyhint", "done");
    return userEvent.type(screen.getByLabelText("A"), "x").then(() => {
      expect(screen.getByLabelText("A")).toHaveAttribute("enterkeyhint", "next");
    });
  });

  it("keeps a hint the form pinned", () => {
    render(
      <form>
        <TextField id="a" label="A" value="" onChange={() => {}} enterKeyHint="search" />
        <TextField id="b" label="B" value="" onChange={() => {}} />
      </form>,
    );
    expect(screen.getByLabelText("A")).toHaveAttribute("enterkeyhint", "search");
  });

  it("moves to the next field without sending the form", async () => {
    const onSubmit = vi.fn();
    render(<Form onSubmit={onSubmit} />);
    await userEvent.type(screen.getByLabelText("First name"), "Sara{Enter}");
    expect(screen.getByLabelText("Phone")).toHaveFocus();
    await userEvent.type(screen.getByLabelText("Phone"), "0612{Enter}");
    expect(screen.getByLabelText("Price")).toHaveFocus();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("sends the form from the last field", async () => {
    const onSubmit = vi.fn();
    render(<Form onSubmit={onSubmit} />);
    await userEvent.type(screen.getByLabelText("Price"), "300{Enter}");
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("skips a disabled field and a date, and goes to the next text box", async () => {
    render(
      <form>
        <TextField id="a" label="A" value="" onChange={() => {}} />
        <input id="d" type="date" aria-label="Date" />
        <input id="off" aria-label="Off" disabled />
        <TextField id="b" label="B" value="" onChange={() => {}} />
      </form>,
    );
    await userEvent.type(screen.getByLabelText("A"), "{Enter}");
    expect(screen.getByLabelText("B")).toHaveFocus();
  });

  it("works from the password field too", async () => {
    const onSubmit = vi.fn();
    render(
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <TextField id="u" label="User" value="" onChange={() => {}} />
        <PasswordField id="p" label="Password" value="" onChange={() => {}} />
        <button type="submit">Go</button>
      </form>,
    );
    await userEvent.type(screen.getByLabelText("User"), "{Enter}");
    expect(screen.getByLabelText("Password")).toHaveFocus();
    await userEvent.type(screen.getByLabelText("Password"), "{Enter}");
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("keeps the field where it is outside a form, and calls it done", async () => {
    render(<TextField id="a" label="A" value="" onChange={() => {}} />);
    await userEvent.type(screen.getByLabelText("A"), "{Enter}");
    expect(screen.getByLabelText("A")).toHaveFocus();
    expect(screen.getByLabelText("A")).toHaveAttribute("enterkeyhint", "done");
  });
});
