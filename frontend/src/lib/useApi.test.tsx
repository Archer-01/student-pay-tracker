import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { ApiError } from "../api/client";
import { useApi } from "./useApi";
import { useMutation } from "./useMutation";

describe("useApi", () => {
  it("moves from loading to success", async () => {
    const { result } = renderHook(() => useApi(() => Promise.resolve(["a"]), []));
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("success"));
    expect(result.current.data).toEqual(["a"]);
  });

  it("surfaces an ApiError's message", async () => {
    const failing = () => Promise.reject(new ApiError(404, "No student with id 9", "x"));
    const { result } = renderHook(() => useApi(failing, []));
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toBe("No student with id 9");
  });

  it("says the server isn't answering, in the app's language, for an answer that isn't Ardoise's", async () => {
    const failing = () => Promise.reject(new ApiError(500, "Internal Server Error", undefined, false));
    const { result } = renderHook(() => useApi(failing, []));
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toBe("Ardoise isn't answering right now. Try again in a moment.");
  });

  it("does not leak an unexpected error's text to the user", async () => {
    const { result } = renderHook(() => useApi(() => Promise.reject(new TypeError("boom")), []));
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toBe("Something went wrong");
  });

  it("refetches on reload, which is how a screen refreshes after a mutation", async () => {
    const fetcher = vi.fn().mockResolvedValue("first");
    const { result } = renderHook(() => useApi(fetcher, []));
    await waitFor(() => expect(result.current.status).toBe("success"));

    fetcher.mockResolvedValue("second");
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.data).toBe("second"));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("keeps showing the current data while it refreshes, instead of going back to loading", async () => {
    // After a payment every screen refreshes; dropping to a spinner made the whole page flash and
    // replaced each row instead of letting it change in place.
    let resolve!: (v: string) => void;
    const fetcher = vi.fn().mockResolvedValueOnce("first").mockImplementationOnce(
      () => new Promise<string>((r) => (resolve = r)),
    );
    const { result } = renderHook(() => useApi(fetcher, []));
    await waitFor(() => expect(result.current.data).toBe("first"));

    act(() => result.current.reload());
    expect(result.current.status).toBe("success");
    expect(result.current.data).toBe("first");

    await act(async () => resolve("second"));
    expect(result.current.data).toBe("second");
  });

  it("refetches by itself when the connection comes back", async () => {
    const fetcher = vi.fn().mockResolvedValue("x");
    renderHook(() => useApi(fetcher, []));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  });

  describe("coming back to the app", () => {
    // The installed app sits in the background between lessons; coming back to it should show
    // today's figures, not those of whenever it was last opened.
    let visibility: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });

    afterEach(() => {
      visibility = "visible";
      vi.useRealTimers();
    });

    async function loadedAt(time: string) {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(time));
      let resolve!: (v: string) => void;
      const fetcher = vi.fn().mockResolvedValueOnce("first").mockImplementation(
        () => new Promise<string>((r) => (resolve = r)),
      );
      const hook = renderHook(() => useApi(fetcher, []));
      await waitFor(() => expect(hook.result.current.data).toBe("first"));
      return { ...hook, fetcher, resolve: (v: string) => resolve(v) };
    }

    function comeBack(at: string) {
      vi.setSystemTime(new Date(at));
      act(() => {
        visibility = "hidden";
        document.dispatchEvent(new Event("visibilitychange"));
        visibility = "visible";
        document.dispatchEvent(new Event("visibilitychange"));
      });
    }

    it("refetches when shown again more than 30 seconds after the last load, keeping the data meanwhile", async () => {
      const { result, fetcher, resolve } = await loadedAt("2026-11-21T10:00:00");
      comeBack("2026-11-21T10:00:31");
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(result.current.status).toBe("success");
      expect(result.current.data).toBe("first");
      await act(async () => resolve("second"));
      expect(result.current.data).toBe("second");
    });

    it("does not refetch when shown again within 30 seconds", async () => {
      const { fetcher } = await loadedAt("2026-11-21T10:00:00");
      comeBack("2026-11-21T10:00:20");
      expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it("does not refetch when the app is put away", async () => {
      const { fetcher } = await loadedAt("2026-11-21T10:00:00");
      vi.setSystemTime(new Date("2026-11-21T11:00:00"));
      act(() => {
        visibility = "hidden";
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it("stops listening once the screen is gone", async () => {
      const { fetcher, unmount } = await loadedAt("2026-11-21T10:00:00");
      unmount();
      comeBack("2026-11-21T11:00:00");
      expect(fetcher).toHaveBeenCalledTimes(1);
    });
  });

  it("refetches when a dependency changes", async () => {
    const fetcher = vi.fn().mockResolvedValue("x");
    const { rerender } = renderHook(({ dep }) => useApi(fetcher, [dep]), {
      initialProps: { dep: 1 },
    });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    rerender({ dep: 2 });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  });
});

describe("useMutation", () => {
  it("reports idle, then pending, then success", async () => {
    const { result } = renderHook(() => useMutation((n: number) => Promise.resolve(n * 2)));
    expect(result.current.status).toBe("idle");
    await act(async () => {
      await result.current.mutate(21);
    });
    expect(result.current.status).toBe("success");
    expect(result.current.data).toBe(42);
  });

  it("rethrows so the caller can branch on the failure", async () => {
    const err = new ApiError(409, "already exists", "duplicate_class");
    const { result } = renderHook(() => useMutation(() => Promise.reject(err)));
    await act(async () => {
      await expect(result.current.mutate()).rejects.toBe(err);
    });
    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe("already exists");
  });

  it("resolves with the result so callers can chain a reload", async () => {
    const { result } = renderHook(() => useMutation(() => Promise.resolve({ id: 7 })));
    let returned: { id: number } | undefined;
    await act(async () => {
      returned = await result.current.mutate();
    });
    expect(returned).toEqual({ id: 7 });
  });
});
