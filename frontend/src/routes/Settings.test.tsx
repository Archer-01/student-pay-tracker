import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { Route, Routes } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { act, renderWithProviders, screen, waitFor, within } from "../test/render";
import { Settings } from "./Settings";
import { AuthContext, type AuthContextValue } from "../lib/authContext";
import { ThemeProvider } from "../lib/theme";
import { THEME_STORAGE_KEY } from "../lib/themeContext";
import { WARMUP_STORAGE_KEY } from "../lib/offlineData";
import { WARMED_EVENT } from "../lib/offlineWarmup";
import { markRefused, markSent, queuePayment } from "../lib/outbox";
import { reportOffline } from "../lib/connectivity";
import * as endpoints from "../api/endpoints";
import { recordSend } from "../lib/offlineHealth";

const teacher = { id: 1, username: "aymen", display_name: "Aymen Haddani" };

function renderSettings(overrides: Partial<AuthContextValue> = {}) {
  const value: AuthContextValue = {
    user: teacher,
    sessionExpired: false,
    signIn: vi.fn(),
    signOut: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  renderWithProviders(
    <ThemeProvider>
      <AuthContext.Provider value={value}>
        <Routes>
          <Route path="/" element={<Settings />} />
          <Route path="/settings/packs" element={<p>Packs page</p>} />
          <Route path="/settings/classes" element={<p>Classes page</p>} />
        </Routes>
      </AuthContext.Provider>
    </ThemeProvider>,
  );
  return value;
}

describe("signing out with payments waiting on the phone (decision 0017)", () => {
  function keep() {
    queuePayment({
      key: "a", account: teacher.id, studentId: 13, studentName: "Amina Benali", forMonth: "2026-10",
      amount: "200", paidDate: "2026-10-20",
    });
  }

  it("asks first, saying they stay on the phone, and signs out only once confirmed", async () => {
    keep();
    const auth = renderSettings();
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(screen.getByText(/stays on this phone and will be sent when you sign back in/i)).toBeInTheDocument();
    expect(screen.getByText("Sign out anyway?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /no, go back/i }));
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, sign out" }));
    expect(auth.signOut).toHaveBeenCalled();
  });

  it("signs out straight away when nothing waits, or only another account's", async () => {
    queuePayment({
      key: "b", account: teacher.id + 1, studentId: 13, studentName: "Amina Benali", forMonth: "2026-10",
      amount: "200", paidDate: "2026-10-20",
    });
    const auth = renderSettings();
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(auth.signOut).toHaveBeenCalled();
  });
});

/** What the teacher would have after a round of `warmOfflineData`. */
function storeWarmup(at: string) {
  localStorage.setItem(WARMUP_STORAGE_KEY, JSON.stringify({ at, stored: 42 }));
}

beforeEach(() => {
  // ThemeProvider reads matchMedia to follow the device, and jsdom has none.
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.documentElement.classList.remove("dark");
  document.documentElement.style.colorScheme = "";
});

describe("Settings", () => {
  it("says who is signed in on this device", () => {
    renderSettings();
    expect(screen.getByText("Aymen Haddani")).toBeInTheDocument();
    expect(screen.getByText("Signed in on this device")).toBeInTheDocument();
  });

  it("names nobody while the session is still being checked", () => {
    renderSettings({ user: undefined });
    expect(screen.getByRole("heading", { name: "Settings" })).toBeInTheDocument();
    expect(screen.queryByText("Signed in on this device")).not.toBeInTheDocument();
  });

  it("leads to the packs", async () => {
    renderSettings();
    await userEvent.click(screen.getByRole("link", { name: "Packs" }));
    expect(screen.getByText("Packs page")).toBeInTheDocument();
  });

  it("leads to the classes", async () => {
    renderSettings();
    await userEvent.click(screen.getByRole("link", { name: "Levels and groups" }));
    expect(screen.getByText("Classes page")).toBeInTheDocument();
  });

  it("switches the whole screen to French, and remembers it", async () => {
    renderSettings();
    const language = screen.getByRole("radiogroup", { name: "Language" });
    expect(screen.getByRole("radio", { name: "English" })).toHaveAttribute("aria-checked", "true");

    await userEvent.click(screen.getByRole("radio", { name: "Français" }));

    expect(await screen.findByRole("heading", { name: "Réglages" })).toBeInTheDocument();
    expect(language).toHaveAccessibleName("Langue");
    expect(screen.getByRole("radio", { name: "Français" })).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("ardoise.locale")).toBe("fr");
  });

  it("follows the device by default, and remembers an explicit theme", async () => {
    renderSettings();
    expect(screen.getByRole("radio", { name: "Match device" })).toHaveAttribute("aria-checked", "true");

    await userEvent.click(screen.getByRole("radio", { name: "Dark" }));

    expect(screen.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Match device" })).toHaveAttribute("aria-checked", "false");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");

    // Back to following the device forgets the choice.
    await userEvent.click(screen.getByRole("radio", { name: "Match device" }));
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("opens on the theme chosen last time", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "light");
    renderSettings();
    expect(screen.getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
  });

  it("signs out", async () => {
    const auth = renderSettings();
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(auth.signOut).toHaveBeenCalledTimes(1);
  });
});

describe("Settings › Offline", () => {
  function keep(key: string, over: Record<string, unknown> = {}) {
    queuePayment({
      key, account: teacher.id, studentId: 13, studentName: "Amina Benali", forMonth: "2026-10",
      amount: "200", paidDate: "2026-10-20", ...over,
    });
  }
  const installed = () =>
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(display-mode: standalone)",
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  const workerOn = () =>
    vi.stubGlobal("navigator", { ...navigator, serviceWorker: { controller: {} } });
  const openDetails = () => userEvent.click(screen.getByRole("button", { name: "Show details" }));
  const detailsList = () => within(screen.getByRole("list", { name: "Offline details" }));

  // On an iPhone, as the teacher uses it; Android and a computer are checked on their own below.
  const userAgent = (ua: string) => vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(ua);
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
  let agent: ReturnType<typeof userAgent>;
  beforeEach(() => {
    agent = userAgent(IPHONE);
  });
  afterEach(() => {
    agent.mockRestore();
    vi.unstubAllGlobals();
  });

  it("on an Android phone, says how to install from the browser's menu", () => {
    agent.mockReturnValue("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36");
    renderSettings();
    expect(screen.getByText("Opened in the browser")).toBeInTheDocument();
    expect(screen.getByText(/^In the browser's menu: “Install app”/)).toBeInTheDocument();
    expect(screen.queryByText(/In Safari/)).toBeNull();
  });

  it("takes an Android tablet asking for the desktop site for Android, not a computer", () => {
    agent.mockReturnValue("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131 Safari/537.36");
    // jsdom has no touch: a tablet has, which is how it gives itself away.
    Object.defineProperty(window.navigator, "maxTouchPoints", { value: 5, configurable: true });
    onTestFinished(() => {
      delete (window.navigator as { maxTouchPoints?: number }).maxTouchPoints;
    });
    renderSettings();
    expect(screen.getByText(/^In the browser's menu: “Install app”/)).toBeInTheDocument();
  });

  it("on a computer, says it plainly, with no warning and no iPhone steps (decision 0021)", async () => {
    agent.mockReturnValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15");
    renderSettings();
    await openDetails();
    expect(detailsList().getByText("Opened on a computer")).toBeInTheDocument();
    expect(screen.queryByText(/In Safari/)).toBeNull();
  });

  it("says in one line that all is ready, with when the copy was made", () => {
    installed();
    workerOn();
    storeWarmup("2026-11-20T12:00:00.000Z");
    renderSettings();
    expect(screen.getByText("All set for offline use")).toBeInTheDocument();
    expect(screen.getByText(/^Copied on Nov 20, 2026 at /)).toBeInTheDocument();
    // The rest stays folded away for the teacher.
    expect(screen.queryByRole("list", { name: "Offline details" })).toBeNull();
  });

  it("says only the most important problem first: a refused payment before anything else", () => {
    keep("a");
    markRefused("a", { message: "Refused" });
    renderSettings(); // also not installed, offline helper off, no copy
    expect(screen.getByText("1 payment not recorded: please check")).toBeInTheDocument();
    expect(screen.getByText("Fix it from Home.")).toBeInTheDocument();
    expect(screen.queryByText("Opened in the browser")).toBeNull();
  });

  it("then a browser tab, with how to install", () => {
    renderSettings();
    expect(screen.getByText("Opened in the browser")).toBeInTheDocument();
    expect(screen.getByText(/^In Safari: Share, then/)).toBeInTheDocument();
  });

  it("says to send waiting payments before installing: the installed app won't see them", () => {
    keep("a");
    renderSettings();
    expect(screen.getByText(/^First send the waiting payments/)).toBeInTheDocument();
  });

  it("shows every check in the details, the copy updating without leaving the screen", async () => {
    renderSettings();
    await openDetails();
    expect(detailsList().getByText("Opened in the browser")).toBeInTheDocument();
    expect(detailsList().getByText("Offline reading not on yet")).toBeInTheDocument();
    expect(detailsList().getByText("Not copied for offline use yet")).toBeInTheDocument();
    expect(detailsList().getByText("No payment waiting")).toBeInTheDocument();
    act(() => {
      storeWarmup("2026-11-21T09:00:00.000Z");
      window.dispatchEvent(new Event(WARMED_EVENT));
    });
    expect(detailsList().getByText(/^Copied on Nov 21, 2026 at /)).toBeInTheDocument();
  });

  it("treats an unreadable copy record as no copy rather than breaking the screen", async () => {
    localStorage.setItem(WARMUP_STORAGE_KEY, "{not json");
    renderSettings();
    await openDetails();
    expect(detailsList().getByText("Not copied for offline use yet")).toBeInTheDocument();
  });

  it("says whether the phone agreed to keep the storage, and how much is used", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      storage: {
        persisted: () => Promise.resolve(false),
        estimate: () => Promise.resolve({ usage: 1.2 * 1024 * 1024 }),
      },
    });
    renderSettings();
    await openDetails();
    expect(await detailsList().findByText("Storage not protected")).toBeInTheDocument();
    // In a browser tab, installing is the fix.
    expect(
      detailsList().getByText("Installed on the home screen, Ardoise is better protected. Space used: 1.2 MB."),
    ).toBeInTheDocument();
  });

  it("asks the browser again from a tap, and says when it still says no", async () => {
    let granted = false;
    const persist = vi.fn(() => Promise.resolve(granted));
    vi.stubGlobal("navigator", {
      ...navigator,
      storage: { persist, persisted: () => Promise.resolve(granted), estimate: () => Promise.resolve({ usage: 0 }) },
    });
    renderSettings();
    await openDetails();
    await userEvent.click(await detailsList().findByRole("button", { name: "Protect Ardoise's data" }));
    expect(persist).toHaveBeenCalled();
    expect(await detailsList().findByText(/The browser said no\.$/)).toBeInTheDocument();
    granted = true;
    await userEvent.click(detailsList().getByRole("button", { name: "Protect Ardoise's data" }));
    expect(await detailsList().findByText("Storage protected")).toBeInTheDocument();
    expect(detailsList().queryByRole("button", { name: "Protect Ardoise's data" })).toBeNull();
  });

  it("in Brave, says the storage isn't protected as a fact, not a problem to fix (decision 0019)", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      brave: { isBrave: () => Promise.resolve(true) },
      storage: { persist: vi.fn(), persisted: () => Promise.resolve(false), estimate: () => Promise.resolve({ usage: 0 }) },
    });
    renderSettings();
    await openDetails();
    expect(await detailsList().findByText("Storage not protected by Brave")).toBeInTheDocument();
    expect(detailsList().queryByRole("button", { name: "Protect Ardoise's data" })).toBeNull();
    // Folded again, the summary isn't about it: nothing to fix.
    await userEvent.click(screen.getByRole("button", { name: "Hide details" }));
    expect(screen.queryByText("Storage not protected by Brave")).toBeNull();
  });

  it("counts waiting and refused payments for this account only, and since when", async () => {
    keep("a");
    keep("b", { forMonth: "2026-11" });
    keep("c", { account: teacher.id + 1 });
    markRefused("b", { message: "Refused" });
    renderSettings();
    await openDetails();
    expect(detailsList().getByText("1 payment waiting to be sent · 1 not recorded")).toBeInTheDocument();
    expect(detailsList().getByText(/^Waiting since .*Fix it from Home\.$/)).toBeInTheDocument();
  });

  it("says how this account's last sending went", async () => {
    recordSend({ account: teacher.id, at: "2026-11-28T14:40:00.000Z", sent: 2, refused: 0, stopped: "network" });
    renderSettings();
    await openDetails();
    expect(detailsList().getByText(/^Last sent on Nov 28, 2026 at /)).toBeInTheDocument();
    expect(
      detailsList().getByText("2 payments sent. Stopped for lack of network: the rest will go once online."),
    ).toBeInTheDocument();
  });

  it("never shows another account's last sending on a shared phone, nor a damaged record", async () => {
    recordSend({ account: teacher.id + 1, at: "2026-11-28T14:40:00.000Z", sent: 2, refused: 1 });
    renderSettings();
    await openDetails();
    expect(detailsList().queryByText(/^Last sent/)).toBeNull();
    localStorage.setItem("ardoise.outboxLastSend", JSON.stringify({ account: teacher.id, sent: 1 }));
    await userEvent.click(screen.getByRole("button", { name: "Hide details" }));
    await openDetails();
    expect(detailsList().queryByText(/^Last sent/)).toBeNull();
  });

  it("sends the details as text through the phone's share menu, without any student's name", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, share });
    keep("a");
    renderSettings();
    await openDetails();
    await userEvent.click(screen.getByRole("button", { name: "Send these details" }));
    const text = share.mock.calls[0]![0].text as string;
    expect(text).toMatch(/^Ardoise, offline, on .* at /);
    expect(text).toContain("! Opened in the browser");
    expect(text).toContain("1 payment waiting to be sent");
    expect(text).toMatch(/Version /);
    expect(text).not.toContain("Amina");
  });

  it("sends again only the payments left ticked, once confirmed", async () => {
    const record = vi.spyOn(endpoints, "recordPayment").mockResolvedValue({} as never);
    keep("a");
    keep("b", { forMonth: "2026-11", studentName: "Karim Bennis" });
    markSent("a");
    markSent("b");
    renderSettings();
    await openDetails();
    expect(screen.getByText(/^2 payments sent from this phone in the last 30 days/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Send these payments again" }));
    expect(screen.getByText(/deleted on purpose from another device, untick its box below/)).toBeInTheDocument();
    expect(record).not.toHaveBeenCalled();
    // Deleted on purpose from the laptop: unticked.
    await userEvent.click(screen.getByRole("checkbox", { name: /Karim Bennis/ }));
    await userEvent.click(screen.getByRole("button", { name: "Send 1 payment again" }));
    expect(screen.getByRole("status")).toHaveTextContent("1 payment back in the queue to be sent.");
    await waitFor(() => expect(record).toHaveBeenCalledWith(13, expect.objectContaining({ idempotency_key: "a" })));
    expect(record).toHaveBeenCalledTimes(1);
  });

  it("offers no resending offline", async () => {
    keep("a");
    markSent("a");
    renderSettings();
    await openDetails();
    act(() => reportOffline());
    expect(screen.queryByRole("button", { name: "Send these payments again" })).toBeNull();
  });

  it("copies them when the phone can't share, and says so", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, share: undefined, clipboard: { writeText } });
    renderSettings();
    await openDetails();
    await userEvent.click(screen.getByRole("button", { name: "Send these details" }));
    expect(writeText).toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("Details copied");
  });
});
