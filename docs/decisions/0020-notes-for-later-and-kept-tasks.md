# 0020. Offline, the student's menu offers « Noter pour plus tard », and a task added on the phone can be changed until it is sent

- Status: Accepted (adding a student gets the same note: 0028)
- Decided: 2026-11-29 · Recorded: 2026-11-29

## Context
Offline, Ardoise reads everything, takes payments and adds or ticks tasks (0017, 0018); every
other action is greyed out. In class, a greyed-out « Marquer comme parti » left the teacher stuck
with nothing to tap, although noting it as a task already worked from the student's page, with an
empty text to type between two students (issue #8). And a task typed in class couldn't be opened
again until sent, not even to fix a typo, because 0018 kept editing and deleting online only.
Both were looked at on phone screenshots from a throwaway prototype before deciding.

## Decision
- **The student's « ⋯ » menu, offline**: each of its four actions (edit the details, mark as left
  or returned, change the payment day, the PDF) stays tappable, says « Hors ligne · noter pour
  plus tard » with a « + », and opens a new task about the student, worded after the action
  (« Marquer comme parti », « Réinscrire », « Télécharger l'historique (PDF) »; « Modifier la
  fiche : » and « Changer le jour de paiement : » to complete, the caret at the end). The student
  is attached to the task, which shows their name under the text in À faire, so the text doesn't
  repeat it: French « de » doesn't elide before a name (« de Amine ») and « parti » would sit
  next to a girl's name. The text can be changed before adding. Online, the menu is unchanged.
- **Only that menu**, for now. Other places that switch actions off offline (adding a student, a
  payment's correction, the price button, Niveaux et groupes, packs, the school share) don't get
  it; « + Ajouter une tâche » on the student's page and « Nouvelle tâche » in À faire cover them.
- **A task added on the phone and never tried is the phone's alone**: it can be edited or
  deleted offline, by rewriting or removing its entry in the queue. The server has never seen
  it, so there is nothing to reconcile: no new kind in `ardoise.outbox`, no API change.
- **Once a sending was tried** (`attempted`), it stays as it is until the server has it, as
  before: the server may hold it as first sent. If its sending starts while its sheet is open,
  saving or deleting says it is being sent, and changes nothing.
- **No try while the phone says it has no network**: the queue no longer sends when the app
  comes back on screen if `navigator.onLine` is false and reads have failed (the app isn't
  live); a read that just succeeded still wins, since `onLine` can be wrong and a payment must
  not wait for a relaunch. A task added while `onLine` is false is kept untried even before a
  read has failed. Otherwise, in airplane mode,
  the first unlock or switch back from WhatsApp tried the task, which failed and closed the edit
  window for the rest of class (found by the domain review). Payments gain the same: one taken
  offline stays cancellable from its confirmation.
- Replaces 0018's « editing and deleting stay online only » for those tasks only; tasks the
  server has are still edited and deleted online only.

## Rejected
- **One « Noter pour plus tard » row in the menu, with an empty task** (shown as option B): the
  smallest, but it adds nothing over the student page's « + Ajouter une tâche » except being
  easier to find, and leaves the typing for class, where time is shortest. The worded version
  costs the same code in the same one place, plus one string pair per action.
- **The worded note everywhere an action is off offline**: each place is its own wiring and
  strings, for actions rarely done in class. Worth adding one at a time if the teacher asks
  (adding a student is the likeliest).
- **Editing and deleting tasks the server has, offline**: two new kinds in the queue (an edit, a
  delete), an `account_id` on update and delete, rules for how they meet ticks and each other, and
  a refused list for them, all in the queue that carries payments, for something rare in class
  (a task is ticked there, and ticking already works). Revisit if the teacher wants to tidy his
  list without a connection.
- **Folding an edit into a task already tried**, as ticks are (`changedAfterTry`): the create's
  answer would have to be compared on text and students too, and a PUT sent for a difference.
  The window is short (a sending in flight, or a server down); waiting is simpler.

## Consequences
- Rows whose label already reads as a task use it as the text; the two to complete have their
  own strings (`detail.noteLater.edit`, `.override`). A new action in the menu uses its label, or
  gets a string if it needs completing.
- With a signal but no internet (`navigator.onLine` true), a try still happens and fails, and the
  task can no longer be changed until sent: the phone can't tell that case apart.
- **Two tabs** (or the installed app and a browser tab) on one phone: localStorage has no lock,
  so a sending in one tab can, in a narrow window, send a task as first typed after the other
  tab edited or deleted it, as `cancelQueued` already can for a payment. Accepted: the teacher
  uses the installed app, and the worst case is a task to edit or delete again.
- A task deleted on the phone is remembered in memory for this tab (`wasTakenBack`), so the list
  doesn't take it for one just sent and keep it on screen until read again.
- `docs/offline-drill.md` scenario 10 covers both.
- The UI rework (#7) may move these rows elsewhere; they live in `MoreActions`, one place. Two
  things seen on the phone are left to it: with the keyboard up, the sheet's main button can fall
  below the fold; and after a quick add then delete, the add's « Tâche gardée sur le téléphone »
  toast can still be showing.
