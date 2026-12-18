# Decisions

Short records of choices that someone, or an agent, could otherwise "fix" by mistake: why it is
this way, what was rejected, and when to think again. The rules themselves live in the
CLAUDE.md files; these hold the reasons.

**Before changing anything a record covers, read it.** To change a decision, don't edit the old
record: write a new one, mark the old one `Replaced by NNNN`, and update the index.

**Write one** when a choice is non-obvious from the code, or was settled in a conversation (with
the developer or with the teacher), or rejects an option that will look tempting later. Not for
every change: a commit message is enough for those.

## Index

| # | Decision | Status |
|---|---|---|
| [0001](0001-one-database-per-teacher.md) | One SQLite file per teacher, not an `owner_id` column | Accepted |
| [0002](0002-current-pricing.md) | Prices are current, not historical | Accepted |
| [0003](0003-web-app-not-native.md) | A web app (PWA), not a native app, for now | Accepted |
| [0004](0004-northflank-single-copy.md) | Northflank holds the only copy of the data; backups come later | Replaced by 0012 |
| [0005](0005-session-cookie-no-csrf.md) | A session cookie, and no CSRF token | Accepted |
| [0006](0006-offline-read-only-first.md) | Offline is read-only first; recording payments offline comes next | Replaced by 0017 |
| [0007](0007-zero-payments.md) | A 0 DH payment is allowed on purpose | Replaced by 0011 |
| [0008](0008-cli-rework-pending.md) | The CLI will be reworked; its known bugs wait for it | Replaced by 0010 |
| [0009](0009-leavers-debt-is-a-warning.md) | A leaver's debt is a warning, never a block | Accepted |
| [0010](0010-cli-is-an-admin-tool.md) | The CLI is an admin tool, not a second app | Accepted |
| [0011](0011-free-students.md) | A student can be free on purpose | Accepted |
| [0012](0012-nightly-encrypted-backup-to-drive.md) | A nightly encrypted backup, sent to the developer's Google Drive | Accepted (retention: 0013) |
| [0013](0013-keep-every-backup-a-year.md) | Every backup copy is kept for a year | Accepted |
| [0014](0014-free-months-stay-free.md) | Months that were free stay free, and a free student pays nothing | Accepted |
| [0015](0015-correcting-a-join-date.md) | A mistyped join date can be corrected, until something depends on it | Accepted |
| [0016](0016-deploy-from-github-actions.md) | GitHub Actions deploys main, after the tests, and waits until it is live | Accepted |
| [0017](0017-record-payments-offline.md) | Payments can be recorded offline, kept on the phone and sent later | Accepted |
| [0018](0018-to-do-list.md) | A to-do list: tasks about no student, one or several, kept on the phone offline too | Accepted (editing a task kept on the phone: 0020) |
| [0019](0019-brave-storage-on-code-run.md) | No custom domain for now: Brave can't protect Ardoise's storage, and that is accepted | Accepted |
| [0020](0020-notes-for-later-and-kept-tasks.md) | Offline, the student's menu offers « Noter pour plus tard », and a task added on the phone can be changed until it is sent | Accepted (adding a student: 0028) |
| [0021](0021-ui-rework.md) | The UI rework (#7): questions in a pinned bar, a menu under « ⋯ », Accueil leads with who to chase, two columns on a computer | Accepted |
| [0022](0022-annual-report-on-the-school-year.md) | Bilan › Année follows the school year, September to August | Accepted |
| [0023](0023-notes-become-tasks.md) | A student's note becomes a task: notes are removed, each one turned into a task about its student | Accepted |
| [0024](0024-sheets-dont-open-the-keyboard.md) | On a phone or a tablet, a sheet opens without the keyboard, unless it is for typing | Accepted (the payment sheet's search: 0026) |
| [0025](0025-reload-on-a-new-version.md) | The installed app moves to a new version by itself, the next time it comes back to the front | Accepted |
| [0026](0026-payment-sheet-opens-on-the-list.md) | The payment sheet opens on the student list with no keyboard; search and group filter are on demand | Accepted |
| [0027](0027-students-filters-behind-one-button.md) | Élèves: the search is behind a magnifier, and every filter but « Tous » and « Impayés » is behind « Filtrer » | Accepted |
| [0028](0028-offline-new-student-is-a-note.md) | Offline, « + Élève » opens a task « Inscrire un élève : »; enrolling offline (#23) is not built | Accepted |

## Template

```markdown
# NNNN. <The decision, as a sentence>

- Status: Accepted | Accepted, not built | Replaced by NNNN
- Decided: <date or period> · Recorded: <date>

## Context
What made a choice necessary; the constraints (one teacher, a phone, a free tier…).

## Decision
What was chosen, in a few lines.

## Rejected
The alternatives considered, each with why not.

## Consequences
What this costs or rules out, what to watch, and when to revisit.
```
