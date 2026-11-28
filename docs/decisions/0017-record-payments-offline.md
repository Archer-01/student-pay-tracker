# 0017. Payments can be recorded offline, kept on the phone and sent later

- Status: Accepted
- Decided: 2026-11-28 · Recorded: 2026-11-28 · Replaces 0006

## Context
0006 made the app readable offline and left recording payments for a phase 2, "after the
developer checks with the teacher how they actually work offline". The developer did:

- the teacher is offline **in class**, where payments are handed over, and online at home;
- only the teacher records payments; the developer sometimes does it for them, always online;
- the teacher has an iPhone. iOS has no Background Sync, never offers to install a web app
  (it is done by hand from Safari's Share menu, and failed from Brave), and gives an installed
  app its own login and storage, apart from Safari's.

So the teacher needs to take a payment with no signal, and see it reach the server once back
online, without ever wondering whether it was lost or counted twice.

## Decision
**Only recording a payment works offline.** Corrections, deletions, enrolments and the rest stay
online-only, as in 0006.

1. **A resent payment is safe (server).** The phone gives each payment a key (a UUID) and sends
   it with the payment. Sent again with the same key for the same student and month, the server
   answers with the payment it stored, whatever changed since (the student became free, the
   price dropped, the payment was corrected), so a lost answer never turns into a duplicate
   refusal. The key is checked before every rule of the service (the request's own checks, a
   date in the future or a month before the schedule, still come first, as a 422). The same key
   for another student or month is refused (409 `payment_key_mismatch`): it is a fault on the phone, and answering with
   the other payment would make the phone drop this one silently.
2. **A queue on the phone**, in its own storage, not wiped when the read-only copy is cleared
   (sign-in, sign-out, an expired session), tagged with the account that recorded it. Before
   queueing, the phone runs the checks it can on its copy: the price cap, a free student, a month
   already paid or already waiting. While a payment waits for a student and month, the phone
   refuses to delete or correct that month's payment: sent, then deleted to move it to another
   month, it would be recorded again by the next resend (see below).
3. **Sending** when the app opens, comes back to the foreground or goes online (no Background
   Sync on iOS), and only while the account signed in is the one that queued it: student
   numbers repeat between teachers. Each payment carries that account (`account_id`), and the
   server refuses it while another is signed in (another tab, a sign-in during a sending), since
   the phone's view of who is signed in can be behind the cookie. Only an accepted answer (2xx)
   removes a payment from the queue. Refused (400, 404, 409, 422): kept apart and shown on Accueil
   with what was typed, until the teacher has checked it and typed it again if needed. Signed out
   (401), another account, too many requests (429), no answer in time (408), no network or a
   server error (5xx): kept, sent again later. A payment is re-read just before it goes, and
   once tried it can no longer be taken back on the phone alone.
4. **On screen**, with the existing components: how many payments wait to be sent, a queued
   month shown « en attente », and a question before signing out while payments wait (they
   stay on the phone for that account, so a refusal would only trap the teacher). Waiting payments are
   shown apart (« + 300 DH en attente d'envoi »), never counted in Accueil's figures until the
   server has them.

## Rejected
- **Sending without a key and treating "month already paid" as success**: a different payment
  for the same month (recorded online by the developer) would be taken for this one, and the
  phone would drop money the server never saw.
- **Matching a resend on the student alone**: a key reused for November would be answered with
  October's payment, and November would leave the queue unrecorded.
- **Recording every kind of change offline**: corrections and enrolments need the server's rules
  (overrides, free periods, the join date) that the phone's copy can't check; payments are what
  happens in class.
- **A full offline database in the browser** (sync engine): still far more than one user needs,
  as in 0006.

## Consequences
- **A deleted payment, sent again, is recorded again**: deleting it removes its key too. This
  happens when the answer to the first sending was lost and the payment is deleted before the
  resend. On the same phone, step 2 rules it out (no delete while it waits); deleted from
  another device in between, it is accepted as rare. A tombstone of deleted keys would cost a
  table for it.
- **A restored server backup forgets the payments sent since**, and the phone had removed them
  once accepted. So the phone keeps every payment it sent for 30 more days, and « Renvoyer » in
  Réglages sends them again on request, from a list to untick (never by itself: a payment deleted
  on purpose would come back; deleting one on this phone forgets its copy, a correction updates
  it, but one deleted from another device must be unticked by hand). Restoring a backup now has a step 5 in
  `docs/backups.md`.
- **Student numbers can be reused** after a delete (the admin CLI). Each payment carries when its
  student was created, and the server refuses it when that differs (409
  `payment_student_changed`), rather than recording it on whoever took the number.
- **Online, a payment is kept on the phone before it is sent**, and removed once accepted or
  refused in the form: iOS may kill the app mid-request, and the payment must then be on the
  phone, never nowhere.
- A month always falls in the same cycle (overrides only move a due date forward within the
  schedule, and the join date is locked once a payment exists, 0015), so the mismatch refusal
  only catches a fault on the phone.
- A payment dated just after midnight in Morocco is a day ahead of a server on UTC: the server
  accepts a paid date up to tomorrow on its own clock (`latest_paid_date`), so it is never
  refused for that.
- **The queue lives as long as the phone keeps the app's storage.** Safari can clear a site's
  data after days unvisited; an app on the home screen keeps it. The teacher was shown how to
  install it, and the app asks the browser to keep its storage (`navigator.storage.persist()`).
- `crypto.randomUUID` needs a secure context (HTTPS or localhost); the phone needs a fallback for
  a plain `http://` address on a local network, used only in development.
- Each step ships and is tested on its own; this record's status says how far it got.
