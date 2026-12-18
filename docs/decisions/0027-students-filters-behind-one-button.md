# 0027. Élèves: the search is behind a magnifier, and every filter but « Tous » and « Impayés » is behind « Filtrer »

- Status: Accepted (replaces the rule in `screens.md`, from 0021's rework, that Élèves' filters are all visible on a phone)
- Decided: 2026-12-18, with the developer (issue #20) · Recorded: 2026-12-18

## Context
The first screen of Élèves was spent before the first student: a search box, then three wrapping
rows of pills (« Tous », « Impayés », « Ponctualité », one per group, « Anciens »), each 47 px tall.
With the demo data that left about five students on a 390 × 844 screen, and the block grew by a
row for every few groups the teacher adds. The search box was also an easy field to tap by
accident, which opened the keyboard. The 0021 rework had chosen « all visible » deliberately,
after a sideways-scrolling row hid the groups and « Anciens » off the edge of a phone.

## Decision
- **Search**: a magnifier button in the header, next to « Ajouter ». It opens the field under the
  header and focuses it from inside the tap (iOS only opens the keyboard for that). The field goes
  away when left empty and unfocused (250 ms later, not on the blur itself: the tap that caused the
  blur would land on a page that had just moved), and stays while it holds a search. The search
  stays in the address (`?q=`) and a page that loads with one starts open.
- **Filters**: one line of small pills (38 px tall, text 14 px, a 44 px tap area kept by an
  invisible `::before`): « Tous · n », « Impayés · n » (what the teacher uses every week, with
  their counts) and « Filtrer » (the sliders icon, as in the payment sheet, 0026). « Filtrer »
  unfolds « Ponctualité », each group and « Anciens » under the line; choosing one folds them,
  returns focus to « Filtrer » and shows the choice as a filled pill under the line, with its whole
  name and a ✕. So a filter that is on is never invisible, and the block is one line (two with a
  filter on) however many groups there are. The filter stays in the address (`?filter=`).

## Rejected
- **Smaller pills only**: the block went from 157 px to 128 px and was still three lines; it still
  grows with the number of groups.
- **Groups folded into one « Groupe ▾ » pill, the four others staying visible**: two lines (83 px)
  and nothing daily hidden. It was the recommendation, and the developer preferred the single line.
- **One row that scrolls sideways**: hides the later groups and « Anciens » off the edge, the
  reason 0021 wanted them all visible.
- **The search always visible, on a computer too**: one behaviour on every screen size, fewer
  branches; a computer loses one tap at most.

## Consequences
- « Ponctualité », a group and « Anciens » cost one more tap than before. Revisit if the teacher
  turns out to open « Filtrer » every time she opens Élèves (then that filter belongs in the line).
- A new list with many filters should follow this: what is used every week on the line, the rest
  behind one button, whatever is on shown under it.
