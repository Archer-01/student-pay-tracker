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
import { TaskSheet } from "../components/tasks/TaskSheet";
import { useMoneyFacts } from "../lib/useMoneyFacts";
import { usePunctualityText } from "../lib/punctuality";
import { FilterIcon, PlusIcon, SearchIcon } from "../components/icons";

/**
 * "all", "owing" and "punctuality" are current students; "left" is everyone who has left; a
 * number is a class.
 */
type Filter = "all" | "owing" | "punctuality" | "left" | number;

/**
 * Everyone, one line each, alphabetical so a name is where you expect it. One line of pills:
 * "Tous" and "Impayés" with their counts (what the teacher uses every week), and « Filtrer »,
 * which unfolds the rest (« Ponctualité », each group, « Anciens ») and folds again once one is
 * chosen; the one chosen shows under the line with its whole name and a ✕ (issue #20, same
 * pattern as the payment sheet's group filter). The default list is the current year. The search is a
 * magnifier in the header that opens its field (issue #20): a box always open took a row of the
 * first screen, and was an easy field to tap by accident, which opened the keyboard.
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
  // Offline, « + Élève » opens a task already worded instead (decision 0028).
  const [noting, setNoting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);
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
  const menuChips: { value: Filter; label: string }[] = [
    { value: "punctuality", label: t("students.filters.punctuality") },
    ...(classes.data ?? []).map((c) => ({ value: c.id as Filter, label: classLabel(c) })),
    { value: "left", label: t("students.filters.left") },
  ];
  // What the menu has on, shown under the line while the menu is shut. A class the list of
  // classes doesn't (yet) know still shows, as « Groupe »: the filter is on whatever the answer.
  const inMenu = filter !== "all" && filter !== "owing";
  const onLabel = !inMenu
    ? null
    : (menuChips.find((c) => c.value === filter)?.label ?? t("students.filters.group"));

  /** Chosen (or taken off): the menu folds, and focus goes back to « Filtrer », or it would fall
      to the page behind. */
  const choose = (value: Filter) => {
    flushSync(() => {
      setFilter(value);
      setMenuOpen(false);
    });
    menuRef.current?.focus();
  };
  // Visibly smaller than a tap target, which stays 44px tall: `min-h-9` is 38px (the root is
  // 17px) and the ::before, placed from inside the 2px border, reaches 3px past the pill with
  // `-inset-y-[0.3rem]`. Rows are 8px apart, so no two areas overlap. `max-w-full`: a long group
  // name is cut short rather than widening the page.
  const pill = (on: boolean) =>
    `relative min-h-9 max-w-full whitespace-nowrap rounded-full border-2 px-3 text-[0.8125rem] font-bold before:absolute before:inset-x-0 before:-inset-y-[0.3rem] before:content-[''] ${
      on ? "border-brand bg-brand text-brand-ink" : "border-line bg-surface text-ink"
    }`;
  const chip = ({ value, label }: { value: Filter; label: string }) => (
    <button
      key={String(value)}
      type="button"
      role="radio"
      aria-checked={filter === value}
      // Buttons, not radio inputs: choosing the one already chosen must fold the menu too.
      onClick={() => {
        if (menuChips.some((c) => c.value === value)) return choose(value);
        setMenuOpen(false);
        setFilter(value);
      }}
      className={pill(filter === value)}
    >
      <span className="block truncate">{label}</span>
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
              pills. Offline the student can't be enrolled (the server's rules decide), so it opens a
              task worded « Inscrire un élève : », to do back online (« noter pour plus tard »,
              decisions 0020 and 0028). The button stays where it is, so nothing moves. */}
          {readOnly ? (
            <button
              type="button"
              onClick={() => setNoting(true)}
              className="flex min-h-11 items-center gap-2 whitespace-nowrap rounded-xl bg-brand px-4 font-bold text-brand-ink hover:opacity-90"
            >
              <PlusIcon className="h-5 w-5" />
              <span className="sm:hidden">{t("students.addShort")}</span>
              <span className="hidden sm:inline">{t("students.add")}</span>
            </button>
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

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label={t("students.filters.label")} className="contents">
            {chip({ value: "all", label: counted("allCount", "all") })}
            {chip({ value: "owing", label: counted("owingCount", "owing") })}
          </div>
          <button
            ref={menuRef}
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-expanded={menuOpen}
            className={`${pill(false)} flex items-center gap-1.5 ${menuOpen ? "!border-brand" : ""}`}
          >
            <FilterIcon className="h-4 w-4 shrink-0" />
            {t("students.filters.button")}
          </button>
        </div>
        {menuOpen && (
          <div role="radiogroup" aria-label={t("students.filters.menuLabel")} className="flex flex-wrap gap-2">
            {menuChips.map(chip)}
          </div>
        )}
        {onLabel && !menuOpen && (
          <button
            type="button"
            onClick={() => choose("all")}
            aria-label={t("students.filters.clear", { name: onLabel })}
            className={`${pill(true)} flex max-w-full items-center gap-2 self-start`}
          >
            <span className="truncate">{onLabel}</span>
            <span aria-hidden="true">✕</span>
          </button>
        )}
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

      {noting && (
        <TaskSheet
          presetText={t("students.noteLater")}
          onClose={() => setNoting(false)}
          onDone={() => setNoting(false)}
        />
      )}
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
