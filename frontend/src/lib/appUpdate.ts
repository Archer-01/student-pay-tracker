/**
 * Moves the installed app onto a new deploy by itself (issue #12, decision 0025).
 *
 * An app installed on an iPhone is resumed, not reloaded, when it comes back to the front, so it
 * kept running the version it was opened with for days after a deploy. The service worker of a new
 * build does take over (`skipWaiting` + `clients.claim()`), but that changes what is stored for
 * offline, not the code on screen. So:
 *
 * - each time the app comes back to the front, ask the browser to look for a new worker;
 * - once a new one has taken over, reload the next time the app comes back to the front, and only
 *   when nothing would be lost: no sheet open, nothing typed on the page now on screen, no write
 *   waiting for its answer, online.
 *
 * Never on the first install: `clients.claim()` takes over a page that had no worker, which is
 * the same version, not a new one.
 */

type Container = Pick<
  ServiceWorkerContainer,
  "controller" | "addEventListener" | "removeEventListener"
>;
type Registration = Pick<ServiceWorkerRegistration, "update">;

export type AppUpdateEnv = {
  container: Container;
  registration: Registration;
  doc: Document;
  /** Where the app is now, compared with where something was typed. */
  path: () => string;
  online: () => boolean;
  /** A write sent and not answered yet: what to note on the phone depends on its answer. */
  writing: () => boolean;
  reload: () => void;
};

/** Starts watching; returns a function that stops (for tests). */
export function watchForNewVersion(env: AppUpdateEnv): () => void {
  const { container, registration, doc } = env;
  // A page that opened without a worker gets one on its first visit: that isn't a new version.
  let controlled = Boolean(container.controller);
  let newVersion = false;
  let reloading = false;
  // The page something was typed on, until the app moves to another one (which drops the form).
  let typedOn: string | null = null;

  const onControllerChange = () => {
    if (controlled) newVersion = true;
    controlled = true;
  };
  const onTyping = (event: Event) => {
    // A sheet holds its own typing and is checked on its own; the page's fields are what's left.
    if (event.target instanceof Element && event.target.closest('[role="dialog"]')) return;
    typedOn = env.path();
  };

  const safeToReload = () =>
    !doc.querySelector('[role="dialog"]') &&
    typedOn !== env.path() &&
    !env.writing() &&
    env.online();

  const onVisibility = () => {
    if (doc.visibilityState !== "visible" || reloading) return;
    if (newVersion && safeToReload()) {
      reloading = true;
      env.reload();
      return;
    }
    // Offline, or the server between two versions: the next return to the front tries again.
    registration.update().catch(() => undefined);
  };

  container.addEventListener("controllerchange", onControllerChange);
  doc.addEventListener("input", onTyping, true);
  doc.addEventListener("change", onTyping, true);
  doc.addEventListener("visibilitychange", onVisibility);
  return () => {
    container.removeEventListener("controllerchange", onControllerChange);
    doc.removeEventListener("input", onTyping, true);
    doc.removeEventListener("change", onTyping, true);
    doc.removeEventListener("visibilitychange", onVisibility);
  };
}
