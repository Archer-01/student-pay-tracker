import { useEffect } from "react";
import { shouldWarm, warmOfflineData } from "./offlineWarmup";
import { DATA_CHANGED_EVENT } from "./offlineData";

/**
 * How long after the last change made here the copy is refreshed: a burst of payments in a row
 * makes one round, not one each.
 */
export const AFTER_CHANGE_MS = 30 * 1000;

/**
 * Keeps every screen readable offline while the teacher is signed in: a round on opening the
 * app, when the connection comes back, and when the app returns to the front, each only once
 * the stored copy is five minutes old (see `offlineWarmup.ts`); and half a minute after a change
 * made here (a student enrolled or edited, a payment, a task), whatever its age.
 */
export function useOfflineWarmup(): void {
  useEffect(() => {
    // Ask the browser to keep the stored copy rather than clear it when space runs low. An
    // installed app is usually granted this; a refusal just leaves the usual behaviour.
    void navigator.storage?.persist?.().catch(() => undefined);

    const maybeWarm = (force = false) => {
      const env = {
        hasWorker: Boolean(navigator.serviceWorker?.controller),
        visible: document.visibilityState === "visible",
      };
      if (shouldWarm(new Date(), env, { force })) void warmOfflineData();
    };
    let afterChange: ReturnType<typeof setTimeout> | undefined;
    const onChanged = () => {
      clearTimeout(afterChange);
      afterChange = setTimeout(() => maybeWarm(true), AFTER_CHANGE_MS);
    };
    const onOnline = () => maybeWarm();
    // Let the first screen load before asking for everything else.
    const first = setTimeout(() => maybeWarm(), 3000);
    const onVisible = () => {
      if (document.visibilityState === "visible") maybeWarm();
    };
    window.addEventListener("online", onOnline);
    window.addEventListener(DATA_CHANGED_EVENT, onChanged);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(first);
      clearTimeout(afterChange);
      window.removeEventListener("online", onOnline);
      window.removeEventListener(DATA_CHANGED_EVENT, onChanged);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
}
