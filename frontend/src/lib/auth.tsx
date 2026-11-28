import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { setUnauthorizedHandler } from "../api/client";
import { getCurrentUser, login as loginRequest, logout as logoutRequest } from "../api/endpoints";
import { AuthContext, type AuthState } from "./authContext";
import { clearOfflineData } from "./offlineData";
import { ApiError } from "../api/client";
import type { UserOut } from "../api/types";

/** Who was last signed in on this device, for when the server can't say (see the probe). */
const LAST_USER_KEY = "ardoise.lastUser";

function rememberUser(user: UserOut): void {
  try {
    localStorage.setItem(LAST_USER_KEY, JSON.stringify(user));
  } catch {
    // storage blocked: only the fallback below is lost
  }
}

function forgetUser(): void {
  try {
    localStorage.removeItem(LAST_USER_KEY);
  } catch {
    // nothing was remembered either
  }
}

function lastUser(): UserOut | null {
  try {
    const raw = localStorage.getItem(LAST_USER_KEY);
    return raw ? (JSON.parse(raw) as UserOut) : null;
  } catch {
    return null;
  }
}

/**
 * Owns "who is signed in".
 *
 * There is no token to store: the session is an HttpOnly cookie the browser attaches for us. So
 * the only way to answer "am I signed in?" on a fresh page load is to ask the server — hence the
 * `/auth/me` probe on mount. That also means a session revoked from the CLI takes effect on the
 * next request, with nothing stale cached here.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthState>(undefined);
  const [sessionExpired, setSessionExpired] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getCurrentUser()
      .then((me) => {
        rememberUser(me);
        if (!cancelled) setUser(me);
      })
      .catch((err) => {
        if (cancelled) return;
        // Only the server saying so means signed out. Anything else (no signal and nothing
        // stored, the server failing, a Wi-Fi login page answering instead) says nothing about
        // the session: keep whoever was signed in here, and let the screens show their stored
        // copies. A request that later gets a real 401 still drops to the login page.
        if (err instanceof ApiError && err.status === 401) {
          forgetUser();
          setUser(null);
        } else {
          setUser(lastUser());
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Any 401 from anywhere in the app — an expired session, or one revoked from the CLI — drops
  // us to the login screen. Registered once, centrally, rather than handled per call site.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      // Only an interrupted session earns the explanation. A 401 while already signed out is
      // just a failed login attempt, and "your session expired" would be a lie there.
      setUser((current) => {
        if (current) setSessionExpired(true);
        return null;
      });
      forgetUser();
      // The stored offline copy belongs to the session that just ended.
      void clearOfflineData();
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const signIn = useCallback(async (username: string, password: string) => {
    const me = await loginRequest({ username, password });
    rememberUser(me);
    // Whatever was stored offline may be another session's (one that ran out while offline).
    await clearOfflineData();
    setSessionExpired(false);
    setUser(me);
  }, []);

  const signOut = useCallback(async () => {
    // Clear locally even if the request fails: the cookie may already be gone, and leaving the
    // user staring at a signed-in UI they can't use is the worse outcome.
    //
    // Swallowed rather than rethrown (a `finally` would clear the user and still reject): callers
    // are fire-and-forget click handlers with no recovery to attempt, so rethrowing only buys an
    // unhandled rejection in the console.
    try {
      await logoutRequest();
    } catch {
      // Already signed out as far as this tab is concerned.
    }
    await clearOfflineData();
    forgetUser();
    // Signing out on purpose is not an interrupted session — no explanation is owed.
    setSessionExpired(false);
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, sessionExpired, signIn, signOut }),
    [user, sessionExpired, signIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
