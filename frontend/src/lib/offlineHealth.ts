import { useEffect, useState } from "react";

/**
 * What Réglages › Hors ligne shows about the phone itself, so one screenshot says what the phone
 * actually did with Ardoise: installed or not, offline reading active or not, storage protected
 * or not, and how the last sending of kept payments went (decision 0017).
 */

/** How the last sending of kept payments ended, kept on the phone for the health panel. */
export type LastSend = {
  /** Whose payments: only that account sees the line (a phone can be shared). */
  account: number;
  at: string;
  sent: number;
  refused: number;
  /** Why it stopped before the end, if it did: everything left is sent again later. */
  stopped?: "network" | "server" | "busy" | "signedOut" | "otherAccount" | "other";
};

export const LAST_SEND_KEY = "ardoise.outboxLastSend";

export function recordSend(result: LastSend): void {
  try {
    localStorage.setItem(LAST_SEND_KEY, JSON.stringify(result));
  } catch {
    // storage blocked: only the panel's line is lost
  }
}

/** The last sending of this account's payments; null if none, or if what is stored is damaged. */
export function lastSend(account: number | null | undefined): LastSend | null {
  try {
    const raw = localStorage.getItem(LAST_SEND_KEY);
    const send: unknown = raw ? JSON.parse(raw) : null;
    if (!send || typeof send !== "object") return null;
    const { at, account: owner } = send as Partial<LastSend>;
    if (typeof at !== "string" || Number.isNaN(Date.parse(at)) || owner !== account) return null;
    return send as LastSend;
  } catch {
    return null;
  }
}

/** Opened from the home screen, as an app, rather than in a browser tab. */
export function isInstalled(): boolean {
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || Boolean(window.matchMedia?.("(display-mode: standalone)").matches);
}

/** The offline helper (service worker) is in charge of this page: reading offline works. */
export function workerActive(): boolean {
  return Boolean(navigator.serviceWorker?.controller);
}

export type StorageHealth = {
  /** The phone agreed to keep Ardoise's storage; null when it can't say. */
  persisted: boolean | null;
  /** Space Ardoise uses on the phone, in bytes; null when it can't say. */
  usedBytes: number | null;
};

export function useStorageHealth(): StorageHealth {
  const [health, setHealth] = useState<StorageHealth>({ persisted: null, usedBytes: null });
  useEffect(() => {
    let cancelled = false;
    // Some browsers throw rather than reject: never let that take Réglages down.
    const ask = <T,>(call: () => Promise<T> | undefined): Promise<T | null> => {
      try {
        return call()?.catch(() => null) ?? Promise.resolve(null);
      } catch {
        return Promise.resolve(null);
      }
    };
    void Promise.all([ask(() => navigator.storage?.persisted?.()), ask(() => navigator.storage?.estimate?.())]).then(
      ([persisted, estimate]) => {
        if (!cancelled) setHealth({ persisted: persisted ?? null, usedBytes: estimate?.usage ?? null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return health;
}
