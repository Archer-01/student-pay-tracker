# What each screen does

How the screens behave and why, screen by screen. `../CLAUDE.md` holds the rules every screen
follows; this file is what to read before changing one of them, and what to update after.

## Connexion

The only screen signed out (`routes/Login.tsx`), outside `Layout`. A wrong password clears the
password and keeps the username. The password field (`PasswordField`) has an eye button,
« Afficher le mot de passe » / « Masquer le mot de passe », because a typo on a phone keyboard is
invisible behind dots (issue #10). Tapping it keeps the keyboard open; sending the form hides the
password again, so password managers still see a password field and a rejected one isn't left
readable. The field never capitalises or autocorrects, which iOS would do once it is shown as
text.
The username doesn't capitalise or autocorrect either. Enter on the username moves to the
password; on the password it signs in.

## Forms on a phone

Every form picks its keyboard (issue #19): a phone number gets the number pad, names start with
a capital and are never « corrected », amounts get the decimal pad. Enter says « Suivant » and moves
to the next text box, until the last one, where it says « OK » and sends the form (dates, menus
and tick boxes are skipped: Enter never opens a picker). Tapping empty space closes the keyboard;
scrolling doesn't, and neither does a tap on a button, a link or another field. The decimal pad has
no Enter key on iOS: that is why the tap-away matters there.

## Taking a payment

There is one payment sheet for the whole app, provided by `Layout` (`PaymentSheetProvider` in
`src/components/PaymentSheet.tsx`). Open it with `usePaymentSheet().open(studentId?)`; without an
id it starts on a student picker that lists the students who owe first. The picker searches the
stored list of current students on the phone (no case, no accents), so it works offline too.

**On a phone or a tablet the picker opens on the list alone, with no keyboard** (decision 0026,
which replaced 0024's autofocused search): two buttons sit above it, **Rechercher** (becomes the
search field and focuses it from inside the tap) and **Filtrer** (the groups as chips, « Tous » then
each group that has a student who can be paid, in school order; choosing one closes them and puts
focus back on the button). The group chosen shows as a filled pill under the buttons, with its
whole name and a ✕: a short list isn't taken for the whole one, and one tap removes the filter.
Search and group combine; neither asks the server, so both work offline. A group a fresh list no
longer has stops filtering. The sheet keeps a minimum height so the buttons move little when a
group leaves a short list. On a computer the search field is there from the start and focused, as
before.

The sheet opens filled in (`src/lib/paymentDefaults.ts`, with its own tests):

- **Month**: the oldest unpaid month that is actually owed (months the student was away for are
  skipped), with the next month offered last for paying in advance.
- **Amount**: what the student paid last time, unless that is above their current price, in
  which case the price. Not the price by default: several students pay less than their listed
  price, and starting there invites the over-payment typo the backend cap exists for.
- **Date**: today.

The amount is shown as a **line, not a field** (issue #18): « 150 DH · comme la dernière fois »
(« · tarif mensuel » when what is offered is the price: a first payment, or a last payment above
the price), with a **Modifier le montant** button under it. So the usual payment is: pick the
student, tap « Encaisser 150 DH », and the keyboard never opens. Only the button turns the line
into the amount field, with the old amount selected so typing replaces it, and the hint
« Maximum 150 DH » (the cap, only when the student has a price). The field shows from the start
when there is nothing usable to offer (no price and no payment yet, or a stored payment of 0), and
comes back by itself when the amount is refused, by the form or by the server, so its error is
never hidden. The main button always says what will be sent. Changing student starts over from
that student's own amount.

The confirmation after a payment carries **Annuler** for about six seconds: it deletes the
payment just recorded and announces "Paiement annulé" through `changed()`. Not offered offline.

**Without a connection** (decision 0017) the sheet still opens, from the stored copy of the
student and their months. The payment is kept on the phone (`src/lib/outbox.ts`) when the app
knows it is offline, or when sending fails for lack of network or a server error (5xx), with the
key it was sent with. Offline, a line above the button says so before it is pressed. The
confirmation then says « Paiement gardé », and its **Annuler** takes it off the phone, while it
was never sent (after a failed sending it may be on the server, so it says to delete it from the
student's page instead). A 401 keeps it too. Any other refusal
is shown in the sheet as before and keeps nothing. A month with a payment waiting on the phone
isn't offered again; if none is left, the sheet says so. Kept payments are sent (`src/lib/outboxSender.ts`, from
`PaymentSheetProvider`) when the server answers again, the app comes back on screen, the phone
goes online, and every minute while some wait; a toast says how many went, or that one was
refused.

## Accueil

What needs doing, before anything else (decision 0021, D3). Top to bottom:

1. the month as a title;
2. **the month in one card**, leading to Bilan › Mois for the detail: a ring « 8/11 payé »
   (this month's fees), then « Encaissé » (all cash this month, back payments included), « Votre
   part » (the teacher's part) and « Reste ce mois-ci » (this month's fees not paid yet, in cents
   by `remainingAmount`). Debts from earlier months aren't on it: « À relancer » gives the total.
   With no fees due this month, only « Encaissé »;
3. the pay button, offline too (the side menu carries it on a computer);
4. the payments kept on the phone (`OutboxSummary`, shown even when Accueil has nothing stored),
   never folded, since they need the teacher or warn after two days: first those the server
   refused (« non enregistrés », red), each with the month on its own line, the date paid, the
   reason, a link to the student on that month, and « J'ai vérifié » to clear it once retyped;
   then those waiting to be sent (tinted, not amber: nothing to do), with their total beside the
   title, « pas encore comptés dans les totaux », and how long the oldest has waited (« En
   attente depuis hier. »; from two days, in bold with « Ouvrez Ardoise avec du réseau pour les
   envoyer. », since nothing is sent while the app is closed);
5. **À traiter**, one line that opens, summing up what it holds (« 3 tâches à faire · 1 à vérifier
   · 2 encaissés aujourd'hui »), amber when something is to check, hidden when empty. Inside:
   « À vérifier » (a student with no price, one marked gone with no date, last month's school
   share still to hand over), each with its link; « N tâches à faire », leading to À faire; and
   **Encaissé aujourd'hui**, the payments recorded today (back-dated ones included, since those
   are the typos worth catching), each opening the student page on that month (`?month=YYYY-MM`)
   so a typo is one tap from Modifier;
6. **À relancer**, only students who owe money (a late payer who owes nothing reads in Élèves ›
   Ponctualité instead), the most owed first, with how many and the total beside the heading;
   the first five, then « Voir les N autres élèves »; « Paiement en attente d'envoi » first on a
   row when one waits on the phone for that student;
7. **Cette semaine**, one line that opens (« 6 paiements attendus · 1 560 DH »): the unpaid dues of
   the next seven days, soonest first, said as "aujourd'hui", "demain" or the day (hidden when
   empty);
8. the link to former students who left owing, with their total in red.

The server computes the two new lists (`this_month`, `due_this_week` on the dashboard summary)
from the same override-aware schedule as the student page.

## Élèves

The filter and the search live in the address (`?filter=owing&q=…`), so coming back from a
student finds the list as it was left.
The search sits behind a magnifier in the header, next to « Ajouter » (issue #20): a box always
open took a row of the first screen and was easy to tap by accident, which opened the keyboard.
Tapping the magnifier opens the field and focuses it from inside the tap (iOS opens the keyboard
only for that); it goes away again when left empty and unfocused, and stays while it holds a
search. A page that loads with a `q` starts with it open.
The filters are one line of small pills (38px tall, with a 44px tap area): "Tous · n" and
"Impayés · n", the two used every week, then « Filtrer » (issue #20, decision 0027; the same sliders icon and
pattern as the payment sheet's group filter). « Filtrer » unfolds the rest: "Ponctualité", the
classes and "Anciens". Choosing one folds them again, puts focus back on « Filtrer » and shows
the choice under the line as a filled pill with its whole name and a ✕: one tap takes it off. So
a filter in the menu is never invisible, and the block stays one line (two with a filter on)
however many classes there are. Tapping « Tous » or « Impayés » instead also folds the menu.
Active students are fetched once and filtered by
class here, so the counts don't depend on the chip selected. The search filters them here too
(no case, no accents), so it works offline. Under « Tous », a typed name also finds former
students (the stored « Anciens » list), after the current ones and marked « Parti »; the chips
keep counting current students, and the other chips stay current students only.

Offline, « + Élève » in the header stays where it is and is tappable, but opens a new task
already worded « Inscrire un élève : » (caret at the end, the name and number typed after it),
kept on the phone like any task (decision 0028): the server's rules can't be checked on the
phone, so the student is enrolled online afterwards. The teacher who wanted to take a payment
from a new student on the spot can't yet (issue #23, left open).

Enrolling a student pre-selects the pack when the chosen class's level has exactly one offered
pack ("Choisi d'après la classe"), until the teacher touches the pack field.

The enrolment form asks who first (names, then phone), and a former student with that name or
number who left owing shows right under them (« Un ancien élève avec ce nom ou ce numéro est parti
sans régler … », a link to them), before the join date, group and price: the warning never blocks,
so it has to be seen while the teacher is still typing.

A student's pill reads « Gratuit » when their price was set to 0 on purpose, and « Sans tarif »
when no price was set at all (decision 0011). Setting an agreed price of 0, when enrolling or in
the edit form, asks « … C'est voulu ? » first; a student already free isn't asked again.

The edit form also holds the « Date d'inscription », for a date typed wrong (decision 0015). A
corrected date asks first (« Les mois à payer seront recalculés à partir du … C'est voulu ? »),
since a slip in the date picker would recompute every month. While the student has payments the
field is locked (dashed), with « Un paiement est enregistré : supprimez-le d'abord pour corriger
cette date. » under it. A debt no longer claimed is refused by the server: the reason shows under
the field, the date goes back and the field locks, so the next save goes through. A date after
the student's changed payment day, or after their departure, is refused under the field, which
stays open for another date.

Questions before a save (a price of 0, a corrected join date) are asked in the sheet itself
(`ConfirmBox`, amber): the form's buttons give way to « Non, revenir » / « Oui, enregistrer »
(« Oui, inscrire » on enrolment) until answered. Not « Annuler »: that word already closes the
sheet, and this one only goes back to the form.

## À faire

The fifth tab (decision 0018): the teacher's to-do list. Tasks still to do, newest first, each
with its own box to tick (on the phone's day) and the students it is about; the done ones fold
away below (« Voir les tâches faites (n) »), struck through with the day each was done, and can
be unticked. « Nouvelle tâche » and tapping a task open one sheet: the text (500 characters at
most) and, optionally, students found by typing a name (none, one or several; each taken off
with its ×); editing also offers « Supprimer la tâche », asked first in the sheet.
A **new** task also shows « Phrases rapides » under the text: one row of chips that scrolls
sideways on a phone, wraps on a computer (« Vérifier son numéro », « Vérifier le paiement », « Relancer le paiement », three to start, never with a
student's name). Tapping one puts it in the box, or after what is there as a new sentence; the
field keeps focus and the keyboard, and the text stays editable. They ship with the app
(`components/tasks/quickPhrases.ts`, `tasks.phrases.*`), so they work offline; the teacher can't
edit the list yet. A chip that would pass the 500 characters is greyed out. The whole
list is one read (`GET /tasks`), filtered on the phone for every screen, so it reads offline.

Offline (or when the server can't be reached), adding and ticking still work: they are kept on
the phone and sent later (0018), and the task says « En attente d'envoi ». The sheet says so
first (« Hors ligne : la tâche sera gardée… »). A task added here opens to edit or delete, on the
phone alone, until it starts being sent (decision 0020); from then it reads « En attente d'envoi,
modifiable une fois envoyée » and can't be opened until the server has it (if it started being
sent while open, the sheet says « Cette tâche est en cours d'envoi… »). Editing and deleting a
task the server has need a connection. What the server refused is listed at the
top, in red (« N tâche(s) non enregistrée(s) : à vérifier »), with the text, what was done on the
phone and the reason, until « J'ai vérifié ».

## The student page

A former student's header says « Départ le … » above the group and pack, so one who still owes
(whose page leads with the debt, like anyone's) doesn't read as a current student.

Under the status card, « À faire »: the tasks still to do about this student (alone or with
others, naming only the others), with « + Ajouter » picking the student, offline too, or « Aucune
tâche pour l'instant. ». There is no note on a student any more: what the teacher noted was always
something to do, so notes became tasks (decision 0023). « ‹ » at the top goes back to the page
the student was opened from (Accueil, Bilan, a group by its name, Élèves with its filter), else
to Élèves.

The school year is twelve tiles, September to August (`src/lib/schoolYear.ts`, with its own
tests): paid, paid late, owed, away (not owed), not yet due, or nothing expected (before joining,
after leaving). The ledger already holds every month that has come due plus any paid in advance,
so a month without an entry is either upcoming or not expected; whether the student is still
enrolled decides which. Tapping an owed tile opens the payment sheet on that month.

`/students/:id?month=YYYY-MM` opens that month's sheet directly (turning to its school year),
then drops the parameter so a refresh doesn't reopen it; Accueil's "Encaissé aujourd'hui" rows
use it.

Tapping a paid tile shows what was recorded and, online, lets a typo be fixed:
**Modifier ce paiement** (`EditPaymentForm`: amount and date, sending only what changed) or
**Supprimer ce paiement**, which asks first in the same sheet and says the month will be owed
again. There is no "move to another month": that is delete, then record the right month, and the
confirmation says so. Both announce themselves through `usePaymentSheet().changed(message)`,
which bumps the same `version` as a recorded payment, so every screen refreshes and the same
toast appears. Neither is offered while a payment for that month waits on the phone, and the
sheet says why: deleted, it would be recorded again once the phone sends it (decision 0017).
Nor is paying that month again: an unpaid month's tile shows the payment kept (amount, date) in
place of « Pas encore payé », and the status card at the top, whose figures are the server's,
adds « Dont N mois gardés sur le téléphone » and offers the first month that is really still to
pay, or no button when there is none. Its tile reads « en attente » (tinted, dashed edge) rather
than « à payer », with its own entry in the legend.

**Ponctualité** (one row in Détails, and a chip on the students list, latest payers first): the
server's `average_days_late` over the student's last six payments, read as À l'heure (0–2 days),
Un peu tard (3–7) or Souvent tard (8+) by `lib/punctuality.ts`, with the cumulative total beside
it ("Retard moyen 2 j · 34 j au total"). It reads the frozen lateness of payments; it is not drift
and changes nothing.

The status card of a free student says « Gratuit » (nothing is ever asked of them) with
« Modifier le tarif », and their unpaid and coming months read « gratuit » on the tiles (and on
the PDF); one with no price says « Sans tarif » with « Choisir un pack ». Once a free student is
given a price, the months that fell due while they were free stay « gratuit » (`waived` in the
ledger, decision 0014), say so when tapped, and are never offered for payment.

The departure/return action follows the **enrolment periods**, not `status`: a student set to
inactive by hand still has an open period, and only "Marquer comme parti" fixes that. The edit
form has no status field for the same reason.

« ⋯ » opens the student's actions as a bottom sheet on a phone and, on a computer, as a small menu
under the button (arrows move, Escape or a click outside closes). Offline, none of them can be
done: « Hors ligne · noter pour plus tard » is said once at the top, each row has a « + », and it
opens a new task about the student, worded after the action
(« Marquer comme parti »; « Modifier la fiche : » to complete, the caret at the end), to edit and
add: done at home once back online (decision 0020).

## Bilan › Mois and Année

Mois lists students in two groups, **Pas encore payé** (most owed first) then **Ont payé**, each
with its count. A row's amount is everything the student owed at the month's end, coloured by how
many months that is (`months_overdue`: amber for one, red for two or more), as on Accueil. Every Bilan tab opens under one « Bilan » title and the tabs (École keeps its own, frozen until
its rework). Année is a school year, September to August (decision 0022), named « 2026–2027 » with
arrows between school years, one line per month: the month and its year (never cut), the number
of payments under it, the amount; the
school share lives in the Répartition card and in Bilan › École.

## Bilan › École

The school's share of each month, and whether it was handed over (`routes/SchoolShare.tsx`). It
leads with the latest month still to hand over and **Marquer comme remis** (today, or another
day); below, every month in words: "Remis le 3 nov.", "Il manque 50 DH" (a payment recorded after
the month was settled), "À remettre", "Rien à remettre". A handed-over month can have its date
changed or the handover undone (asked first). With two or more months outstanding, the card adds
« Au total : 3 412,50 DH à remettre pour 7 mois » (summed by the server) and **Tout marquer comme
remis**, a sheet that says how many months and how much, takes the date, and marks every ended
month still due or short in one go, for months already handed over in cash. The total shown goes
with the request: if a payment moved it meanwhile, the server refuses, the sheet says so and shows
the new total, and nothing is marked until that one is confirmed. While last month's
share is outstanding, Accueil's "À vérifier" box says so and links here. The tab is hidden when
the share is 0 %.

## Réglages

**Niveaux et groupes** and packs (`/settings/classes`, `/settings/packs`), language, appearance, **Hors ligne**
and sign-out, which asks first while payments wait on
the phone (they stay there and go once that account signs in again).

**Hors ligne** is the phone's health (`components/OfflineHealth.tsx`, `lib/offlineHealth.ts`),
said in **one line** for the teacher: « Prêt pour le hors ligne » with when the last copy was made,
or only the most important problem and what to do, in this order: payments not recorded,
opened in a browser rather than installed (send waiting payments first: the installed app doesn't
see Safari's, on an iPhone; how to install depends on the device: Safari's Share menu on an iPhone
or iPad, the browser's menu on Android (a tablet asking for the desktop site counts, by its touch
screen; the installed app there shares the browser's storage, so no « send first »), and on a computer a grey fact, « Ouverte sur un ordinateur », with
no warning, since class happens on the phone), storage not protected, offline reading not active, no copy yet. « Voir les
détails » unfolds every check for the developer (installed, service worker, storage and space
used, last copy, payments waiting or refused and since when, the last sending from
`ardoise.outboxLastSend`, per account), and « Envoyer ces détails » shares them as text through
the phone's share menu, or copies them, with the build time and the browser: counts only, never a
student's name.

**Niveaux et groupes** lists each level (3AC, 2BAC…) as a heading with
its groups under it; « Nouveau groupe » in the header is the one way to add a group. What the
API calls a class is one group: a level and a name (« Groupe A »). The words say « groupe »
wherever one is meant (the student forms' field, the group's page, its PDF list), because the
teacher used to type the level again in the name (« 3APIC Groupe A »). « Niveaux », not
« Classes », in the title: to a teacher a classe is close to a group (« la 3AC2 »).

A group's page offers **« Déplacer des élèves »**: tick some of its students (« Tout cocher »), pick
another group (preselected only within the same level, so students never land at another level
without the teacher choosing it), and « Déplacer N élèves » moves them in one request, all
or nothing (`POST /classes/{id}/students`). It exists for splitting a level into groups without
editing each student; a group only organises students, so payments and lateness never change.
The page then says how many moved and where. Offline it is switched off like every change.
Students who left are listed apart under « Anciens », out of the header's count; « Déplacer des
élèves » lists them after the current ones (marked « Parti »), since a group can only be deleted
once empty.

« Supprimer le groupe », alone at the bottom, is offered only for an empty group (every student
assigned counts, former ones too, as on the server); otherwise the page says to move its students
first. It asks « Supprimer ce groupe ? » in the page, red, never in a browser pop-up.

**A pack is one name at one level**, listed and edited on its own (`routes/PacksList.tsx`).
There is no grouping of packs across levels any more: the teacher names each pack for its level
("Pack TC Scientifique"), and an offer × level grid was mostly empty cells. A pack's level is
locked once a student has it (the server refuses it too). « Retirer ce pack » (no longer offered
to new students; undone by « Remettre ») acts at once; « Supprimer ce pack », only for a pack
nobody has, asks first in the sheet, since it can't be undone.
