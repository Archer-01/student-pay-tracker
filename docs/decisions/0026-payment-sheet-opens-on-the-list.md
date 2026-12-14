# 0026. The payment sheet opens on the student list, with no keyboard; search and group filter are on demand

- Status: Accepted (replaces the payment sheet's part of 0024)
- Decided: 2026-12-14, with the developer (issue #17) · Recorded: 2026-12-14

## Context
Decision 0024 made a sheet open without the keyboard on a phone or a tablet, except sheets for
typing, and counted the payment sheet's student search among them: it assumed the teacher types a
name. In class that was the screen she struggled with most: opened without a student (the big
« Encaisser un paiement » button), the sheet focused the search, the keyboard came up over most of
the list, and she had to close it before seeing who owed. The developer says she mostly scrolls
and taps a student; she rarely types a name.

## Decision
On a touch screen (`(pointer: coarse)`, the test 0024 already uses) the picker opens on the list,
students who owe first as before, and nothing is focused: no keyboard. Above the list are two
buttons:

- **« Rechercher »** turns into the search field and focuses it from inside the tap (the keyboard
  only opens for a focus made during the gesture). The search stays on the phone (`lib/search.ts`),
  so it works offline.
- **« Filtrer »** opens the groups as chips under the buttons (« Tous » and each group that has a
  student who can be paid), the size of Élèves' chips. Choosing one closes the chips again, so the
  list gets its height back, and a filled pill with the group's whole name and a ✕ appears under
  the buttons: a short list is never taken for the whole one, and one tap removes the filter. The
  button itself never changes, so it can't squeeze the search field (the group's name does not fit
  beside it on a 390 px phone). The groups are read from the list already loaded on the phone, so
  this works offline too, and the filter and the search combine. A group a fresh list no longer
  has (its last student left or went free) stops filtering, rather than hiding everyone.

A computer is unchanged: the search field is shown and focused, there being no on-screen keyboard
to hide; « Filtrer » is there too.

`Modal`'s `focusField` stays for the sheets that are for typing (a new, completed or edited task,
renaming a group). The payment sheet no longer passes it.

## Rejected
- **Keeping the search visible and cutting the keyboard another way** (a smaller list area above
  it, closing the keyboard on scroll): the ticket's own condition for this was that she types most
  of the time, which she doesn't.
- **Group chips always visible**: wrapping rows take 100 to 140 px of a sheet that already shares
  the screen with a title and a pinned bar; one sideways-scrolling row keeps the height but hides
  the later groups, which is why Élèves doesn't use one (its chips' comment in `StudentsList.tsx`, `screens.md`).
- **No filter, search only**: tapping a group is quicker than typing a name when the list is long,
  which is what the chips were asked for.

## Consequences
- Searching by name costs one more tap than before. Revisit if she turns out to type names most of
  the time: it would then be a typing sheet again (0024's own rule, « revisit a sheet if the teacher
  always taps the same field first »).
- The picker needs no new request: groups come from the students' `school_class`, so a student with
  no group appears under « Tous » only.
- A new sheet that lists things to pick from should follow this: list first, search and filter on
  demand.
