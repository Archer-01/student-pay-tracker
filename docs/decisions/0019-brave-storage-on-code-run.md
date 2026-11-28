# 0019. No custom domain for now: Brave can't protect Ardoise's storage, and that is accepted

- Status: Accepted
- Decided: 2026-11-28 · Recorded: 2026-11-28

## Context
Payments and tasks kept offline (0017, 0018) live in the browser's storage until sent. A
browser that "protects" a site's storage (`navigator.storage.persist()`) won't clear it when the
device runs short of space. Réglages › Hors ligne flagged « Stockage non protégé » in Brave on
Android, while Chrome on the same phone protects it. The developer prefers Brave, and Aymen had
it on his Android tablet.

Why, from Chromium's code (`persistent_storage_permission_context.cc`,
`important_sites_util.cc`), which Brave doesn't change: Chromium never asks the user; it grants
when the site is an installed app (a WebAPK, which on Android only Chrome can make: Google keeps
its minting service to itself, so Brave makes a plain shortcut), or when the site ranks among the
ten "important" ones (engagement, notifications, bookmarks, home screen). The ranking is by
registrable domain, and Northflank put `*.code.run` on the Public Suffix List, so Ardoise's
address has none: it is skipped, whatever its engagement (50 here), notifications or bookmark.
Shields off changes nothing. Brave reports the permission as `prompt` and always answers no.

## Decision
- **Stay on the `.code.run` address**: no domain to pay for yet (as 0003 assumed).
- **Aymen uses Ardoise in Chrome** on his tablet, where the storage is protected (the
  developer tells him).
- **In Brave, Réglages says it as a fact, not a fault**: a grey « Stockage non protégé par
  Brave » line in the details, never the summary, and no « Protéger les données d'Ardoise »
  button (it can't succeed there). Other browsers keep the warning and the button.

## Rejected
- **A custom domain** (about 10 EUR a year): it would let Brave rank Ardoise and protect it. Not
  worth it for the developer's own phone; the fix to reach for if Brave ever matters for a
  teacher. Moving the address is a new origin: everything kept on the phone (waiting payments
  and tasks, the stored copy, the sign-in) stays with the old one, so send it all first.
- **Asking from a tap, granting notifications, bookmarking, Shields off**: tried on the
  developer's phone; none can work, for the reason above.
- **A native wrapper** (0003's Capacitor option) just for this: a lot of work for a rare risk.

## Consequences
- In Brave, a payment kept offline can be lost if the device runs out of space before it is
  sent (rare: only under real storage pressure, least-used sites first). Brave's own clearing
  options (« Clear data on exit », « Shred », « Forget me when I close this site ») wipe it in
  any browser setting: keep them off.
- Revisit if a teacher must use Brave (or another Chromium browser that can't install
  WebAPKs), if hosting moves to a domain of our own, or if Google opens WebAPKs to other
  browsers.
