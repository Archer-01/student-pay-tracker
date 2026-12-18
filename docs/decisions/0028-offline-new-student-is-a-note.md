# 0028. Offline, « + Élève » opens a task « Inscrire un élève : »; enrolling a student offline is not built

- Status: Accepted (adds adding a student to 0020's « noter pour plus tard »; issue #23 left open, not planned)
- Decided: 2026-12-18, with the developer (issue #23) · Recorded: 2026-12-18

## Context
Offline, Ardoise takes payments and adds or ticks tasks (0017, 0018, 0020); « Ajouter un élève »
was greyed out. A new student turning up in class can't be enrolled, and so can't pay on the
spot, since a payment needs the student to exist. 0017 left enrolment online-only because the
phone can't check the server's rules; 0020 gave the student's « ⋯ » menu a worded note instead
and named adding a student as the likeliest next place.

Issue #23 would have kept the enrolment on the phone and sent it later. That is the largest
ticket of the mobile review: a resend key on `POST /students` and a migration; a new kind in the
queue that carries payments; a payment that waits for a student the server doesn't have, and
gets the real id from the sender; refusals after the fact; edit and delete before sending; the
former-student warning from the stored copy; a domain review of all of it. The first version
would have been payments for a kept student's first month only (cycle 0, the month of the join
date, so the phone needs no schedule), with tasks about a kept student and the student's page
left out.

The developer's view: the teacher already gets « noter pour plus tard » for what can't be done
offline, and often doesn't follow it up (tired at the end of class); making him take his own
work seriously is not Ardoise's problem, and the app shouldn't grow a large mechanism to make up
for it.

## Decision
Offline, « + Élève » in Élèves' header stays where it is and is tappable (nothing moves). It
opens a new task already worded « Inscrire un élève : » (the caret at the end, the name and number
typed after it), kept on the phone like any task and sent with the queue. Online it is the link
to the enrolment form, unchanged. The student is enrolled online afterwards, from that task.

Enrolling offline (#23) is **not built**, and the issue stays open with the design above as its
starting point.

## Rejected
- **Enrolling offline now** (#23): too large for a case the teacher may handle by noting it, and
  the part that matters most (a payment for a student the server doesn't know) touches money.
- **Leaving the button greyed out**: 0020 already took the view that a greyed-out button leaves
  the teacher with nothing to tap in class.
- **A task about a kept student, or a page for one**: only needed if #23 is built.

## Consequences
- **No payment from a student enrolled in class**, until they are enrolled online. If new
  students often pay on the spot with no signal, revisit #23: the order of work there is the
  server key and its migration, the queue kind and showing the kept student, then payments for
  it (needs `domain-reviewer`).
- The note holds whatever was typed; nothing checks it, and nothing reminds him to do it beyond
  À faire and the count on Accueil.
