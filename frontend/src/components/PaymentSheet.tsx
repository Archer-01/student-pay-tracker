import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { deletePayment, listStudents } from "../api/endpoints";
import { CLASS_LEVELS, classLabel } from "../lib/classes";
import { isTouchScreen } from "../lib/touchScreen";
import type { ClassBrief, StudentListItem } from "../api/types";
import { useApi } from "../lib/useApi";
import { useDebounced } from "../lib/useDebounced";
import { formatMoney } from "../lib/money";
import { PaymentSheetContext } from "../lib/paymentSheetContext";
import { connectivity, useConnectivity, useReadOnly } from "../lib/connectivity";
import { AuthContext } from "../lib/authContext";
import { allEntriesOf, cancelQueued, forgetSent, useOutboxAll, useWaitingCounts } from "../lib/outbox";
import { sendOutbox } from "../lib/outboxSender";
import { resolveErrorMessage } from "../lib/errors";
import { matchesName } from "../lib/search";
import { AsyncView, Modal } from "./ui";
import { Avatar, OwedPill } from "./people";
import { FilterIcon, SearchIcon } from "./icons";
import { RecordPaymentForm } from "./students/RecordPaymentForm";

type Sheet = { open: false } | { open: true; studentId?: number; month?: string; pickedHere: boolean };

type Toast = {
  /** New for every message, so one replacing another slides in rather than just swapping text. */
  id: number;
  message: string;
  /** An error is said plainly, without the check mark. */
  failed?: boolean;
  /**
   * The payment just recorded, while it can still be taken back: from the server, or, when it
   * was only kept on the phone, from the phone.
   */
  undo?: { studentId: number; cycleNumber: number; sentKey: string } | { queuedKey: string };
  /** The undo is on its way: the message stays until the server has answered. */
  undoing?: boolean;
  leaving: boolean;
};

/**
 * Taking a payment is the app's most frequent job, so it is one sheet reachable from anywhere:
 * the Accueil button, a student's page, the side menu on a computer. Started without a student,
 * it asks who first, with the students who owe at the top.
 */
export function PaymentSheetProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [sheet, setSheet] = useState<Sheet>({ open: false });
  const [version, setVersion] = useState(0);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastId = useRef(0);
  const readOnly = useReadOnly();

  const show = useCallback((next: Omit<Toast, "id" | "leaving">) => {
    toastId.current += 1;
    setToast({ ...next, id: toastId.current, leaving: false });
  }, []);

  // Offline too: a payment taken without a connection is kept on the phone (decision 0017).
  const open = useCallback((studentId?: number, month?: string) => {
    setSheet({ open: true, studentId, month, pickedHere: studentId === undefined });
  }, []);
  const close = useCallback(() => setSheet({ open: false }), []);
  const announce = useCallback(
    (message: string, undo?: Toast["undo"]) => {
      setVersion((v) => v + 1);
      show({ message, undo });
    },
    [show],
  );
  const changed = useCallback((message: string) => announce(message), [announce]);

  // A payment taken by mistake (wrong student, wrong month) is taken back from its confirmation,
  // rather than by finding the month on the student's page.
  const undo = useCallback(
    async (taken: NonNullable<Toast["undo"]>) => {
      if ("queuedKey" in taken) {
        // Only on the phone so far. Once a sending was tried the server may have it, and taking
        // it back is done from the student's page like any payment.
        show(cancelQueued(taken.queuedKey) ? { message: t("pay.undone") } : { message: t("outbox.alreadySent"), failed: true });
        return;
      }
      const { studentId, cycleNumber, sentKey } = taken;
      if (connectivity().mode !== "live") return;
      setToast((current) => current && { ...current, undoing: true, leaving: false });
      try {
        await deletePayment(studentId, cycleNumber);
        // Taken back on purpose: never sent again by « Renvoyer ».
        forgetSent({ key: sentKey });
        changed(t("pay.undone"));
      } catch (err) {
        // Nothing changed, so nothing to refresh: just say why.
        show({ message: resolveErrorMessage(err, t), failed: true });
      }
    },
    [changed, show, t],
  );

  useEffect(() => {
    if (!toast || toast.undoing) return;
    // Fade out for the last 200ms rather than vanishing. A second longer with an undo on offer:
    // time to read the message and still reach the button.
    const timer = toast.leaving
      ? setTimeout(() => setToast(null), 200)
      : setTimeout(() => setToast({ ...toast, leaving: true }), toast.undo ? 5800 : 4800);
    return () => clearTimeout(timer);
  }, [toast]);

  useOutboxSending(show, setVersion);

  const value = useMemo(() => ({ open, version, changed }), [open, version, changed]);

  return (
    <PaymentSheetContext.Provider value={value}>
      {children}
      {sheet.open && (
        <Modal title={t("pay.title")} onClose={close}>
          {sheet.studentId === undefined ? (
            <StudentPicker onPick={(id) => setSheet({ open: true, studentId: id, pickedHere: true })} />
          ) : (
            <RecordPaymentForm
              studentId={sheet.studentId}
              initialMonth={sheet.month}
              onCancel={close}
              onChangeStudent={sheet.pickedHere ? () => setSheet({ open: true, pickedHere: true }) : undefined}
              onSuccess={(amount, name, cycleNumber, sentKey) => {
                const studentId = sheet.studentId!;
                close();
                announce(t("pay.done", { amount: formatMoney(amount), name }), { studentId, cycleNumber, sentKey });
              }}
              onKept={(amount, name, key) => {
                close();
                show({ message: t("outbox.kept", { amount: formatMoney(amount), name }), undo: { queuedKey: key } });
              }}
            />
          )}
        </Modal>
      )}
      {/* Above the tab bar on a phone; bottom corner on a computer. */}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-50 flex justify-center lg:inset-x-auto lg:bottom-6 lg:right-6"
      >
        {toast && (
          <div
            key={toast.id}
            className={`flex items-center gap-2 rounded-2xl bg-ink px-4 py-3 font-bold text-ground shadow-xl ${
              toast.leaving ? "animate-toast-out" : "animate-toast-in"
            }`}
          >
            {!toast.failed && <DrawnCheck />}
            <p>{toast.message}</p>
            {/* Taking a payment back is a write, so not while read only. The container lets taps
                through to the page beneath; only the button catches them. */}
            {toast.undo && ("queuedKey" in toast.undo || !readOnly) && (
              <button
                type="button"
                onClick={() => undo(toast.undo!)}
                disabled={toast.undoing}
                className="pointer-events-auto -my-2 -mr-2 min-h-11 shrink-0 rounded-xl px-3 font-bold text-ground underline underline-offset-4 transition active:scale-[0.97] disabled:opacity-50"
              >
                {t("pay.undo")}
              </button>
            )}
          </div>
        )}
      </div>
    </PaymentSheetContext.Provider>
  );
}

/** Between two tries while payments wait and nothing else has prompted a sending. */
const RETRY_EVERY_MS = 60 * 1000;

/**
 * Sends the payments kept on the phone: when the app opens, comes back on screen, the phone
 * goes online, the server answers again, and every minute while some wait. iOS has no
 * background sending, so this only runs while the app is open (decision 0017).
 */
function useOutboxSending(show: (toast: Omit<Toast, "id" | "leaving">) => void, setVersion: (bump: (v: number) => number) => void) {
  const { t } = useTranslation();
  // Optional, so the sheet still renders on its own in tests; signed out, nothing is sent.
  const user = useContext(AuthContext)?.user;
  const account = user ? user.id : null;
  const live = useConnectivity().mode === "live";
  // Payments, and tasks and ticks kept on the phone (decision 0018).
  const waiting = useOutboxAll().some((e) => e.account === account && !e.refused);

  const flush = useCallback(async () => {
    if (account === null || !allEntriesOf(account).some((e) => !e.refused)) return;
    const { sent, refused, tasksSent = 0, tasksRefused = 0 } = await sendOutbox(account);
    if (sent + refused + tasksSent + tasksRefused === 0) return;
    // Every screen reloads, tasks' included: what was sent leaves the queue first.
    setVersion((v) => v + 1);
    // Tasks go quietly; only a payment sent, or anything refused, is worth a word.
    if (refused > 0) show({ message: t("outbox.refusedToast", { count: refused }), failed: true });
    else if (tasksRefused > 0) show({ message: t("outbox.taskRefusedToast", { count: tasksRefused }), failed: true });
    else if (sent > 0) show({ message: t("outbox.sent", { count: sent }) });
  }, [account, setVersion, show, t]);

  // On opening, on signing in, and each time the server is reached again.
  useEffect(() => {
    if (live) void flush();
  }, [live, flush]);

  useEffect(() => {
    // Not while the phone says it has no network and reads have failed (airplane mode in class):
    // the try could only fail, and a tried entry can no longer be taken back or changed on the
    // phone (decision 0020). A read that just succeeded wins over `onLine`, which can be wrong.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (navigator.onLine === false && connectivity().mode !== "live") return;
      void flush();
    };
    const onOnline = () => void flush();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [flush]);

  // A server that was down comes back without any event: try again now and then. Not while the
  // phone knows it has no network, where it could only fail.
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine !== false) void flush();
    }, RETRY_EVERY_MS);
    return () => clearInterval(timer);
  }, [waiting, flush]);
}

/**
 * The list of who can be paid. On a phone or a tablet it opens as a list and nothing more, so the
 * keyboard doesn't cover it (decision 0026): the search and the group chips are behind two
 * buttons. A computer has no on-screen keyboard to hide, so its search field is there and focused.
 */
function StudentPicker({ onPick }: { onPick: (id: number) => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(() => !isTouchScreen());
  const [filtering, setFiltering] = useState(false);
  const [groupId, setGroupId] = useState<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const filterRef = useRef<HTMLButtonElement>(null);
  const q = useDebounced(query.trim(), 150);
  // The whole list, searched here rather than by the server: the same address as the offline
  // copy (`offlineWarmup.ts`), so the search works without a connection too.
  const state = useApi(() => listStudents({ status: "active" }), []);
  const waitingCounts = useWaitingCounts();
  // Only a group that still has someone to pay counts: a fresh list can drop the one chosen
  // (the last student left, went free), and filtering on it would hide everyone with no sign why.
  const groups = state.status === "success" ? groupsOf(payableFirst(state.data)) : [];
  const group = groups.find((g) => g.id === groupId);
  const matching = (rows: StudentListItem[]) =>
    rows.filter((s) => matchesName(s.full_name, q) && (!group || s.school_class?.id === group.id));
  const onlyFree =
    state.status === "success" && payableFirst(matching(state.data)).length === 0 ? matching(state.data).length : 0;

  /** A group chosen (or « Tous »): the chips fold away, and focus goes back to the button that opened
      them, or it would fall to the page behind the sheet and Tab would leave the dialog. */
  function choose(id: number | null) {
    flushSync(() => {
      setGroupId(id);
      setFiltering(false);
    });
    filterRef.current?.focus();
  }

  /** Inside the tap itself: iOS only opens the keyboard for a focus made during the gesture. */
  function openSearch() {
    flushSync(() => setSearching(true));
    searchRef.current?.focus();
  }

  return (
    // A minimum height on a phone: the sheet is anchored to the bottom, so a short list (one
    // group) would shrink it and carry the two buttons down with it, away from the thumb.
    <div className="flex min-h-[70vh] flex-col gap-4 sm:min-h-0">
      <div className="flex gap-2">
        {searching ? (
          <label className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-xl border-2 border-line bg-surface px-3 focus-within:border-brand">
            <SearchIcon className="h-5 w-5 shrink-0 text-muted" />
            <span className="sr-only">{t("pay.pickStudent")}</span>
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("pay.searchPlaceholder")}
              className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-placeholder"
            />
          </label>
        ) : (
          <button
            type="button"
            onClick={openSearch}
            className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl border-2 border-line bg-surface px-3 font-bold text-ink"
          >
            <SearchIcon className="h-5 w-5 shrink-0 text-muted" />
            {t("pay.searchButton")}
          </button>
        )}
        {/* Without a group to pick, there is nothing to filter by. Always the same button, so it
            never squeezes the search field; the group chosen is shown under it. */}
        {groups.length > 0 && (
          <button
            ref={filterRef}
            type="button"
            onClick={() => setFiltering((open) => !open)}
            aria-expanded={filtering}
            className={`flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 bg-surface px-3 font-bold text-ink ${
              filtering ? "border-brand" : "border-line"
            } ${searching ? "shrink-0" : "flex-1"}`}
          >
            <FilterIcon className="h-5 w-5 shrink-0" />
            {t("pay.filter")}
          </button>
        )}
      </div>
      {/* The group on, with its whole name; one tap takes it off. (While the chips are open they
          show it already.) */}
      {group && !filtering && (
        <button
          type="button"
          onClick={() => choose(null)}
          aria-label={t("pay.filterClear", { group: classLabel(group) })}
          className="flex min-h-11 max-w-full items-center gap-2 self-start rounded-full bg-brand px-4 font-bold text-brand-ink"
        >
          <span className="truncate">{classLabel(group)}</span>
          <span aria-hidden="true">✕</span>
        </button>
      )}
      {filtering && (
        <div role="radiogroup" aria-label={t("pay.filterLabel")} className="flex flex-wrap gap-2">
          {/* Buttons, not radio inputs: choosing the one already chosen must fold the chips too. */}
          {[{ id: null, label: t("students.filters.all") }, ...groups.map((g) => ({ id: g.id, label: classLabel(g) }))].map(
            ({ id, label }) => (
              <button
                key={id ?? "all"}
                type="button"
                role="radio"
                aria-checked={(group?.id ?? null) === id}
                onClick={() => choose(id)}
                className={`min-h-11 max-w-full rounded-full border-2 px-3 text-sm font-bold ${
                  (group?.id ?? null) === id ? "border-brand bg-brand text-brand-ink" : "border-line bg-surface text-ink"
                }`}
              >
                <span className="block truncate">{label}</span>
              </button>
            ),
          )}
        </div>
      )}
      <AsyncView
        state={state}
        onRetry={state.reload}
        // Empty once the free students are left out; if they were all there was, say so.
        isEmpty={(rows) => payableFirst(matching(rows)).length === 0}
        emptyMessage={onlyFree ? t("pay.onlyFree", { count: onlyFree }) : t("students.empty")}
      >
        {(rows) => (
          <ul className="-mx-2 flex flex-col">
            {payableFirst(matching(rows)).map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onPick(s.id)}
                  className="flex min-h-14 w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-ground"
                >
                  <Avatar name={s.full_name} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold">{s.full_name}</span>
                    {s.school_class && (
                      <span className="block truncate text-sm text-muted">
                        {classLabel(s.school_class)}
                      </span>
                    )}
                    {/* The pill is the server's count, which doesn't know about it yet. */}
                    {waitingCounts.has(s.id) && (
                      <span className="block truncate text-sm font-bold text-brand">
                        {t("outbox.rowWaiting", { count: waitingCounts.get(s.id) })}
                      </span>
                    )}
                  </span>
                  <OwedPill monthsOverdue={s.months_overdue} amountOwed={s.amount_owed} priceStatus={s.price_status} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </AsyncView>
    </div>
  );
}

/** The distinct groups of these students, in school order (level, then name). */
function groupsOf(rows: StudentListItem[]): ClassBrief[] {
  const byId = new Map<number, ClassBrief>();
  for (const s of rows) if (s.school_class) byId.set(s.school_class.id, s.school_class);
  return [...byId.values()].sort(
    (a, b) => CLASS_LEVELS.indexOf(a.level) - CLASS_LEVELS.indexOf(b.level) || a.name.localeCompare(b.name),
  );
}

/**
 * Who can be sent a payment: students who owe first, most months first, then everyone else by
 * name. A student free on purpose can't be (decision 0014).
 */
function payableFirst(rows: StudentListItem[]): StudentListItem[] {
  return rows.filter((s) => s.price_status !== "free").sort(
    (a, b) => b.months_overdue - a.months_overdue || a.full_name.localeCompare(b.full_name),
  );
}

/** The payment's confirmation: a check mark that draws itself once the message has arrived. */
function DrawnCheck() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0 text-ok" fill="none" aria-hidden="true">
      <path
        d="M5 12.5l4.5 4.5L19 7.5"
        stroke="currentColor"
        strokeWidth={2.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={24}
        className="animate-draw"
      />
    </svg>
  );
}
