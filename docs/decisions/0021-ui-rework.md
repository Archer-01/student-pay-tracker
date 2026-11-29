# 0021. The UI rework (#7): questions in a pinned bar, a menu under « ⋯ », Accueil leads with who to chase, two columns on a computer

- Status: Accepted (built in slices 0 to 4, 2026-11-29)
- Decided: 2026-11-29 · Recorded: 2026-11-29

## Context
Tasks, offline mode, groups, the school share and « Noter pour plus tard » arrived after the last
UI pass, each fitted into the screens as it came. The developer named three problems: questions
before a save that appear out of sight on a phone, the « ⋯ » menu on a computer, and an Accueil
that takes too much scrolling. Two audits of every screen (phone 390 px and computer 1280 px,
light and dark, offline included) confirmed them and found more. The developer chose from an
options page with screenshots and mockups.

Measured then: on a phone the answers to « Tarif convenu à 0 DH » (enrolling, editing) and to
« Se déconnecter » with payments waiting sat behind the tab bar or below the sheet; desktop
dialogs ran 13 to 21 px past an 800 px window (`sm:pt-20` with `max-h-[92vh]`); sheets ended in
three different button layouts; Accueil could show eleven blocks, with « À relancer » 1.6 to 2.3
screens down; « À relancer » listed up-to-date students with a green « À jour » pill (anyone with
`cumulative_drift > 0`); every computer page was the phone column stretched to about 870 px,
with smaller text than on the phone.

## Decision
- **Questions and main buttons (D1, option B):** every sheet and long form gets a bar pinned to
  its bottom, above the tab bar and the keyboard, holding the main button. A question before a
  save takes the bar's place, so it shows where the thumb tapped. One layout everywhere: main
  button full width, « Annuler » (or « Non, revenir » in a question) as text under it. Questions
  are answered « Oui, <verbe> » / « Non, revenir ». The rule « a question goes in the page, never
  `window.confirm` » stands: the bar is in the page.
- **The student's actions (D2, option A):** on a computer « ⋯ » opens a small menu anchored under
  it; on a phone it stays a bottom sheet. Offline, « Hors ligne · noter pour plus tard » is said
  once at the top of the menu, not on every row.
- **Accueil (D3, option A):** the month's figures shrink to one line (the detail stays in
  Bilan › Mois); the pay button; one « À traiter » line gathering tasks, « À vérifier » and
  today's payments, opening on a tap; then « À relancer », above the fold; « Cette semaine » and
  former students fold into one line each, with a count. The payments kept on the phone stay
  unfolded, above « À traiter » (decided while building): refused ones need the teacher, and
  waiting ones warn after two days that the app must be opened with a connection, which must
  never be a tap away. Totals (« Impayés aujourd'hui », « Partis sans régler ») stay red; a
  student's own pill follows the month count.
- **« À relancer » lists only students who owe money** (D3 sub-question): one who pays late but
  owes nothing is no longer in it. A server change: `dashboard_service` stops adding students
  with `cumulative_drift > 0` and nothing owed. Lateness stays visible in Élèves › Ponctualité
  and on the student page.
- **A computer (D4, option A):** Accueil, the student page and Bilan get two columns from about
  1100 px; forms and Réglages stay one column, about 640 px wide; text is the phone's 17 px.
  As built: from Tailwind's `xl` (a 1280 px window); among Bilan's tabs only Mois has two
  columns, inside the list width every tab keeps (so the title and tabs don't move from tab to
  tab, and Année's and Partis's lists don't stretch); text was already 17 px at every width.
- **Consistency fixes, all eighteen from the audits**: one sheet-button layout and one question
  wording; the add button in the header of every list (no floating button over a row's pill);
  the same debt in the same colour everywhere (amber one month, red two or more); groups written
  « 2BAC — Groupe A » everywhere; Bilan tabs with one header and no gap; one empty-state look;
  « ‹ » going back where the teacher came from; the note and tasks as one block on the student
  page; dialogs that fit a computer window; offline actions greyed out, never hidden; theme
  colours only; destructive actions red and asked first; former students out of the group page
  and « Déplacer des élèves »; Réglages › Hors ligne speaking to the device it's on (Safari's
  steps only in Safari); grey fact lines that don't cut the key fact; 44 px targets (the
  « Redoublant » box, the search field); the same text size on a computer.
- **Bugs fixed first, apart from the rework**: the payment sheet's raw « Internal Server Error »;
  deleting a group through `window.confirm`, offered for a group that still has students;
  deleting or removing a pack with no question; a former student who still owes reading as a
  current one at the top of their page.

## Rejected
- **D1 A, the question as its own small sheet over everything:** the clearest for one question,
  but it would have changed the in-page rule, left the keyboard hiding sheets' main buttons
  (found in #8's check), and kept three button layouts. **D1 C, scrolling to the question:**
  smallest, but fixes only the first symptom.
- **D2 B, the common actions as buttons in the header on a computer** (recommended on the page):
  the developer preferred keeping one menu, closer to #7's own title (« context menus »).
  **D2 C, a side column with every action:** needs two columns and duplicates the phone's menu
  as a second design.
- **D3 B, every block folded:** one screen tall, but a tap more for the list used most.
  **D3 C, no figures on Accueil:** blurs Accueil and À faire, and the month's total is checked
  daily.
- **Keeping late payers in « À relancer »** with a « Souvent tard » pill or in a folded line of
  their own: « relancer » is about money owed; lateness has its own place.
- **D4 B, the student list beside the student page on Élèves:** the most work, for a computer
  that is the secondary device. **D4 C, one narrower column:** gains nothing in what fits.

## Consequences
- **Built in slices**, each deployed and tried on a phone before the next:
  0. the four bugs above;
  1. the pinned bar and questions (D1), with the button layout, wording, desktop dialog height
     and destructive-action fixes;
  2. the student page (D2), with the note-and-tasks block, back links, and former students out
     of groups;
  3. Accueil (D3) and the « À relancer » server change, with debt colours, empty states and
     grey fact lines;
  4. the computer layout (D4), with Bilan's header, text size, add buttons, group names, theme
     colours, offline greying, Réglages › Hors ligne, targets, and Bilan › Année on the school
     year (0022).
- **Bilan › École is frozen** (settled with the developer, 2026-11-29): the school share and its
  handovers will be reworked on their own, with the teacher's percentage (#2), so later slices
  leave the École tab as it is (its headers, rows, layout). Slice 1's sheet bar applies there
  too, and bugs are still fixed: slice 1 fixed « Annuler » in « Tout marquer comme remis », which
  had no `type` inside its form and so recorded every outstanding month as handed over.
- **Follow-up, chosen 2026-11-29 from a second options page:** Accueil's month card is a ring
  of who paid this month's fees with three labelled figures (Encaissé, Votre part, Reste ce
  mois-ci); « Impayés aujourd'hui » left it, since it counted older debts next to this month's
  figures and « À relancer » already gives that total. Rejected: who-paid first with a bar, and
  money first with the teacher/school split. The À faire tab icon became a ticked box, one shape
  like the other tabs (rejected: a clipboard, two ticked lines).
- `frontend/CLAUDE.md` (Dialogs, Mobile first, Look and feel) and `frontend/docs/screens.md`
  change with each slice; Accueil's order in screens.md is rewritten in slice 3.
- The « Noter pour plus tard » rows (0020) move into the new menu in slice 2, with the offline
  line said once.
- The mockups on the options page were drawings; each slice gets the `ardoise-demo` screenshots
  and the `mobile-ux-checker` agent before it is called done.
