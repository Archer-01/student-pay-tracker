import type { ReactNode } from "react";
import { vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../lib/authContext";

/** Aymen, signed in: the account payments kept on the phone belong to (decision 0017). */
export const SIGNED_IN: AuthContextValue = {
  user: { id: 7, username: "aymen", display_name: "Aymen" },
  sessionExpired: false,
  signIn: vi.fn(),
  signOut: vi.fn(),
};

export function SignedIn({ children }: { children: ReactNode }) {
  return <AuthContext.Provider value={SIGNED_IN}>{children}</AuthContext.Provider>;
}
