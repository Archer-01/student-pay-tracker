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

/**
 * What this is opened on, to say how to install it (decision 0021): an iPhone or iPad (Safari's
 * Share menu), an Android phone or tablet (the browser's menu), or a computer, where installing
 * doesn't matter: class happens on the phone. A tablet asking for the desktop site hides what it
 * is: an iPad says it is a Mac, an Android tablet (the teacher's, in Brave) says Linux; touch
 * gives both away.
 */
export function deviceKind(): "ios" | "android" | "computer" {
  const ua = navigator.userAgent ?? "";
  const touch = navigator.maxTouchPoints > 1;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch)) return "ios";
  if (/Android/.test(ua) || (/Linux/.test(ua) && touch)) return "android";
  return "computer";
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
  /**
   * The browser's own word on the "persistent-storage" permission (granted, denied, prompt), for
   * the details sent to the developer; null when it can't say.
   */
  permission: string | null;
  /**
   * Brave, which can never protect it on Ardoise's address (decision 0019): said plainly, not
   * flagged as something to fix.
   */
  brave: boolean;
};

/** Some browsers throw rather than reject: never let that take Réglages down. */
function ask<T>(call: () => Promise<T> | undefined): Promise<T | null> {
  try {
    return call()?.catch(() => null) ?? Promise.resolve(null);
  } catch {
    return Promise.resolve(null);
  }
}

function readStorageHealth(): Promise<StorageHealth> {
  return Promise.all([
    ask(() => navigator.storage?.persisted?.()),
    ask(() => navigator.storage?.estimate?.()),
    ask(() => navigator.permissions?.query?.({ name: "persistent-storage" as PermissionName })),
    ask(() => (navigator as Navigator & { brave?: { isBrave?: () => Promise<boolean> } }).brave?.isBrave?.()),
  ]).then(([persisted, estimate, permission, brave]) => ({
    persisted: persisted ?? null,
    usedBytes: estimate?.usage ?? null,
    permission: permission?.state ?? null,
    brave: brave === true,
  }));
}

/**
 * How well the browser keeps Ardoise's storage, and `protect()` to ask for it again from a tap.
 * Ardoise also asks by itself (`useOfflineWarmup`), but never right after a tap: a browser that
 * asks the user rather than deciding alone (Brave was reported to) only does so after one.
 */
export function useStorageHealth(): StorageHealth & { protect: () => Promise<boolean> } {
  const [health, setHealth] = useState<StorageHealth>({ persisted: null, usedBytes: null, permission: null, brave: false });
  useEffect(() => {
    let cancelled = false;
    void readStorageHealth().then((read) => {
      if (!cancelled) setHealth(read);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  async function protect(): Promise<boolean> {
    // Called straight from the tap, before any await, so the browser sees the gesture.
    const granted = await ask(() => navigator.storage?.persist?.());
    setHealth(await readStorageHealth());
    return granted === true;
  }
  return { ...health, protect };
}
