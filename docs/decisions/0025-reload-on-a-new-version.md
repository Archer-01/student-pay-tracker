# 0025. The installed app moves to a new version by itself, the next time it comes back to the front

- Status: Accepted
- Decided: 2026-12-03, with the developer (issue #12) · Recorded: 2026-12-03

## Context
After the 0a84841 deploy, the app installed on a real iPhone kept the old version: pulling
down, or signing out and in again, changed nothing; Android picked it up. Two causes:

- **An installed app on iOS is resumed, not reloaded**, when it comes back to the front, so the
  code in memory keeps running. In standalone mode there is no reload button or pull-to-refresh,
  and signing out changes screens without loading the page again. Only a fresh start (swiped
  away, or killed by iOS) loads the new `index.html`. The new service worker did install and
  take over (`skipWaiting` + `clients.claim()`), but that only changes what is stored for
  offline, not the code on screen.
- **Even a fresh start could get the old page**: the server sent `index.html` and `sw.js`
  without `Cache-Control`, so the browser could reuse its stored copy without asking. That old
  `index.html` named the old build's `/assets/`, still stored, and the old version opened without
  an error. The worker's install had the same flaw: `cache.addAll` went through that stored copy,
  so a new build's offline cache could hold an old `/` naming files `activate` had just deleted.

The teacher could run an old version for days without knowing it: a fix wouldn't reach them, and
a change needing both sides to match would break.

## Decision
- **The server** sends `Cache-Control: no-cache` with every file the app's fallback route
  returns (`index.html`, `sw.js`, the manifest, icons): the browser asks each time. The hashed
  `/assets/` files change name with every build and keep the default caching.
- **The worker** fills its cache with `cache: "reload"`: always from the server. A page load
  the server answers with its own error (5xx: the container restarting during the next deploy)
  opens the stored app, as reads already did, not the platform's error page: an app reloading
  itself at that moment would otherwise be stuck on it, with no reload button.
- **The app** (`lib/appUpdate.ts`) asks the browser to look for a new worker each time it comes
  back to the front. Once a new one has taken over, it **reloads the next time it comes back to
  the front**, and only when nothing would be lost:
  - no sheet or menu is open (`[role="dialog"]`): a half-typed payment or task stays;
  - nothing was typed on the page now on screen (an `input` or `change` outside a sheet, since
    the app last moved to another page): the enrol or edit form stays;
  - no write is waiting for its answer (`writesPending()` in `api/client.ts`): an online tick is
    kept on the phone only if its sending fails, and « Annuler » on a payment forgets its sent
    copy only once the server deleted it, so a reload in between would drop either;
  - the phone is online.
  Otherwise it waits for a later return to the front. Never on the first install, when the
  worker takes over a page that had none (the same version); never twice.

## Rejected
- **A « Nouvelle version disponible » button** (option B in the issue): nothing is ever lost,
  but it needs a tap the teacher may put off for days, which is the problem being fixed, and new
  text in both languages.
- **Reloading as soon as the new worker takes over**: the teacher would see the screen reload
  under their finger, mid-task. Coming back to the front is a moment they are not in the middle
  of anything on screen.
- **Holding back while payments or tasks wait in the queue**: they are kept on the phone before
  each try (decision 0017), so a reload is the same as iOS killing the app mid-send, which the
  queue already survives. That isn't true of a write sent straight away (an online tick, an
  « Annuler »): those hold the reload until their answer is in (above).
- **The server's header alone**: it fixes a fresh start, not an app resumed from memory, which
  is how the teacher opens it between classes.

## Consequences
- A deploy reaches the teacher's phone at the second return to the front after it: the first
  finds the new worker, the next reloads (step 9 of `docs/offline-drill.md`).
- Something typed on a page and left there holds the update back until the app moves to
  another page. Rare, and only a delay.
- Opened fresh just after a deploy, the app already runs the new page under the old worker; the
  new worker then takes over and the app reloads once more, for nothing. Harmless.
- A write whose request never settles holds the update back until the next fresh start.
- A new kind of overlay that holds typing must use `role="dialog"` (as `Modal` and `ActionMenu`
  do), or a reload could close it.
- Revisit if the teacher sees a reload at a bad moment, or if a new version must be forced
  (a change the old app would break): that needs the server to tell the app, which this doesn't.
