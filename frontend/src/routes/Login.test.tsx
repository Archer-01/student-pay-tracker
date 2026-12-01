import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test/render";
import { Login } from "./Login";
import { AuthContext, type AuthContextValue } from "../lib/authContext";
import { ThemeProvider } from "../lib/theme";

function renderLogin(signIn: AuthContextValue["signIn"], sessionExpired = false) {
  const value: AuthContextValue = { user: null, sessionExpired, signIn, signOut: vi.fn() };
  return renderWithProviders(
    // The login screen carries the theme and language controls, same as every other screen —
    // picking French before signing in is the point, for a teacher who reads the app in French.
    <ThemeProvider>
      <AuthContext.Provider value={value}>
        <Login />
      </AuthContext.Provider>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
  // ThemeProvider reads matchMedia to pick the initial theme, and jsdom has none.
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Login", () => {
  it("submits the trimmed username and the password as typed", async () => {
    // Trimmed because a trailing space from a phone keyboard shouldn't fail a login; the
    // password is never trimmed — leading/trailing spaces there are legitimate characters.
    const signIn = vi.fn().mockResolvedValue(undefined);
    renderLogin(signIn);

    await userEvent.type(screen.getByLabelText("Username"), "  aymen  ");
    await userEvent.type(screen.getByLabelText("Password"), " pw ");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(signIn).toHaveBeenCalledWith("aymen", " pw ");
  });

  it("asks for a username before calling the API", async () => {
    const signIn = vi.fn();
    renderLogin(signIn);

    await userEvent.type(screen.getByLabelText("Password"), "pw");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByText("Enter your username")).toBeInTheDocument();
    expect(signIn).not.toHaveBeenCalled();
  });

  it("asks for a password before calling the API", async () => {
    const signIn = vi.fn();
    renderLogin(signIn);

    await userEvent.type(screen.getByLabelText("Username"), "aymen");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByText("Enter your password")).toBeInTheDocument();
    expect(signIn).not.toHaveBeenCalled();
  });

  it("rejects a whitespace-only username, which `required` would have accepted", async () => {
    const signIn = vi.fn();
    renderLogin(signIn);

    await userEvent.type(screen.getByLabelText("Username"), "   ");
    await userEvent.type(screen.getByLabelText("Password"), "pw");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByText("Enter your username")).toBeInTheDocument();
    expect(signIn).not.toHaveBeenCalled();
  });

  it("shows the backend's message when the credentials are wrong", async () => {
    const { ApiError } = await import("../api/client");
    const signIn = vi
      .fn()
      .mockRejectedValue(new ApiError(401, "Incorrect username or password", "invalid_credentials"));
    renderLogin(signIn);

    await userEvent.type(screen.getByLabelText("Username"), "aymen");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect username or password");
  });

  it("clears the password but keeps the username after a failed attempt", async () => {
    // Retyping a username you got right is pure friction.
    const { ApiError } = await import("../api/client");
    const signIn = vi.fn().mockRejectedValue(new ApiError(401, "Incorrect username or password"));
    renderLogin(signIn);

    await userEvent.type(screen.getByLabelText("Username"), "aymen");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(screen.getByLabelText("Password")).toHaveValue(""));
    expect(screen.getByLabelText("Username")).toHaveValue("aymen");
  });

  it("uses a password input so the characters aren't shown on a shared screen", () => {
    renderLogin(vi.fn());
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
  });
});

describe("Login — show the password (issue #10)", () => {
  it("shows what was typed, then hides it again, from the eye button", async () => {
    // A typo on a phone keyboard is invisible behind dots: the eye lets the teacher check.
    renderLogin(vi.fn());
    const field = screen.getByLabelText("Password");
    await userEvent.type(field, "s3cret");

    await userEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(field).toHaveAttribute("type", "text");
    expect(field).toHaveValue("s3cret");

    await userEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(field).toHaveAttribute("type", "password");
  });

  it("hides the password again when the form is sent", async () => {
    // Password managers look for a password field to offer saving it, and a rejected password
    // shouldn't stay readable on screen.
    const signIn = vi.fn().mockResolvedValue(undefined);
    renderLogin(signIn);
    await userEvent.type(screen.getByLabelText("Username"), "aymen");
    await userEvent.type(screen.getByLabelText("Password"), "pw");
    await userEvent.click(screen.getByRole("button", { name: "Show password" }));

    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(signIn).toHaveBeenCalledWith("aymen", "pw");
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
    expect(screen.getByRole("button", { name: "Show password" })).toBeInTheDocument();
  });

  it("keeps the shown password free of the phone's capitals and corrections", () => {
    renderLogin(vi.fn());
    const field = screen.getByLabelText("Password");
    expect(field).toHaveAttribute("autocapitalize", "none");
    expect(field).toHaveAttribute("autocorrect", "off");
    expect(field).toHaveAttribute("spellcheck", "false");
  });

  it("is a plain button, so tapping it never sends the form", async () => {
    const signIn = vi.fn();
    renderLogin(signIn);
    await userEvent.type(screen.getByLabelText("Username"), "aymen");
    await userEvent.type(screen.getByLabelText("Password"), "pw");

    await userEvent.click(screen.getByRole("button", { name: "Show password" }));

    expect(signIn).not.toHaveBeenCalled();
  });
});

describe("Login — interrupted session", () => {
  it("explains why you are here when a session was cut short", async () => {
    // Being bounced to a login form with no explanation is the confusing case; arriving at one
    // normally is not.
    renderLogin(vi.fn(), true);
    expect(screen.getByRole("status")).toHaveTextContent("Your session expired");
  });

  it("says nothing when you simply arrived signed out", () => {
    renderLogin(vi.fn(), false);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("drops the expiry notice once a real error replaces it", async () => {
    // Showing "your session expired" above "incorrect password" is two explanations for one
    // event, and the second is the one that matters.
    const { ApiError } = await import("../api/client");
    const signIn = vi.fn().mockRejectedValue(new ApiError(401, "Incorrect username or password"));
    renderLogin(signIn, true);

    await userEvent.type(screen.getByLabelText("Username"), "aymen");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("marks the username field for password managers", () => {
    renderLogin(vi.fn());
    expect(screen.getByLabelText("Username")).toHaveAttribute("autocomplete", "username");
  });
});
