# 0022. Bilan › Année follows the school year, September to August

- Status: Accepted, not built (slice 4 of the UI rework, 0021)
- Decided: 2026-11-29 · Recorded: 2026-11-29

## Context
Bilan › Année (`GET /reports/annual?year=`, its PDF, `AnnualReport.tsx`) showed a calendar year,
January to December, while Bilan › Mois, the student page and the month tiles all show the school
year (« Année 2026–2027 », September to August). In late November the annual view showed 2026
with December at « 0 paiement » and the summer before the school year began; the year the teacher
thinks in was split across two pages. The code chose the calendar year on purpose, but no record
said why, and the developer chose the school year when asked.

## Decision
- The annual report covers one school year, September of one year to August of the next, named
  « 2026–2027 » like the rest of the app, with arrows between school years.
- Months are still counted by paid date, as today; only the window moves.

## Rejected
- **Keeping the calendar year:** no reason was recorded, and nothing (taxes, the school's owner)
  was named that needs it.
- **Offering both:** a second switch on a screen read on a phone, for a need nobody has.

## Consequences
- The API, the PDF and the screen change together: the route's parameter becomes the school
  year's first calendar year (or its start date), named so a caller can't mistake it for the old
  meaning; `npm run gen:api` and `endpoints.test.ts` follow, and `lib/offlineWarmup.ts` warms
  the new address.
- The school-year boundaries come from one place (the frontend's `schoolYear.ts` has them; the
  backend needs the same rule, tested on both sides of 1 September).
- Old annual PDFs sent before the change covered calendar years; nothing reads them back.
