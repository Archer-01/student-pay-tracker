import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Avatar } from "./people";
import type { BackState } from "../lib/back";

/**
 * One student on one line: initials, the name, a grey line of facts, and something on the right
 * (usually an `OwedPill`). The same row everywhere a list of students appears, so a teacher
 * learns to read it once.
 */
export function StudentRow({
  to,
  name,
  facts,
  right,
  backLabel,
}: {
  to: string;
  name: string;
  /** What the student page's « ‹ » says to come back here, when the page's name isn't enough (a group). */
  backLabel?: string;
  /** Short facts joined into the grey line, e.g. months unpaid, lateness, class. Falsy ones are skipped. */
  facts: (string | null | undefined | false)[];
  right?: ReactNode;
}) {
  // The page this row is on, filters and search included, so the student page's « ‹ » goes back
  // here rather than always to Élèves (decision 0021): see `backTo` in `lib/back.ts`.
  const location = useLocation();
  const from: BackState = { from: location.pathname + location.search, fromLabel: backLabel };
  return (
    <li>
      <Link to={to} state={from} className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-ground active:bg-line">
        <Avatar name={name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold">{name}</span>
          {/* Two lines before cutting, not one: the fact that matters (« Attendu mercredi 2 déc. »,
              « Retard moyen : 33 j ») was the part cut off on a phone (decision 0021). */}
          <span className="line-clamp-2 text-sm text-muted">{facts.filter(Boolean).join(" · ")}</span>
        </span>
        {right}
      </Link>
    </li>
  );
}

/**
 * The list a set of `StudentRow`s sits in. `flush` when it already sits in a card (a folded
 * line on Accueil): no second border, its rows reaching the card's edges.
 */
export function StudentRows({ label, children, flush = false }: { label?: string; children: ReactNode; flush?: boolean }) {
  return (
    <ul
      aria-label={label}
      className={
        flush
          ? "-mx-4 divide-y divide-line border-y border-line"
          : "divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface"
      }
    >
      {children}
    </ul>
  );
}
