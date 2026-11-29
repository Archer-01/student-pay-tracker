# 0023. A student's note becomes a task: notes are removed, each one turned into a task about its student

- Status: Accepted
- Decided: 2026-11-29 · Recorded: 2026-11-29

## Context
A student had a private note (migration 0009), shown on their page and editable in its own sheet
and in « Modifier la fiche ». Since the to-do list (0018), a task can be about one student and
shows on their page too, so the student page carried two blocks for nearly the same thing.

The developer asked to remove notes. Before deciding how, the notes were read from a fresh copy
of the nightly backup (2026-11-29): the teacher had written 8, and every one was something to
do, not information (ask for a phone number, check a join date, check with someone whether a
month was paid). The developer's test account had one note that was information (« Paie
toujours le samedi, en espèces »).

## Decision
- **Notes are removed** from the app (student page, its sheet, « Modifier la fiche ») and the API
  (`note` is gone from the student schemas). What the teacher wants to remember about a student
  is a task about them.
- **Migration 0015 turns each non-blank note into a task** about its student, text exactly as
  written (trimmed), not done, then drops `student.note` with a plain `DROP COLUMN` (a rebuild of
  `student` would lose its inline ON DELETE rules). No script, no CLI writing teacher data
  (0010), nothing typed by hand.
- **A copy of the notes as they were**, with each student's number, name, status and group, is
  kept outside git in `backend/local-prod/notes-2026-11-29.md`, as a backup and a checklist.
- **A transition for installed apps not yet reloaded**: `StudentUpdate` drops an empty `note` key
  (the old edit form sends null) instead of refusing it as an unknown field, so an old app's
  other changes save; a typed note is refused (422), so the old sheet shows an error rather than
  closing on a text that was thrown away. The migration is safe to run again after a failure (no
  second copy of a task).

## Rejected
- **Keeping notes beside tasks:** two blocks for one need on the student page; the teacher used
  notes as tasks anyway.
- **Dropping the column without converting:** would have lost the 8 notes.
- **Recreating the tasks with a script through the `ardoise` CLI, or by hand:** the CLI writes no
  teacher data by design (0010), and the migration does the same on deploy with nothing to type.
- **A « Note : » prefix on the converted tasks:** they already read as things to do.

## Consequences
- Information that isn't a to-do (« paie le samedi ») has no field of its own any more; it can be
  a task left unticked, or the price's « Motif » for an arrangement about money. Revisit if the
  teacher misses it.
- The downgrade is lossy: it brings back an empty `note` column and leaves the tasks.
- The legacy `note` key in `StudentUpdate` can go once no installed app can still send it (after
  a reload of every installed app).
- Tasks inherit the note's rule: private, never on a PDF (0018 already says so).
