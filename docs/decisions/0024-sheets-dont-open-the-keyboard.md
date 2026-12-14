# 0024. On a phone or a tablet, a sheet opens without the keyboard, unless it is for typing

- Status: Accepted (the payment sheet's student search: replaced by [0026](0026-payment-sheet-opens-on-the-list.md))
- Decided: 2026-12-02, with the developer (issue #9) · Recorded: 2026-12-02

## Context
`Modal` focused the first field of every sheet. On a phone or a tablet that opens the on-screen
keyboard, which takes about half the screen; since 0021 the sheet shrinks to the part left
visible so its main button stays above the keyboard. The teacher was left with the title, one
field and the button. Most sheets open filled in (editing a student, a pack) or with something to
read before typing (overriding a month, writing off a debt): the keyboard hid what there was to
check until it was closed by hand.

## Decision
On a touch screen (`(pointer: coarse)`), `Modal` focuses the panel itself, not a field: the
keyboard opens only when the teacher taps a field. Focus still enters the dialog, Tab still wraps
inside it, and closing still returns focus to the opener.

Sheets whose job is typing pass `focusField` and open on their first field everywhere: the
payment sheet's student search (opened without a student), the task sheet (new, completing or
editing a task) and renaming a group. Creating a group isn't among them: its first field is the
level, a list, so focusing it opens no keyboard anyway.

On a computer nothing changed: the first field is focused, since there is no on-screen keyboard.
A sheet that loads its fields after opening (the payment form for a chosen student) finds no
field when it opens and starts on the panel, on every device, as it did before this decision.

## Rejected
- **Keeping autofocus everywhere** (the tempting default, and the usual advice for a form): it
  saves one tap on a sheet that is typed into, and costs the view of every sheet that is checked.
- **No autofocus on a touch screen at all, typing sheets included:** the student search and a new
  task are typed into straight away; the keyboard there is the next step, not an obstacle.
- **Focusing the main button instead of the panel:** no keyboard either, but a screen reader would
  start on « Enregistrer », past the fields it should read first.

## Consequences
- A new sheet gets no keyboard on a phone by default; add `focusField` only when typing is all it
  is for.
- The test is the device's main pointer, not its keyboard: a laptop with a touch screen keeps the
  computer behaviour (its main pointer is the trackpad).
- Revisit a sheet if the teacher always taps the same field first in it: it is a typing sheet.
