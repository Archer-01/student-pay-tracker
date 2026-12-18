# Offline drill

A checklist to run on a real phone after a deploy that touches offline mode (decision 0017), and
before trusting it in class. Each scenario says what to do and what must happen. If anything
differs: Réglages › Hors ligne › « Voir les détails » › « Envoyer ces détails », plus a
screenshot of the screen that looked wrong.

**Never on Aymen's account**: every payment in the drill lands in the account's real records. Use
the `dev` account (seeded with demo students, see the `ardoise-demo` skill), and delete or ignore
what the drill records.

Android is not iOS: storage rules and how the system suspends apps differ. A green drill on
Android says the app is right; only a trial on Aymen's iPhone, with a paper note of each payment
for a week or two, says iOS keeps its side.

## Before

1. Open Ardoise in Chrome (Android) or Safari (iPhone), sign in as `dev`.
2. Install it: Chrome's menu › « Installer l'application » (or « Ajouter à l'écran d'accueil »);
   on an iPhone, Safari › Partager › « Sur l'écran d'accueil ».
3. Open it from the icon. Wait about 30 seconds on Accueil, close it (swipe it away), open it again.
4. Réglages › Hors ligne must say « Tout est prêt pour le hors ligne ». If it names a problem,
   follow what it says first. « Voir les détails » should show every line green (in Brave,
   the storage line is grey: Brave can't protect it on our address, decision 0019).

## Scenarios

Write down, on paper, each payment taken in the drill (student, month, amount): that is what to
compare against at the end.

1. **Airplane mode, app open.** Airplane mode on. Take a payment.
   - The form says « Hors ligne : ce paiement sera gardé… » before the button.
   - The toast says « Paiement gardé ».
   - Accueil shows it in « 1 paiement en attente d'envoi », apart from the figures.
   - The student's month tile reads « en attente ».

   Airplane mode off, app still open: within a few seconds « Paiement envoyé », the card goes,
   the figures move.
2. **Taken back on the phone.** Airplane mode on, take a payment, tap « Annuler » on its toast.
   It leaves the card, and is never sent.
3. **Swiped away.** Airplane mode on, take a payment, swipe Ardoise away at once, reopen it (still
   offline). The payment is still on Accueil's card.
4. **Phone restarted.** Airplane mode on, take a payment, restart the phone, open Ardoise
   (still offline). Still there. Airplane mode off with the app open: sent.
5. **Signal cut while sending.** Take two or three payments offline. Turn airplane mode off and,
   a second later, on again. Then off for good. Each payment ends up on the server exactly once
   (compare with the paper), none stays waiting, none shows twice under « Encaissé aujourd'hui ».
6. **Closed while waiting.** Take a payment offline, close Ardoise, turn airplane mode off, wait a
   minute, open Ardoise. It is sent right after opening.
7. **A refused one.** Take a payment offline for a month, then (from a computer, online) record
   that same month for that student. Send the phone's. Accueil shows it under « non enregistré, à
   vérifier » with the reason; « J'ai vérifié » clears it.
8. **Signed out meanwhile.** Take a payment offline, sign out from Réglages (it must ask first,
   saying the payment stays on the phone), sign back in as `dev`, online: it is sent.
9. **A new version.** Before a deploy, open Ardoise and leave it in the app switcher (don't
   swipe it away). After the deploy is live, bring it to the front, switch to another app, and
   bring it back: it reloads once, on the new version (decision 0025; the report shared from
   Réglages › Hors ligne ends with « Version », the build's date and time in UTC). With a sheet
   open, it waits until the sheet is closed.
   Then close it, go offline, reopen: every screen still opens, and a payment can still be taken. Open Bilan › Année too:
   its address changed with the school year (decision 0022), so it reads offline only once a
   copy was made online after the update.
10. **Tasks.** Airplane mode on. In À faire, add a task about a student, lock the phone and
    unlock it (it must stay editable), tick it, and tick another task that was already there.
    Both read « En attente d'envoi ». Open the new one, fix its text and save; add a second one
    and delete it. Open a student's « ⋯ » menu: each action says « noter pour plus tard », and
    « Modifier la fiche » opens « Modifier la fiche : », typing continuing after the colon (not
    in front of it); add it. In Élèves, « + Élève » is tappable and opens « Inscrire un élève : »
    the same way (decision 0028); add it with a name and number typed. Swipe Ardoise away and reopen it (still offline): the edited task and the noted one are
    there, the deleted one isn't, the ticks held.
    Airplane mode off with the app open: within a minute the label goes, and on a computer the
    new task exists once with its fixed text, done today, the noted one too, the deleted one
    never, and the other is done today.
11. **Days without use.** Leave Ardoise unopened for three or four days, then open it offline:
    it still opens on the stored screens, and Réglages still says when the last copy was made.

## After

- Compare the paper with the server: every payment once, none missing, the right amount and the
  right paid date (the day it was taken, not the day it was sent).
- Réglages › Hors ligne › « Voir les détails »: nothing waiting, the last sending green.
- Note what happened and on which phone, OS and browser version (« Envoyer ces détails » gives
  them).
