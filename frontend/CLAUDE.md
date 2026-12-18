# CLAUDE.md — frontend

The Ardoise app: a Vite + React + TypeScript PWA for one teacher, used mostly on a phone between
classes. It talks to the FastAPI backend in `../backend`, whose OpenAPI schema is the contract
(`npm run gen:api`). Repo-wide rules are in `../CLAUDE.md`. What each screen does, screen by
screen, is in `docs/screens.md`: read it before changing a screen, update it after.

## Commands

```bash
npm run dev            # Vite on :5173, proxying /api to :8000 (the developer's own servers)
npm test               # every test, ~5 s; npm run test:watch to iterate
npm run test:coverage  # the same with coverage, ≥ 85 % or it fails (what CI runs)
npx tsc -b             # typecheck
npm run lint           # eslint
npm run gen:api        # regenerate src/api/schema.d.ts after any backend schema change
npm run build          # tsc + vite build → dist/ (also builds the service worker)
```

`gen:api` dumps the schema with `ardoise openapi` in `../backend`, so it needs no running server.
`src/api/schema.d.ts` is generated: never edit it by hand. CI fails when it is stale.
`allowScripts` in package.json gates native install scripts (esbuild): after changing
dependencies, `npm approve-scripts <pkg>` may be needed.

## Architecture

**API layer (`src/api/`)**, the only place that talks to the server:
- `schema.d.ts`: generated types. `types.ts`: friendly re-exports (`StudentOut`, `LedgerOut`…).
- `client.ts`: the single `fetch` wrapper. Sends `Accept-Language`, builds query strings,
  `credentials: "include"`, and turns failures into `ApiError`. Also `downloadFile()` for PDFs.
- `endpoints.ts`: one function per backend route. **Components never call `fetch` or
  `apiRequest` directly.** `endpoints.test.ts` checks each function's method and path against
  `schema.d.ts`, so a new function needs a line there.

**Auth is an HttpOnly session cookie**, so there is no token for JS to store or send; never add
an `Authorization` header. `lib/auth.tsx` probes `GET /auth/me` on mount and has three states
that must stay distinct: `undefined` (still asking: render neither login nor app, or the form
flashes on every reload), `null` (signed out) and a user. A 401 from anywhere drops to the login
screen through one handler registered in `client.ts`; don't handle 401 per call site. Only a 401
that interrupts a signed-in session sets `sessionExpired`, so a mistyped password never claims the
session expired. Signed out, `App.tsx` renders `<Login />` instead of redirecting, so a deep link
keeps its URL. Accounts come from `ardoise users add`; there is no signup screen. Local dev needs
`COOKIE_SECURE=false` on the backend, or the cookie is dropped over http and everything 401s.

**Routing (`src/App.tsx`)**: every page renders inside `Layout`, with five places: Accueil `/`,
Élèves `/students`, À faire `/tasks` (decision 0018), Bilan `/reports` (tabs `monthly`, `annual`, `school`, `leavers`) and Réglages
`/settings` (`classes` and `packs` under it). Old paths (`/classes`, `/packs`, `/debts`,
`/settings/prices`) redirect: keep them, installed apps and bookmarks still use them. Pages live in
`src/routes/`.

**Reads go through `useApi(fetcher, deps)`** (`lib/useApi.ts`): a `loading | error | success`
union with `reload()`. Writes call `endpoints.ts` directly, usually via `useMutation`. A refresh
keeps the current data on screen until the new data lands.

**One payment sheet for the whole app** (`PaymentSheetProvider` in `components/PaymentSheet.tsx`,
provided by `Layout`). Open it with `usePaymentSheet().open(studentId?)`; don't build a second
payment form. Screens that show money put `usePaymentSheet().version` in their `useApi` deps, and
corrections announce themselves with `changed(message)`, so every screen refreshes after a payment
taken anywhere.

## i18n

react-i18next, French and English, catalogues in `src/i18n/locales/{fr,en}.json`. **The app opens
in French** unless English was picked in Réglages; the phone's language is deliberately not
consulted. Tests run in English (the setup resets it).

- Every key goes in **both** catalogues; `src/i18n/catalogues.test.ts` fails on a key in only one.
- **French typography**: a no-break space (U+00A0) before `: ; ? !` and inside `« »`. The same
  test fails on a plain space there. Edit the catalogues with a script that writes
  `json.dumps(..., ensure_ascii=False, indent=2)`, not by hand-pasting.
- **Counts get `_one`/`_other` pairs**; never `{n} {t("students")}` ("1 élèves").
- **No `defaultValue` in `t()`**: it hides a missing key from the tests (how an English "Close"
  once shipped in the French UI).
- The backend localizes its own error `detail` and PDFs from the `Accept-Language` /
  `?lang=` that `client.ts` sends. Non-React modules read the locale from the `i18n` singleton.

## Domain rules the UI must respect

- **Money is a decimal string** (`"300.00"`) end to end. `Number()` only to compare; what is sent
  is always one of the original strings (a French `"199,5"` becomes `"199.5"` by a string edit).
  Render with `formatMoney()`: `"240.00"` → `240 DH`, `"199.50"` → `199,50 DH`.
  A typed amount is checked with `isPlainDecimal()` (`lib/money.ts`) before `Number()`: `Number()`
  alone takes `"1e3"`, which the server reads as 1000. Refuse more than two decimals too (`"1,200"`
  becomes `"1.200"`, which the server records as 1.20): both payment forms do.
- **`join_date` can only be corrected** (decision 0015): « Modifier » sends it only when changed,
  and locks it while the student has payments (the server refuses with 409 otherwise).
- **Recording a payment** sends `for_month` (`"YYYY-MM"`) **xor** `cycle_number`.
- **Drift** is cumulative days late, an integer ≥ 0, higher is worse.
- `as_of=YYYY-MM-DD` drives historical views; omit it for today (and omit it, don't send today's
  date: the offline copy is found by the exact address).
- **PDFs go through `downloadFile()`**, never a plain `<a href>`: it carries the session and
  turns a failure into an `ApiError` the screen must show (PDFs are never available offline).
- **No hard delete of students**; leaving is an enrolment period ("Marquer comme parti").
- **No note on a student** (decision 0023): it became a task. Tasks are private too: never on a
  PDF, those are sent to parents.

## Errors

An answer that isn't Ardoise's own (`ApiError.fromServer` false: a proxy's 502 during a deploy, a
crash page) carries only the browser's English status text; `resolveErrorMessage`, which reads
(`useApi`) use too, shows `errors.server` instead.

`ApiError` has `.status`, `.detail` and, for domain errors, `.code`. Domain errors (400/404/409)
carry an already-localized string `detail`: show it via `resolveErrorMessage` (`lib/errors.ts`),
which prefers a catalogue entry `errors.<code>` when one exists. Validation errors (422) carry an
array whose `msg` strings stay English: validate forms client-side for the common cases, and use
`fieldErrors()` to put the rest under their field. A 422 about the request as a whole names no
field and falls back to the form's own message.

## Mobile first

Unprefixed styles are the phone layout; `sm:` and up add what a wider screen can afford.

- **Lists of students are `StudentRow`s**: initials, name, one grey line of facts
  (`useMoneyFacts`), and an `OwedPill` (or similar) on the right. The amount goes in the pill.
- **A computer gets two columns** where it fits (decision 0021, D4): Accueil, a student and Bilan ›
  Mois, from `xl`; `Layout`'s `mainWidth` widens the column for those pages and narrows it for
  forms and Réglages. Each page splits itself into two column `div`s; Accueil's are `contents` on
  a phone with `order-*`, so the phone's single column keeps its own order. Every list's add button
  is in its header, on a phone too: no floating button over the rows.
- **Bottom bar on a phone, side menu from `lg`**, five places either way (`grid-cols-5`: one
  column per place, or the bar wraps and hides the bottom of every page). Five is the most a
  phone's bar takes. Anything rare goes
  under Réglages; rare student actions go behind "⋯". A page leads with what is done every week.
- **Every text field picks its phone keyboard** (`TextField`, `MoneyField`, `PasswordField`): pass
  `inputMode="tel"` for a phone number, `autoCapitalize="words"` for a name, `autoCorrect="off"`
  for names and phone numbers, `autoCapitalize="none"` for a username. The Enter key is automatic
  (`useEnterKey`): « Suivant » and a move to the next text box until the form's last one, which says
  « OK » and sends the form; `enterKeyHint` pins it. A new text input outside these components
  must use the hook. A tap on empty space closes the keyboard (`useDismissKeyboardOnTap`, in
  `App`), but never a tap on a button, link, label or field. Which keyboard iOS really shows is only
  visible on a device (issue #21).
- **A button that edits a field's text** (the task sheet's quick phrases, `quickPhrases.ts`) is a
  real `<button type="button">` with `onMouseDown={(e) => e.preventDefault()}`, or the tap moves
  focus off the field and the keyboard closes; afterwards it refocuses the field with the caret at
  the end. Texts offered this way never hold a student's name.
- **A value that is nearly always right is shown as text, with a button that opens its field**
  (the payment amount, issue #18): a field invites a tap and opens the keyboard over the sheet. The
  button focuses the field from inside the tap (`flushSync`, then `focus()` and `select()`): iOS
  opens the keyboard only for a focus made during the gesture, not for one from an effect. The
  field must reappear by itself when its error has to be shown.
- **Tap targets are at least 44px** (`min-h-11`); base font is 17px.
- **Dialogs are bottom sheets on a phone** and centred panels from `sm` (`Modal`).
- **Arrows, not dropdowns**, for stepping through months and years (`Stepper`).
- **Date and month fields add `pickerClass`** to `inputClass` (`DateField`, `MonthField`): iOS
  Safari draws a native date input about 30 px wider than `w-full`, past the sheet's edge, until
  `appearance-none` takes its own look away.
- Anything with a fixed pixel width needs a `hidden sm:…` escape, or it pushes content off a
  375px screen. Something fixed to the bottom sits above the tab bar, safe-area inset included
  (the tab bar is `4rem + 1px + env(safe-area-inset-bottom)`; `ActionBar page` sits there).

## Installed as an app

`public/site.webmanifest` declares `display: standalone`, so on a home screen there is no browser
chrome:

- **Edges pad by `env(safe-area-inset-*)`** (`viewport-fit=cover` in `index.html` makes them
  real); `Layout`, the tab bar and the login page already do.
- **No back or reload button**: every page needs its own way back ("‹" links), and screens
  refresh themselves after a change. A student page's « ‹ » goes back where it was opened from
  (decision 0021): `StudentRow` puts the page it is on (path and search) in the router's state,
  and `backTo` (`lib/back.ts`) turns it into the link and its label (a group passes its own name as
  `backLabel`); opened from a link or bookmark, it goes to Élèves. Élèves keeps its filter and
  search in the address (`?filter=…&q=…`, replaced, not pushed), so going back finds it as left.
- **A new deploy reloads the app by itself** (decision 0025, `lib/appUpdate.ts`, wired in
  `main.tsx`): iOS resumes an installed app rather than reloading it, so on every return to the
  front it asks for a new worker, and once one has taken over, it reloads at the next return to
  the front, unless a `[role="dialog"]` is open, something was typed on the page on screen, a
  write is unanswered (`writesPending()`), or it is offline. Never on the first install. A new
  overlay that holds typing needs `role="dialog"`. The worker fills its cache with
  `cache: "reload"`, and the server sends `no-cache` with `index.html` and `sw.js`, so neither
  comes from the browser's stored copy. A page load answered 5xx opens the stored app
  (`src/serviceWorker.test.ts` runs the worker against a fake network).
- The status bar follows the theme (`<meta name="theme-color">`, set by `lib/theme.tsx` and the
  pre-paint script in `index.html`). Android's bottom bar can't: it takes the manifest's
  `theme_color`, fixed at install, so that stays the brand green.
- Icons (`favicon.svg`, `apple-touch-icon.png`, `icon-*.png`, the maskable one) are the same
  drawing as `components/Logo.tsx`: change them together. `src/installable.test.ts` checks the
  manifest.

## Offline (read only, except payments and tasks)

The app opens without a connection and shows the last data the server gave for any screen, with a
banner saying how old it is. Taking a payment, and adding or ticking a task, work offline: kept on
the phone and sent later (decisions 0017 and 0018, below); a task added here can be edited or
deleted until it starts being sent (0020). Anything else is noted as a task and done online; don't
add another offline action without a decision record.

- **Service worker**: `sw/service-worker.js`, built into `dist/sw.js` by a plugin in
  `vite.config.ts`, registered in `main.tsx` for production builds only (`vite dev` and tests have
  none). Data is **network first**; the stored copy is used when the network fails, takes over
  4 s, or the server answers with an error of its own (5xx: down, restarting during a deploy).
  Any other answer, a 401 above all, reaches the app unchanged, so old data never hides an
  expired session. Only successful GETs under `/api/v1/` are stored (not PDFs), stamped
  `x-ardoise-saved-at`; a read with nothing stored gets a 503 with code `offline`.
- **The app's side**: `api/client.ts` reports into `lib/connectivity.ts`; `OfflineBanner` shows
  the age and `useReadOnly()` disables every button that would save something. Screens refetch on
  `online` and when the app returns to the front after 30 s.
- **Every screen is copied, not only the ones opened** (`lib/offlineWarmup.ts`, started by
  `useOfflineWarmup` in `Layout`): while online and on screen, at most every 5 minutes, and half a
  minute after the last change the server accepted from here (`DATA_CHANGED_EVENT`, fired by
  `api/client.ts` on any write, so a student enrolled on the phone can be paid offline), it calls
  the same `endpoints.ts` functions **with the same arguments** as the screens, because a stored
  copy is found by its exact address. A new screen's reads need adding there.
- **Search on the phone, never through the server** (`lib/search.ts`): a search sent as `q` has
  an address of its own that is never copied, so it shows « Pas encore disponible hors ligne ».
  Élèves and the payment sheet's picker load the whole list and filter it locally.
- **Wiped** on sign-in, sign-out and an expired session (`lib/offlineData.ts`), so one account's
  students never show for another. Who is signed in (`/auth/me`) is copied too, or the app opened
  offline after a fresh sign-in would show the login page.
- **Only a 401 means signed out** (`lib/auth.tsx`). When the opening probe fails any other way
  (no signal and nothing stored, a 5xx, a Wi-Fi login page answering), the app keeps the last
  account signed in on this device (`ardoise.lastUser`, forgotten on sign-out and on a 401) and
  opens on the stored screens; the login page would be wrong, and signing in couldn't work.
- **Testing it** needs `npm run build`, serving `dist`, and stopping the server; browser "offline"
  switches (Playwright's included) don't reach the worker's own requests.
- **Payments kept on the phone** (`lib/outbox.ts`, decision 0017): in `localStorage` under
  `ardoise.outbox`, which the wipe above never touches; each entry has the account that took it,
  its own key (a UUID, `idempotency_key`), a date fixed when it was taken, and when its student
  was created (`studentCreatedAt`, sent as `student_created_at`: the server refuses it if that
  number now belongs to a newer student). Kept straight away when the app knows it is offline.
  Online, **kept before sending** (`attempted`, held from the sender meanwhile with
  `holdWhileSending`), so iOS killing the app mid-request never leaves it nowhere; removed on a
  2xx or on a refusal the form shows; left kept on no network, a 5xx or a 401 (with the key it
  was sent with: if it did arrive, the server answers with it). Each try has a new key. The form
  sends `account_id` too, as the sender does. Every change re-reads storage first, so two tabs don't overwrite each
  other.
- **The kept format outlives the version that wrote it**: `ardoise.outbox` is a JSON array,
  forever, of entries `kind: "payment", v: 1` (the very first had neither and read the same).
  Never change what an existing `kind`/`v` means: a phone may hold such entries when a new
  version arrives. A new shape gets a new `kind` or `v`, and every version leaves entries it
  doesn't know untouched in storage (written by a newer version, then rolled back) and never
  sends them. Never written over: text that isn't JSON is copied to
  `ardoise.outbox.damaged.<time>` (one key per copy), checked, and only then removed; JSON that
  isn't an array stays where it is; while either stays in place, every write throws (the form
  says the payment couldn't be kept). Réglages flags both. Recovering one needs the phone itself
  (an iPhone on a Mac with Safari's Web Inspector, its local storage).
- **Sending them** (`lib/outboxSender.ts`, run from `PaymentSheetProvider`): one at a time, in
  order, only the signed-in account's, each re-read from storage just before it goes (taken back
  meanwhile, it isn't sent) and sent with `account_id`, which the server refuses (409
  `payment_for_another_account`) when another account is signed in. Only a 2xx removes one. Only
  Ardoise's own answer can refuse one (`ApiError.fromServer`: a JSON body with `detail`): other
  4xx from the server mark it refused with the reason (shown on Accueil, with what was typed,
  until « J'ai vérifié »); no network, 5xx, 401, 408, 429, another account, or a 4xx page that
  isn't Ardoise's (a Wi-Fi login page) stop there and keep everything. A write the queue sends
  unanswered after 15 s (`WRITE_TIMEOUT_MS`: `recordPayment`, `createTask`, `setTaskDone`, all
  safe to send again; other writes have no key and would be typed twice) counts as no network,
  so nothing hung holds up the payments behind it. An answer that can't even be noted (storage
  full: a refusal to mark, or an accepted one to remove) leaves the entry kept, skipped for the
  rest of the session so it doesn't block the others. Tried on connectivity turning live, `visibilitychange` (unless `navigator.onLine` is false and the app isn't live), `online`, and every
  minute while some wait (iOS has no Background Sync). An entry is `attempted` before its first
  sending: from then on it can't be taken back on the phone alone.
- **Sent payments are kept 30 more days** (`ardoise.outbox.sent`, `markSent`), against a server
  backup restored after they went: Réglages › Hors ligne › « Voir les détails » › « Renvoyer ces
  paiements » lists them, all ticked, and puts the ticked ones back in the queue with their own
  keys (the server keeps what it has, records what it lost; `docs/backups.md`, step 5). Online
  only, never by itself. A payment deleted from another device would come back, hence the list
  to untick; one deleted on purpose here (« Supprimer ce paiement », the toast's « Annuler ») is
  forgotten (`forgetSent`, by key or by account, student and month), and a correction here
  updates the copy (`updateSent`).
- **Never twice**: a month with a payment waiting on the phone isn't offered to pay again, and its
  recorded payment can't be corrected or deleted while one waits (deleted, it would be recorded
  again). A refused one holds nothing, so it can be typed again while its card still shows it.
  Waiting payments are never added into the server's figures. Accueil shows them even when it
  has nothing stored itself. Where a screen shows the server's view of a student, it also says
  what waits (`useWaitingMonths`, `useWaitingCounts`): the month tile reads « en attente », the
  status card « Dont N mois gardés », and « À relancer » and the picker say « Paiement en attente
  d'envoi ».
- **Signing out** with payments or tasks waiting asks first (Réglages): they stay on the phone,
  tagged with the account, and go once it signs in again. Asked, not refused: nothing is lost.
- Everything else that saves stays disabled offline (`useReadOnly()`), **greyed out, never hidden**
  (decision 0021: a hidden button made the page jump), and so does editing or
  deleting a task the server has. The student page's « ⋯ » actions instead open a new task
  about the student, worded after the action (« Noter pour plus tard », decision 0020), so the
  teacher notes them in class, and so does Élèves' « + Élève » (« Inscrire un élève : », decision
  0028; enrolling offline itself was left out, issue #23). The text never repeats the name
  (attached to the task): French « de » doesn't elide before one. `Modal` puts the caret at the end of a filled textarea.
- **No try while `navigator.onLine` is false**: the sender skips the visibility flush then,
  unless the app is live (a read just succeeded: `onLine` can be wrong, and a payment mustn't
  wait for a relaunch), and `TaskSheet` keeps a new task untried. A failed try would make
  the entry `attempted`, no longer the phone's to take back or change.
- **A task kept here and never tried is the phone's alone** (decision 0020): `editKeptTask` and
  `deleteKeptTask` rewrite or remove its entry, offline too, and refuse once it is `attempted`
  (the server may hold it as first sent) or refused; the sheet then says it is being sent. Its
  row opens to edit only while it isn't tried (`canEdit`, `ShownTask.tried`). A deletion is remembered in memory
  (`wasTakenBack`) so `useTaskList` doesn't take it for a sending and keep it on screen.
- **Protected storage** (`navigator.storage.persist()`) is asked for on every warmup, and from
  « Protéger les données d'Ardoise » in Réglages. Chromium never asks the user: it grants an
  installed WebAPK (Chrome only) or a top-ten "important" site by registrable domain, and
  `*.code.run` has none (Public Suffix List). So Brave always refuses on our address, and
  Réglages says so as a grey fact, not a warning (decision 0019).
- **Tasks** (decision 0018) are one read, `GET /tasks`, that every screen filters (`lib/tasks.ts`),
  never a per-student address, so all of them read offline from one copy. `useTaskList()` reloads
  it on the payments `version` and folds in what waits on the phone (`withKept`): tasks added
  here (`keptKey`, editable until tried) and the latest tick per task.
- **Tasks and ticks share the payments' queue**: kinds `task` v1 and `tick` v1 in
  `ardoise.outbox`, same rules (unknown kept untouched, damaged set aside, only a 2xx removes,
  `later()` keeps). Payment readers (`entriesOf`, `useOutbox`, the sent copy, the health panel's
  last send) see payments only; the sender and `useOutboxSending` see every kind
  (`allEntriesOf`, `useOutboxAll`). A create goes with its key and `account_id`; offline or on a
  `later()` answer it is kept (`attempted` once tried, same key). A tick on a task still kept is
  folded into it (`setKeptTaskDone`); otherwise kept as a `tick`, replacing an earlier one for
  that task, and sent through the queue whenever one already waits for it. A tick folded in after a
  try marks the entry `changedAfterTry`; the sender compares a create's answer with the entry *as
  it stands then* and, only if the phone changed it and the done state differs, turns it into a
  tick for the returned id (`replaceWithTick`): a difference made on another device is left
  alone. Online ticks number their taps, so a late failure of an older tap never keeps a tick
  over a newer one. A task or tick that leaves the queue stays on screen until the list is read
  again (`useTaskList`), or it would vanish while payments behind it are sent, and be typed twice. Refused ones are listed in À faire
  (`RefusedTasks`) until « J'ai vérifié ».

## Look and feel

- **Colours are the semantic tokens** (`brand`, `ground`, `surface`, `ink`, `muted`, `line`,
  and `ok`/`warn`/`bad`/`off` with `-soft` backgrounds), CSS variables in `src/index.css` for light
  and `.dark`. Tailwind's own scales (`slate`, `indigo`…) are unused and don't follow the theme.
  Opacity shorthand (`bg-brand/35`) silently fails on the tokens: add a solid token instead.
- **Status is colour plus words**: green "À jour", amber one month owed, red two or more, grey
  "Sans tarif" (no price set) or « Gratuit » (free on purpose, decision 0011). Never colour
  alone.
- **Type**: Atkinson Hyperlegible for text, Bricolage Grotesque (`font-display`) for titles and
  figures. Digits always come from Bricolage through the `Ardoise Digits` face in `index.css`,
  because Atkinson slashes its zero. Both bundled via `@fontsource`; no request to Google.
- **Theme follows the device** unless chosen in Réglages (`lib/theme.tsx`, mirrored by the
  pre-paint script in `index.html`).

## Motion

Slight, and only where it answers "where did this come from?" or "did that work?"; all of it in
`tailwind.config.js` (`animate-*`), none longer than about a quarter of a second, all switched off
under "reduce motion":

- dialogs rise as a sheet on a phone and fade in from `sm` (`Modal`);
- the payment confirmation slides in, draws its check mark and fades out;
- a pill, a month tile or the status card pops or fades once when what it shows changes
  (`useFlashOnChange`), never on first display;
- buttons and rows answer a tap with a slight press;
- a first load shows `Skeleton` shapes; later refreshes keep the current data until the new
  lands.

No page transitions, counting-up numbers, bars that grow on every visit, bouncing or looping. Add
to this list deliberately.

## Dialogs

Reuse `Modal` for any overlay: it makes `aria-modal="true"` true. A question before a save goes
in the page with `ConfirmBox`, never `window.confirm`: a browser pop-up looks foreign in the
installed app. Focus moves to the first field
(not the × button), with the caret at the end of a textarea already filled in (a task to
complete). **On a touch screen it moves to the panel instead** (decision 0024): a focused field
opens the keyboard, which hides half of a sheet that opens filled in. A sheet that loads its
fields after opening (the payment form for a chosen student) starts on the panel everywhere. A sheet whose job is typing
passes `focusField` to keep the field (`TaskSheet`, renaming a group); a new sheet doesn't, unless
typing is all it is for. The payment sheet's student picker isn't one any more (decision 0026): it opens
on the list, and its search and group filter sit behind buttons on a touch screen. Tab wraps inside the panel, closing returns focus to the opener, and the page behind
can't scroll.

**The bottom of every sheet and long form is an `ActionBar`** (decision 0021), pinned to the
bottom of what scrolls: the sheet's bottom edge, or above the tab bar on a page (`page`, outside
any `Card`, whose `overflow-hidden` stops it pinning). It holds the main button, full width, with
« Annuler » as text under it, or a `ConfirmBox` in its place when a save needs a question; never
more. On a page the band has no « Annuler » (the page's « ‹ » goes back, and the band stays short
enough not to hide the field a question is about). Its margins are `!important`: a form spaced
with `space-y-*` would otherwise override them. The sheet keeps `scroll-pb` room for the bar, and
the field being typed in is brought back into view when the keyboard opens. A line about the main button (the offline « gardé sur le téléphone », a price change
reaching students) goes inside the bar, above it. Deletes, « Retirer » and other rare actions stay
in the body and ask through the bar. A sheet with nothing to do (the « ⋯ » menu, a month in view)
has no bar. Questions are answered « Oui, <verbe> » / « Non, revenir », the acting answer first,
full width; `ConfirmBox` scrolls itself into view clear of the tab bar. `Modal` fills the visible
viewport (`visualViewport`), so the keyboard never covers the bar, scrolls inside itself, and is
centred on a computer, never taller than the window.

## Tests

Vitest + Testing Library on jsdom. `src/test/setup.ts` loads the **real i18n singleton** (so a
missing key fails a test rather than rendering its name), resets the locale to English, and clears
jsdom's `localStorage` after each test. Node's own `localStorage` (Node 25+) is switched off for
the workers in `vite.config.ts`: don't stub `localStorage` per file. `src/test/render.tsx` wraps a
component in a router; mock the API with `vi.spyOn(endpoints, "…")`, never by stubbing `fetch` in a
screen test.

Test **logic and behaviour the teacher would notice**: formatting and locale, the client's two
error shapes, the state machines, and components that make decisions (explicit-null in the edit
form, the pack level warning, the attention block, the write-off flow…). Rendering a `<Card>` and
asserting it has a border is not a test.

Two traps the suite found, worth remembering:

- `Error`'s constructor assigns `message` as an own property, which shadows a prototype getter:
  compute it in the constructor, don't override with a getter.
- A `required` input blocks submission before any handler runs, so a custom "required" message is
  only reachable for whitespace-only input; test each path separately.
