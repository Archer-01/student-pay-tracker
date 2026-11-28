# 0018. A to-do list: tasks about no student, one or several, kept on the phone offline too

- Status: Accepted, being built (steps 1–2 of 3 done: the server, the screens)
- Decided: 2026-11-28 · Recorded: 2026-11-28

## Context
Aymen keeps things to do about his students in his head or on paper: « vérifier le paiement
avec le propriétaire », « demander le bon numéro ». Some are about one student, some about
several, some about none (issue #3). He often notices them in class, where there is no signal.

## Decision
- **A task** is a short text (at most 500 characters), done or not, with the day it was done.
  It is about no student, one, or several (`task_student`). No due date for now.
- **Where:** a fifth tab « À faire » (the bottom bar's usual maximum), the student's page for
  their own tasks, and a count on Accueil. The phone reads one list (`GET /tasks`) and filters
  it, so every screen works offline from one stored copy.
- **Offline:** adding and ticking work without a connection, kept on the phone and sent later,
  like payments (0017): only for the account that made them (`account_id`, refused with a 409
  under another), only a 2xx removes them, refusals shown. A task created offline carries a key,
  so sent twice it is created once, and can carry its tick (`done_on`), since it has no id to
  tick yet. Editing and deleting stay online only.
- **Ticking** says "done on this day" or "not done", the day being the phone's (up to tomorrow,
  for a server on UTC just after midnight). Sent twice it changes nothing more. **The last change
  to reach the server wins**: a task ticked offline in class and unticked meanwhile from a
  computer ends as the phone's tick when it arrives. Accepted with the developer: it is a
  to-do list.
- **Done tasks stay**, listed apart with their date, until deleted.
- **A task is a reminder only**: it never touches payments, drift, prices or groups, and never
  appears on a PDF (those go to parents).

## Rejected
- **A task about at most one student:** a check of several students' payments with the owner
  would be written once per student.
- **Tasks on Accueil and the student page only, no tab:** fine for a few, but the developer wants
  the list one tap away.
- **A per-student read (`GET /tasks?student_id=`):** each student page would need its own
  stored copy, blank offline until the warmup copied it (the Élèves search lesson).
- **Due dates:** not asked for yet; easy to add as a nullable column.
- **Merging concurrent changes:** a to-do list doesn't need it.

## Consequences
- **A resend comes back as stored, without a tick folded in since.** If a create's answer was
  lost and the teacher ticks (or unticks) the task before it goes again, the server returns the
  task as first stored. The phone must then compare: when the returned `done_on` differs from
  its own, it sends the tick to the returned id (`PUT /tasks/{id}/done`), and only then drops the
  entry. Never fold a tick into a create that was already tried.
- **Task ids are never reused** (`AUTOINCREMENT`): a tick queued for a task deleted meanwhile is
  a 404 `task_not_found`, never a tick on a newer task that took its number.
- A key reused for a different task returns the first one: only a phone fault can do that, and
  tasks can be edited, so there is nothing to compare. Accepted.
- A task deleted and then sent again with its key (an answer lost) is created again, as for
  payments.
- The downgrade of migration 0014 drops every task.
- The bottom bar has five tabs; the wider UI rework stays a separate piece of work.
