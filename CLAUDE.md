# CLAUDE.md — Ardoise

Ardoise tracks tuition payments and lateness ("drift") for one tutoring teacher, who uses it on
an iPhone between classes, in French. It is in production (one Docker image on Northflank's free
tier) with **real student data**. Two apps in one repo:

- `backend/`: FastAPI + SQLite, one database file per teacher. Rules in `backend/CLAUDE.md`.
- `frontend/`: React PWA, installable, readable offline. Rules in `frontend/CLAUDE.md`; what each
  screen does in `frontend/docs/screens.md`.
- The API contract is the OpenAPI schema: `ardoise openapi` prints it, `npm run gen:api` turns it
  into the frontend's types, and CI fails when they differ.
- `docs/backups.md`: the nightly encrypted backup to Google Drive, how to set it up and
  restore.
- `docs/offline-drill.md`: the checklist to run on a real phone after a deploy that touches
  offline mode, before trusting it in class.
- `docs/decisions/`: why things are the way they are (one database per teacher, current
  pricing, a PWA, read-only offline, free students, backups…). **Read the relevant record
  before changing what it covers.**

## Commands

```bash
just check                     # everything CI runs, both apps: run it before calling work done
cd backend && just test        # backend tests, ~5 s (just cov for coverage, just lint)
cd frontend && npm test        # frontend tests, ~5 s (npm run test:coverage, npx tsc -b, npm run lint)
cd frontend && npm run gen:api # after any backend schema change; CI fails on a stale schema.d.ts
```

## Hard rules

- **Never stage a database, a backup, or anything in `backend/local-prod/`**: they hold real
  students' names and phone numbers. They are gitignored, and `.claude/hooks/guard-bash.sh`
  refuses to stage them.
- **Ports 8000 and 5173 are the developer's own servers**: never stop or restart them. Run
  scratch servers on other ports (backend 8001, Vite 5174+) and stop them by PID.
- **Commit only when asked; the developer pushes.** One commit per coherent change, with a
  message that says why.
- **Every user-facing string exists in French and English**, with French typography (U+00A0
  before `: ; ? !`). Both apps have tests enforcing it.
- **Money is a decimal string end to end**; drift, recorded payments and `join_date` follow the
  invariants in `backend/CLAUDE.md`.

## Changing things

- **An API change** goes service → schema and route → `npm run gen:api` → `types.ts` →
  `endpoints.ts` + `endpoints.test.ts` → the screen and `lib/offlineWarmup.ts` (skill
  `api-change`).
- **A schema change** is an Alembic migration (skill `new-migration`), checked up, down and
  against the models.
- **New text** goes into both languages at once (skill `add-i18n-keys`).
- **Docs move with the code**: the area's CLAUDE.md for rules, `frontend/docs/screens.md` for
  screen behaviour, `backend/README.md` for what shipped. A new invariant belongs in
  `backend/CLAUDE.md` (or a skill), not only in a commit message, or the next session breaks it.
- **A decision gets a record** in `docs/decisions/` whenever it's settled, whether in the code,
  with the developer, with the teacher, or by a skill or agent's recommendation being accepted:
  a choice that isn't obvious from the code, or that rejects an option that will look tempting.
  A changed decision gets a new record that replaces the old one (see its README).
- **Parallel agents** each own distinct files, scratch folders and ports (skill
  `parallel-agents`).

## Before calling it done

The skills and agents exist to be used. **Load the skill** (Skill tool) rather than working from
memory of it, and **run the agent** before asking to commit:

| The change… | Use |
|---|---|
| crosses backend and frontend (route, schema field, error code) | skill `api-change`, loaded at the start |
| changes a model | skill `new-migration` |
| touches drift, `schedule.py` or the ledger | skill `drift-invariants` |
| adds or changes user-facing text | skill `add-i18n-keys`, then agent `fr-copy-reviewer` on the new strings |
| touches money, payments, pricing, drift, the school share, debts or the data files | agent `domain-reviewer` on the diff |
| adds or reworks a screen | skill `ardoise-demo` to look at it, then agent `mobile-ux-checker` |
| settles a choice | a record in `docs/decisions/` |

Then `just check`. Say in the report which of these ran, and what they found; a reviewer's
findings are checked before they are fixed or dismissed.

## Harness

`.claude/settings.json` wires the hooks (`guard-bash.sh` before Bash, `format-python.sh` after
edits); shared skills live in `.claude/skills/`. To see a change in the running app, or take
phone/desktop screenshots, use the `ardoise-demo` skill (demo data on scratch ports). Review
agents live in `.claude/agents/` (`domain-reviewer`, `fr-copy-reviewer`, `mobile-ux-checker`).
CI is `.github/workflows/ci.yml`, one job per app, then a `deploy` job that ships `main` to
Northflank once both pass and waits until it is live (decision 0016,
`.github/scripts/deploy-northflank.sh`). The repo is public, so that job prints nothing but
picked-out fields: never a whole Northflank answer, the app's address or any log.
`.pre-commit-config.yaml` is an optional local gate with the same tools.
