import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthProvider } from "./auth";
import { useAuth } from "./authContext";
import { apiRequest } from "../api/client";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const TEACHER = { id: 1, username: "aymen", display_name: "Aymen" };

/** Surfaces the three auth states as text so tests assert on behaviour, not internals. */
function Probe() {
  const { user, sessionExpired, signIn, signOut } = useAuth();
  return (
    <div>
      <span data-testid="state">
        {user === undefined ? "checking" : user === null ? "signed-out" : user.display_name}
      </span>
      <span data-testid="expired">{sessionExpired ? "expired" : "-"}</span>
      <button onClick={() => void signIn("aymen", "pw").catch(() => {})}>in</button>
      <button onClick={() => void signOut()}>out</button>
    </div>
  );
}

function renderProbe() {
  return render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AuthProvider", () => {
  it("starts in a checking state so the login form doesn't flash on reload", async () => {
    // A probe that never settles: the point is what renders *before* the answer arrives.
    vi.mocked(fetch).mockReturnValue(new Promise(() => {}));
    renderProbe();
    expect(screen.getByTestId("state")).toHaveTextContent("checking");
  });

  it("resolves to the signed-in user when the session cookie is valid", async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse(TEACHER));
    renderProbe();
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("Aymen"));
  });

  it("treats a 401 from the probe as 'signed out', not as an error", async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ detail: "no", code: "not_authenticated" }, 401));
    renderProbe();
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-out"));
  });

  describe("when the server can't say who is signed in", () => {
    // Ardoise opened while the server is failing (a deploy restarting it): the login page would
    // be a lie, and signing in couldn't work anyway.
    it("keeps whoever was last signed in on this device, through a server error", async () => {
      vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(TEACHER)); // an earlier opening
      const first = renderProbe();
      await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("Aymen"));
      first.unmount();

      vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ detail: "Service Unavailable" }, 503));
      renderProbe();
      await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("Aymen"));
    });

    it("and through no signal with nothing stored", async () => {
      vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(TEACHER));
      renderProbe().unmount();
      await waitFor(() => expect(localStorage.getItem("ardoise.lastUser")).not.toBeNull());

      vi.mocked(fetch).mockRejectedValueOnce(new TypeError("Load failed"));
      renderProbe();
      await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("Aymen"));
    });

    it("shows the login page when nobody was signed in here", async () => {
      vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ detail: "Bad Gateway" }, 502));
      renderProbe();
      await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-out"));
    });

    it("forgets the account once the server really says signed out", async () => {
      vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(TEACHER));
      renderProbe().unmount();
      await waitFor(() => expect(localStorage.getItem("ardoise.lastUser")).not.toBeNull());

      vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ detail: "no", code: "not_authenticated" }, 401));
      const second = renderProbe();
      await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-out"));
      second.unmount();
      // Next time the server fails, there is nobody to fall back on.
      vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ detail: "Bad Gateway" }, 502));
      renderProbe();
      await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-out"));
    });

    it("forgets the account on signing out", async () => {
      vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(TEACHER)).mockResolvedValueOnce(new Response(null, { status: 204 }));
      renderProbe();
      await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("Aymen"));
      await userEvent.click(screen.getByText("out"));
      await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-out"));
      expect(localStorage.getItem("ardoise.lastUser")).toBeNull();
    });
  });

  it("signs in and keeps the returned user", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse({ detail: "no" }, 401)) // the mount probe
      .mockResolvedValueOnce(jsonResponse(TEACHER)); // the login
    renderProbe();
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-out"));

    await userEvent.click(screen.getByText("in"));
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("Aymen"));
  });

  it("signs out locally even when the logout request fails", async () => {
    // Otherwise a network blip would leave the teacher looking at a signed-in UI that 401s on
    // every action — worse than simply showing the login page.
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse(TEACHER))
      .mockRejectedValueOnce(new Error("network down"));
    renderProbe();
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("Aymen"));

    await userEvent.click(screen.getByText("out"));
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-out"));
  });

  it("drops to signed-out when any request 401s, e.g. a session revoked from the CLI", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(TEACHER));
    renderProbe();
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("Aymen"));

    // An unrelated call — this is the centrally registered interceptor doing the work.
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ detail: "expired" }, 401));
    await act(async () => {
      await apiRequest("/students").catch(() => {});
    });

    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-out"));
  });

  it("leaves the user signed in when a request fails for a non-401 reason", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(TEACHER));
    renderProbe();
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("Aymen"));

    vi.mocked(fetch).mockResolvedValue(jsonResponse({ detail: "boom" }, 500));
    await act(async () => {
      await apiRequest("/students").catch(() => {});
    });

    expect(screen.getByTestId("state")).toHaveTextContent("Aymen");
  });
});

describe("AuthProvider — distinguishing an interrupted session from being signed out", () => {
  it("flags an interruption when a signed-in session 401s", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(TEACHER));
    renderProbe();
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("Aymen"));

    vi.mocked(fetch).mockResolvedValue(jsonResponse({ detail: "expired" }, 401));
    await act(async () => {
      await apiRequest("/students").catch(() => {});
    });

    await waitFor(() => expect(screen.getByTestId("expired")).toHaveTextContent("expired"));
  });

  it("does not flag one when the mount probe 401s — that is just being signed out", async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ detail: "no" }, 401));
    renderProbe();
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-out"));
    expect(screen.getByTestId("expired")).toHaveTextContent("-");
  });

  it("does not flag one when a failed login 401s", async () => {
    // Otherwise mistyping a password would claim your session expired.
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse({ detail: "no" }, 401))
      .mockResolvedValueOnce(jsonResponse({ detail: "wrong" }, 401));
    renderProbe();
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-out"));

    await userEvent.click(screen.getByText("in"));
    await waitFor(() => expect(screen.getByTestId("expired")).toHaveTextContent("-"));
  });

  it("clears the flag once you sign back in", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(TEACHER));
    renderProbe();
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("Aymen"));

    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ detail: "expired" }, 401));
    await act(async () => {
      await apiRequest("/students").catch(() => {});
    });
    await waitFor(() => expect(screen.getByTestId("expired")).toHaveTextContent("expired"));

    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(TEACHER));
    await userEvent.click(screen.getByText("in"));
    await waitFor(() => expect(screen.getByTestId("expired")).toHaveTextContent("-"));
  });

  it("does not flag one when you sign out on purpose", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse(TEACHER))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    renderProbe();
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("Aymen"));

    await userEvent.click(screen.getByText("out"));
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-out"));
    expect(screen.getByTestId("expired")).toHaveTextContent("-");
  });

  describe("the offline copy of the data", () => {
    // The phone keeps the last data each screen showed, for offline use. It must never outlive
    // the session it belongs to, or one account's students could show for another.
    let deleted: string[];
    beforeEach(() => {
      deleted = [];
      vi.stubGlobal("caches", { delete: vi.fn(async (name: string) => (deleted.push(name), true)) });
    });

    it("is wiped on sign-out", async () => {
      vi.mocked(fetch)
        .mockResolvedValueOnce(jsonResponse(TEACHER))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));
      renderProbe();
      await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("Aymen"));
      await userEvent.click(screen.getByText("out"));
      await waitFor(() => expect(deleted).toContain("ardoise-data"));
    });

    it("is wiped on sign-in, in case a session ran out while offline", async () => {
      vi.mocked(fetch)
        .mockResolvedValueOnce(jsonResponse({ detail: "no" }, 401))
        .mockResolvedValueOnce(jsonResponse(TEACHER));
      renderProbe();
      await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-out"));
      deleted = [];
      await userEvent.click(screen.getByText("in"));
      await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("Aymen"));
      expect(deleted).toContain("ardoise-data");
    });

    it("is wiped when the session expires", async () => {
      vi.mocked(fetch)
        .mockResolvedValueOnce(jsonResponse(TEACHER))
        .mockResolvedValueOnce(jsonResponse({ detail: "no" }, 401));
      renderProbe();
      await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("Aymen"));
      await act(() => apiRequest("/students").catch(() => undefined));
      await waitFor(() => expect(deleted).toContain("ardoise-data"));
    });
  });
});
