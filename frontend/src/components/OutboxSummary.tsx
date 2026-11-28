import { useContext } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AuthContext } from "../lib/authContext";
import { removeEntry, sumAmounts, useOutbox, type OutboxEntry } from "../lib/outbox";
import { formatMoney } from "../lib/money";
import { formatDate, formatDayMonth, formatMonthTitle, localIso } from "../lib/dates";
import { Button } from "./ui";
import i18n from "../i18n";

/**
 * Accueil's word on the payments kept on the phone (decision 0017): those waiting to be sent,
 * apart from the figures (the server doesn't have them yet), and those the server refused, each
 * with its reason, kept until the teacher has checked it.
 */
export function OutboxSummary() {
  const { t } = useTranslation();
  const user = useContext(AuthContext)?.user;
  const entries = useOutbox().filter((e) => user && e.account === user.id);
  const waiting = entries.filter((e) => !e.refused);
  const refused = entries.filter((e) => e.refused);
  if (entries.length === 0) return null;

  return (
    <>
      {/* What needs the teacher first; what waits is expected and only to know about. */}
      {refused.length > 0 && (
        <section aria-labelledby="outbox-refused" className="flex flex-col gap-3 rounded-2xl bg-bad-soft p-4 text-ink">
          <h2 id="outbox-refused" className="font-bold text-bad">
            {t("outbox.refusedTitle", { count: refused.length })}
          </h2>
          <ul className="flex flex-col gap-3">
            {refused.map((e) => (
              <Refused key={e.key} entry={e} />
            ))}
          </ul>
        </section>
      )}
      {waiting.length > 0 && (
        <section aria-labelledby="outbox-waiting" className="flex flex-col gap-2 rounded-2xl bg-brand-soft p-4 text-ink">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="outbox-waiting" className="font-bold text-brand">
              {t("outbox.waitingTitle", { count: waiting.length })}
            </h2>
            <span className="shrink-0 font-bold text-brand">{formatMoney(sumAmounts(waiting.map((e) => e.amount)))}</span>
          </div>
          <p className="text-sm">{t("outbox.waitingText", { count: waiting.length })}</p>
          <WaitingSince oldest={waiting.map((e) => e.queuedAt).sort()[0]!} />
          <ul className="flex flex-col text-sm">
            {waiting.map((e) => (
              <li key={e.key} className="flex justify-between gap-3 py-1">
                <span className="min-w-0 truncate">
                  <span className="font-bold">{e.studentName}</span> · {formatMonthTitle(e.forMonth)}
                </span>
                <span className="shrink-0 font-bold">{formatMoney(e.amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Refused({ entry }: { entry: OutboxEntry }) {
  const { t } = useTranslation();
  return (
    <li className="flex flex-col gap-2 rounded-xl bg-surface p-3">
      {/* The month on a line of its own: it is what the teacher has to check, never cut off. */}
      <Link
        to={`/students/${entry.studentId}?month=${entry.forMonth}`}
        className="flex min-h-11 items-center justify-between gap-3"
      >
        <span className="min-w-0">
          <span className="block font-bold">{entry.studentName}</span>
          <span className="block text-sm">{formatMonthTitle(entry.forMonth)}</span>
        </span>
        <span className="shrink-0 font-bold">{formatMoney(entry.amount)}</span>
      </Link>
      <p className="text-sm text-muted">{t("outbox.refusedPaidOn", { date: formatDate(entry.paidDate) })}</p>
      <p className="text-sm">{entry.refused?.message}</p>
      <Button variant="secondary" onClick={() => removeEntry(entry.key)} className="sm:self-start">
        {t("outbox.dismiss")}
      </Button>
    </li>
  );
}

/**
 * How long the oldest waiting payment has waited. Payments only go when Ardoise is open and online
 * (no background sending on iOS), so one left for days is said plainly, in bold from two days.
 */
function WaitingSince({ oldest, now = new Date() }: { oldest: string; now?: Date }) {
  const { t } = useTranslation();
  const day = localIso(new Date(oldest));
  const today = localIso(now);
  const days = Math.round((Date.parse(`${today}T00:00:00`) - Date.parse(`${day}T00:00:00`)) / 86_400_000);
  const since =
    days <= 0
      ? t("outbox.since.today")
      : days === 1
        ? t("outbox.since.yesterday")
        : days < 7
          ? t("outbox.since.weekday", {
              day: new Intl.DateTimeFormat(i18n.language, { weekday: "long" }).format(new Date(`${day}T00:00:00`)),
            })
          : t("outbox.since.date", { date: formatDayMonth(day) });
  return (
    <p className={`text-sm ${days >= 2 ? "font-bold text-warn" : ""}`}>
      {since}
      {days >= 2 && ` ${t("outbox.since.openOnline")}`}
    </p>
  );
}
