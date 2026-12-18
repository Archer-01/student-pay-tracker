import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { listClasses, listStudents } from "../api/endpoints";
import { matchesName } from "../lib/search";
import { classLabel } from "../lib/classes";
import type { StudentListItem } from "../api/types";
import { useApi, type AsyncState } from "../lib/useApi";
import { useDebounced } from "../lib/useDebounced";
import { usePaymentsVersion } from "../lib/paymentSheetContext";
import { useReadOnly } from "../lib/connectivity";
import { AsyncView } from "../components/ui";
import { OwedPill, PunctualityPill } from "../components/people";
import { StudentRow, StudentRows } from "../components/StudentRow";
import { useMoneyFacts } from "../lib/useMoneyFacts";
import { usePunctualityText } from "../lib/punctuality";
import { PlusIcon, SearchIcon } from "../components/icons";

/**
 * "all", "owing" and "punctuality" are current students; "left" is everyone who has left; a
 * number is a class.
 */
type Filter = "all" | "owing" | "punctuality" | "left" | number;

/**
 * Everyone, one line each, alphabetical so a name is where you expect it. Two rows of
 * chips replace the four crammed filters: "Impayés" is one tap, each class is one
 * tap, and former students sit behind "Anciens" so the default list is the current year. Every
 * chip shows on a phone; the first row says how many students there are and how many owe.
 */
export function StudentsList() {
  const { t } = useTranslation();
  // In the address, not in state: coming back from a student (« ‹ Élèves ») finds the list as it
  // was left, filter and search included (decision 0021). Replaced, not pushed: no history entry
  // per keystroke.
  const [params, setParams] = useSearchParams();
  const filter = parseFilter(params.get("filter"));
  const search = params.get("q") ?? "";
  const setParam = (key: string, value: string | null) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === null || value === "") next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );
  const setFilter = (value: Filter) => setParam("filter", value === "all" ? null : String(value));
  const setSearch = (value: string) => setParam("q", value);
  const q = useDebounced(search.trim(), 250);
  // Open when the address holds a search (coming back from a student), closed otherwise. Closes
  // by itself when left empty, so the row is only there while it is being used.
  const [searching, setSearching] = useState(search !== "");
  const searchRef = useRef<HTMLInputElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  /** Put the row away if the field is still empty and unfocused. Not on the blur itself: a tap on
      a chip or a row blurs the field first, the row's removal moves the page up about 70px before
      the tap ends, and the tap lands on something else and is lost (found on a phone-sized
      viewport). A moment later the tap is over. */
  const closeIfEmpty = () => {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      const input = searchRef.current;
      // No `setSearch("")`: the address already holds no `q` for an empty field, and this closure's
      // copy of the address is from before the tap, so writing it back would undo a chip just chosen.
      if (input && input.value.trim() === "" && document.activeElement !== input) setSearching(false);
    }, CLOSE_DELAY_MS);
  };
  /** Inside the tap itself: iOS only opens the keyboard for a focus made during the gesture. */
  const openSearch = () => {
    window.clearTimeout(closeTimer.current);
    flushSync(() => setSearching(true));
    searchRef.current?.focus();
  };
  const moneyFacts = useMoneyFacts();
  const punctualityText = usePunctualityText();
  const readOnly = useReadOnly();

  // Refreshes after a payment taken from the shared sheet, wherever it was opened.
  const paymentsVersion = usePaymentsVersion();
  // The current students, fetched once whichever chip is picked: the chips count them, and a
  // class is filtered here rather than by the server so the counts stay put. Searched here too,
  // not by the server: the same address as the offline copy, so a search works without a
  // connection (`offlineWarmup.ts`).
  const current = useApi(() => listStudents({ status: "active" }), [paymentsVersion]);
  // Former students only once "Anciens" is picked. Until then this resolves to null, which reads
  // as still loading, so a first tap never flashes "no students" before the rows arrive.
  const showingLeft = filter === "left";
  // A name typed under « Tous » finds former students too: the teacher looks for a name, not for
  // whether they still come (and a former student who owes is often who they look for).
  const searchingAll = filter === "all" && q !== "";
  const needFormer = showingLeft || searchingAll;
  const former = useApi(
    () => (needFormer ? listStudents({ status: "inactive" }) : Promise.resolve(null)),
    [needFormer, paymentsVersion],
  );
  const formerFound =
    searchingAll && former.status === "success" && former.data
      ? former.data.filter((s) => matchesName(s.full_name, q)).sort((a, b) => a.full_name.localeCompare(b.full_name))
      : [];
  const state = showingLeft ? asLoaded(former) : current;
  // Class chips. A failure here must not blank the page; the chips simply don't appear.
  const classes = useApi(() => listClasses(), []);

  const counted = (key: "allCount" | "owingCount", plain: "all" | "owing") =>
    current.status === "success"
      ? t(`students.filters.${key}`, { count: shown(current.data, plain, q).length })
      : t(`students.filters.${plain}`);
  const firstRow: { value: Filter; label: string }[] = [
    { value: "all", label: counted("allCount", "all") },
    { value: "owing", label: counted("owingCount", "owing") },
    { value: "punctuality", label: t("students.filters.punctuality") },
  ];
  const secondRow: { value: Filter; label: string }[] = [
    ...(classes.data ?? []).map((c) => ({ value: c.id as Filter, label: classLabel(c) })),
    { value: "left", label: t("students.filters.left") },
  ];
  const chip = ({ value, label }: { value: Filter; label: string }) => (
    <button
      key={String(value)}
      type="button"
      role="radio"
      aria-checked={filter === value}
      onClick={() => setFilter(value)}
      className={`min-h-11 whitespace-nowrap rounded-full border-2 px-3 text-sm font-bold ${
        filter === value ? "border-brand bg-brand text-brand-ink" : "border-line bg-surface text-ink"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-display text-3xl font-extrabold tracking-tight">
          {t("pages.students")}
          {state.status === "success" && (
            <span className="ml-2 text-lg font-bold text-muted">{shown(state.data, filter, q).length}</span>
          )}
        </h1>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label={t("students.search")}
            aria-expanded={searching}
            onClick={openSearch}
            // Keeps focus where it is: tapped while the field is open and empty, the field would
            // lose focus, close, and the tap would open it again.
            onMouseDown={(e) => e.preventDefault()}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border-2 border-line bg-surface text-ink"
          >
            <SearchIcon className="h-5 w-5" />
          </button>
          {/* In the header, as on every list (decision 0021): no floating button over the rows'
              pills. Greyed out offline rather than hidden, so nothing moves. */}
          {readOnly ? (
            <span
              aria-disabled="true"
              className="flex min-h-11 cursor-not-allowed items-center gap-2 whitespace-nowrap rounded-xl bg-brand px-4 font-bold text-brand-ink opacity-50"
            >
              <PlusIcon className="h-5 w-5" />
              <span className="sm:hidden">{t("students.addShort")}</span>
              <span className="hidden sm:inline">{t("students.add")}</span>
            </span>
          ) : (
            <Link
              to="/students/new"
              className="flex min-h-11 items-center gap-2 whitespace-nowrap rounded-xl bg-brand px-4 font-bold text-brand-ink hover:opacity-90"
            >
              <PlusIcon className="h-5 w-5" />
              <span className="sm:hidden">{t("students.addShort")}</span>
              <span className="hidden sm:inline">{t("students.add")}</span>
            </Link>
          )}
        </div>
      </div>

      {searching && (
        <label className="flex min-h-12 items-center gap-2 rounded-xl border-2 border-line bg-surface px-3 focus-within:border-brand">
          <SearchIcon className="h-5 w-5 shrink-0 text-muted" />
          <input
            ref={searchRef}
            type="search"
            aria-label={t("pay.searchStudent")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onFocus={() => window.clearTimeout(closeTimer.current)}
            onBlur={closeIfEmpty}
            placeholder={t("pay.searchStudent")}
            className="min-h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-placeholder"
          />
        </label>
      )}

      {/* Two rows that wrap rather than one that scrolls sideways, which hid the classes and
          "Anciens" off the edge of a phone. Smaller type is meant to keep the first row on one
          line at 375px with two-digit counts (by estimate); a longer one wraps, never hides. */}
      <div role="radiogroup" aria-label={t("students.filters.label")} className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">{firstRow.map(chip)}</div>
        <div className="flex flex-wrap gap-2">{secondRow.map(chip)}</div>
      </div>

      <AsyncView
        state={state}
        onRetry={state.reload}
        isEmpty={(rows) => shown(rows, filter, q).length === 0 && formerFound.length === 0}
        emptyMessage={t(filter === "owing" ? "home.allPaid" : "students.empty")}
      >
        {(rows) => (
          <StudentRows label={t("pages.students")}>
            {[...shown(rows, filter, q), ...formerFound].map((s) => (
              <StudentRow
                key={s.id}
                to={`/students/${s.id}`}
                name={s.full_name}
                facts={[
                  // Said first when a search mixes them in with current students.
                  searchingAll && s.status === "inactive" && t("student.leftTitle"),
                  ...(filter === "punctuality" && s.average_days_late !== null
                    ? [punctualityText(s.average_days_late)]
                    : moneyFacts({ monthsOverdue: s.months_overdue, drift: s.cumulative_drift })),
                  typeof filter !== "number" &&
                    (s.school_class ? classLabel(s.school_class) : t("classes.unassigned")),
                  s.is_repeating && t("student.repeatingShort"),
                ]}
                right={
                  filter === "punctuality" ? (
                    <PunctualityPill averageDaysLate={s.average_days_late} />
                  ) : (
                    <OwedPill
                      monthsOverdue={s.months_overdue}
                      amountOwed={s.amount_owed}
                      priceStatus={s.price_status}
                    />
                  )
                }
              />
            ))}
          </StudentRows>
        )}
      </AsyncView>

    </div>
  );
}

/** Long enough for a tap that blurred the field to finish, short enough not to be noticed. */
const CLOSE_DELAY_MS = 250;

/** A filter from the address: a known word or a class id; anything else is « Tous ». */
function parseFilter(raw: string | null): Filter {
  if (raw === "owing" || raw === "punctuality" || raw === "left") return raw;
  if (raw && /^\d+$/.test(raw)) return Number(raw);
  return "all";
}

/**
 * The rows a filter shows, in the order it shows them: who owes most first for "owing", the
 * latest payers first for "punctuality" (students with nothing due yet left out), the class's
 * students for a class, alphabetical otherwise. `Number` only compares amounts; nothing is
 * computed from them.
 */
function shown(all: StudentListItem[], filter: Filter, query: string): StudentListItem[] {
  const rows = all.filter((s) => matchesName(s.full_name, query));
  if (typeof filter === "number") {
    return rows
      .filter((s) => s.school_class?.id === filter)
      .sort((a, b) => a.full_name.localeCompare(b.full_name));
  }
  if (filter === "punctuality") {
    return rows
      .filter((s) => s.average_days_late !== null)
      .sort(
        (a, b) => (b.average_days_late ?? 0) - (a.average_days_late ?? 0) || a.full_name.localeCompare(b.full_name),
      );
  }
  if (filter === "owing") {
    return rows
      .filter((s) => s.months_overdue > 0)
      .sort((a, b) => Number(b.amount_owed) - Number(a.amount_owed) || a.full_name.localeCompare(b.full_name));
  }
  return [...rows].sort((a, b) => a.full_name.localeCompare(b.full_name));
}

/** A fetch that answered "nothing asked yet" (null) reads as still loading. */
function asLoaded<T>(state: AsyncState<T | null> & { reload: () => void }): AsyncState<T> & { reload: () => void } {
  if (state.status === "success" && state.data === null) return { status: "loading", reload: state.reload };
  return state as AsyncState<T> & { reload: () => void };
}
