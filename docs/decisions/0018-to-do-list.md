# 0018. A to-do list: tasks about no student, one or several, kept on the phone offline too

- Status: Accepted (built in three steps: the server, the screens, offline); a task added on the phone can be edited or deleted until sent: 0020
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
- **Everything else offline goes through a task** (settled with the developer): offline mode is
  reading every screen, taking payments and adding or ticking tasks, nothing more. A change that
  needs a connection (a new student, a departure, a price) is noted as a task in class and done
  at home. A shortcut « Noter pour plus tard » on those disabled actions is in the backlog
  (issue #8).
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
- **Every action offline** (enrolling, departures, prices, corrections): each would need its
  own kept shape, its own conflict rules and its own drill, for actions Aymen rarely does in
  class. A task does the job: noted on the spot, done at home.
- **A second queue for tasks:** one queue (`ardoise.outbox`, new kinds `task` and `tick`) keeps
  one sender, one order and one set of storage rules (unknown entries untouched, damaged text set
  aside, writes blocked) that payments already proved.

## Consequences
- **A resend comes back as stored, without a tick folded in since.** If a create's answer was
  lost and the teacher ticks (or unticks) the task before it goes again, the server returns the
  task as first stored. The phone must then compare: when the returned `done_on` differs from
  its own, it sends the tick to the returned id (`PUT /tasks/{id}/done`), and only then drops the
  entry. A tick on a task still on the phone is folded into its entry even after a try: the
  compare is made against the entry as it stands once the create is answered, so a tick folded
  in while the create was on its way is sent too. Only a change made on the phone after a try
  (`changedAfterTry`) is sent that way: when the answer differs because the task was ticked on
  another device meanwhile, the phone has nothing to say and leaves it.
- **On the phone** (`lib/outbox.ts`): a task is `kind: "task", v: 1` (key, account, text, the
  students with their names, `doneOn`); a tick of a task the server has is `kind: "tick", v: 1`
  (task id, done, day, and the text for the refused list). Only the latest tick per task and
  account is kept. A task created here can't be edited or deleted until it is sent. A tick
  online goes through the queue too when one is already waiting for that task, so an older one
  never arrives last. A tick for a task deleted meanwhile is dropped quietly (404
  `task_not_found`); any other refusal is listed in À faire with its reason until « J'ai
  vérifié ».
- **A student number reused after a delete is accepted for tasks**: unlike payments (0017,
  `student_created_at`), a task names the wrong student at worst, which the teacher sees and
  edits. Students are never deleted in the app anyway.
- **Task ids are never reused** (`AUTOINCREMENT`): a tick queued for a task deleted meanwhile is
  a 404 `task_not_found`, never a tick on a newer task that took its number.
- A key reused for a different task returns the first one: only a phone fault can do that, and
  tasks can be edited, so there is nothing to compare. Accepted.
- A task deleted and then sent again with its key (an answer lost) is created again, as for
  payments.
- The downgrade of migration 0014 drops every task.
- The bottom bar has five tabs; the wider UI rework stays a separate piece of work.
