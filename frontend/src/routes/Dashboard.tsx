import { useId, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { getDashboardSummary } from "../api/endpoints";
import type { DashboardSummary } from "../api/types";
import { useApi } from "../lib/useApi";
import { usePaymentSheet } from "../lib/paymentSheetContext";
import { formatMoney, remainingAmount } from "../lib/money";
import {
  formatDayMonth,
  formatMonthInSentence,
  formatMonthTitle,
  formatWeekday,
} from "../lib/dates";
import { AsyncView, Button } from "../components/ui";
import { OwedPill } from "../components/people";
import { StudentRow, StudentRows } from "../components/StudentRow";
import { CheckIcon, ChevronRightIcon, PlusIcon } from "../components/icons";
import { OutboxSummary } from "../components/OutboxSummary";
import { TasksLine } from "../components/tasks/TasksLine";
import { sumAmounts, useWaitingCounts } from "../lib/outbox";
import { toDo } from "../lib/tasks";
import { useTaskList } from "../lib/useTaskList";
import { useReadOnly } from "../lib/connectivity";

/** How many of « À relancer » show before « Voir les N autres » (the worst first). */
const CHASE_SHOWN = 5;

/**
 * Accueil (decision 0021, D3): what needs doing, before anything else. One summary of the month
 * (the detail is in Bilan › Mois), the pay button, the payments kept on the phone (they need
 * the teacher, or warn after two days, so never folded), one « À traiter » line gathering tasks,
 * « À vérifier » and today's payments, then « À relancer », above the fold on a phone. « Cette
 * semaine » and former students who left owing fold into one line each.
 */
export function Dashboard() {
  const { t } = useTranslation();
  const payments = usePaymentSheet();
  const state = useApi(
    () => getDashboardSummary({ limit: 100 }),
    [payments.version],
  );
  const waitingCounts = useWaitingCounts();
  const { tasks } = useTaskList();
  const tasksToDo = tasks ? toDo(tasks).length : 0;
  const [showAllChase, setShowAllChase] = useState(false);

  return (
    <>
      {/* Read from the phone, not the server: shown even when Accueil has nothing stored. */}
      {state.status === "error" && (
        <div className="mb-6 flex flex-col gap-6">
          <OutboxSummary />
        </div>
      )}
      <AsyncView state={state} onRetry={state.reload}>
        {(data) => {
          const attention = attentionItems(data, t);
          const chase = showAllChase
            ? data.top_debtors
            : data.top_debtors.slice(0, CHASE_SHOWN);
          const hidden = data.top_debtors.length - CHASE_SHOWN;
          const toHandle = [
            tasksToDo > 0 && t("tasks.homeCount", { count: tasksToDo }),
            attention.length > 0 &&
              t("home.attentionCount", { count: attention.length }),
            data.recorded_today.length > 0 &&
              t("home.recordedCount", { count: data.recorded_today.length }),
          ].filter((x): x is string => Boolean(x));
          return (
            // One column on a phone, in the order below; two on a computer (decision 0021, D4):
            // the month, the phone's payments and who to chase on the left; what to handle, the
            // week and former students on the right. Each column is `contents` on a phone, so its
            // blocks join one list and `order` keeps « À traiter » before « À relancer ».
            <div className="flex flex-col gap-5 xl:grid xl:grid-cols-2 xl:items-start xl:gap-x-8">
              <h1 className="font-display text-3xl font-extrabold tracking-tight xl:col-span-2">
                {formatMonthTitle(data.as_of.slice(0, 7))}
              </h1>

              <div className="contents xl:flex xl:flex-col xl:gap-5">
                <div className="order-1">
                  <MonthSummary data={data} />
                </div>

                {/* The side menu carries this button on a computer. */}
                <Button
                  onClick={() => payments.open()}
                  className="order-2 min-h-14 w-full text-lg lg:hidden"
                >
                  <PlusIcon className="h-5 w-5" />
                  {t("home.pay")}
                </Button>

                <div className="order-3 flex flex-col gap-5 empty:hidden">
                  <OutboxSummary />
                </div>

                <section className="order-5 flex flex-col gap-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <h2 className="text-lg font-bold">{t("home.chase")}</h2>
                    {data.top_debtors.length > 0 && (
                      <span className="text-sm text-muted">
                        {/* The rows' own total, so it always matches the list under it. */}
                        {t("home.chaseCount", {
                          count: data.top_debtors.length,
                          amount: formatMoney(
                            sumAmounts(
                              data.top_debtors.map((d) => d.amount_owed),
                            ),
                          ),
                        })}
                      </span>
                    )}
                  </div>
                  {data.top_debtors.length === 0 ? (
                    <p className="flex items-center gap-2 rounded-2xl bg-ok-soft p-4 font-bold text-ok">
                      <CheckIcon className="h-5 w-5" />
                      {t("home.allPaid")}
                    </p>
                  ) : (
                    <>
                      <StudentRows label={t("home.chase")}>
                        {chase.map((d) => (
                          <StudentRow
                            key={d.student_id}
                            to={`/students/${d.student_id}`}
                            name={d.name}
                            facts={[
                              // First, so it isn't the part cut off: the figures don't count it yet.
                              waitingCounts.has(d.student_id) &&
                                t("outbox.rowWaiting", {
                                  count: waitingCounts.get(d.student_id),
                                }),
                              // No lateness here: it pushed the class off a phone's line, and
                              // Ponctualité on the student says it better.
                              d.months_overdue > 0 &&
                                t("owed.monthsUnpaid", {
                                  count: d.months_overdue,
                                }),
                              d.class_label,
                            ]}
                            right={
                              <OwedPill
                                monthsOverdue={d.months_overdue}
                                amountOwed={d.amount_owed}
                                priceStatus={d.price_status}
                              />
                            }
                          />
                        ))}
                      </StudentRows>
                      {hidden > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowAllChase(!showAllChase)}
                          aria-expanded={showAllChase}
                          className="flex min-h-11 items-center self-start rounded-xl font-bold text-brand"
                        >
                          {showAllChase
                            ? t("home.showLess")
                            : t("home.showMore", { count: hidden })}
                        </button>
                      )}
                    </>
                  )}
                </section>
              </div>

              <div className="contents xl:flex xl:flex-col xl:gap-5">
                {/* Amber when something is to check: it costs money if left. */}
                {toHandle.length > 0 && (
                  <div className="order-4">
                    <Fold
                      title={t("home.toHandle")}
                      summary={toHandle.join("\u00a0· ")}
                      warn={attention.length > 0}
                    >
                      {attention.length > 0 && <Attention items={attention} />}
                      <TasksLine />
                      <RecordedToday
                        rows={data.recorded_today}
                        asOf={data.as_of}
                      />
                    </Fold>
                  </div>
                )}

                <div className="order-6 empty:hidden">
                  <DueThisWeek rows={data.due_this_week} asOf={data.as_of} />
                </div>

                {data.leavers_with_debt > 0 && (
                  <Link
                    to="/reports/leavers"
                    className="order-7 flex min-h-14 items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 hover:bg-ground"
                  >
                    <span className="flex-1">
                      <span className="block font-bold">
                        {t("home.leavers")}
                      </span>
                      <span className="block text-sm text-muted">
                        {t("home.leaversCount", {
                          count: data.leavers_with_debt,
                        })}
                      </span>
                    </span>
                    <span className="rounded-full bg-bad-soft px-3 py-1 text-sm font-bold text-bad">
                      {formatMoney(data.owed_by_leavers)}
                    </span>
                    <ChevronRightIcon className="h-5 w-5 text-muted" />
                  </Link>
                )}
              </div>
            </div>
          );
        }}
      </AsyncView>
    </>
  );
}

/**
 * The month in one card, leading to Bilan › Mois for the detail (decision 0021; option C of the
 * follow-up): a ring of who has paid this month's fees (« 8/11 payé »), then three figures
 * that each say what they count: cash collected this month (back payments included), the
 * teacher's part of it, and what is still to come for this month's fees. Debts from earlier
 * months aren't here: « À relancer » below gives them. Without fees due this month (summer), only
 * the cash collected.
 */
function MonthSummary({ data }: { data: DashboardSummary }) {
  const { t } = useTranslation();
  const progress = data.this_month;
  const due = progress.students_expected > 0;
  const withShare = Number(data.share_this_month.percent) > 0;
  // The ring is drawn from counts; the amounts shown stay the strings the server sent.
  const fraction = due
    ? Math.min(1, progress.students_settled / progress.students_expected)
    : 0;
  const circumference = 2 * Math.PI * 15.5;
  return (
    <Link
      to="/reports/monthly"
      // Wraps: with the phone's text enlarged, the figures go under the ring rather than over each other.
      className="flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-line bg-surface p-4 hover:bg-ground"
    >
      {due && (
        <span
          role="img"
          aria-label={t("home.monthSettled", {
            count: progress.students_settled,
            total: progress.students_expected,
          })}
          // As big as the labels beside it leave room for: 76 px up to 419 px wide (an iPhone 13 is
          // 390, a Galaxy S24 Ultra 412: at 96 px the amounts touched the card's edge there),
          // 112 px on the larger ones (a Pro Max is 430 px wide).
          className="relative h-[4.5rem] w-[4.5rem] shrink-0 min-[420px]:h-28 min-[420px]:w-28"
        >
          <svg
            viewBox="0 0 36 36"
            className="h-full w-full -rotate-90"
            aria-hidden="true"
          >
            <circle
              cx="18"
              cy="18"
              r="15.5"
              fill="none"
              strokeWidth="4"
              className="stroke-line"
            />
            <circle
              cx="18"
              cy="18"
              r="15.5"
              fill="none"
              strokeWidth="4"
              strokeLinecap="round"
              strokeDasharray={`${fraction * circumference} ${circumference}`}
              className="stroke-brand"
            />
          </svg>
          <span
            className="absolute inset-0 flex flex-col items-center justify-center leading-tight"
            aria-hidden="true"
          >
            <span className="font-display text-xl font-extrabold tracking-tight min-[420px]:text-3xl">
              {progress.students_settled}/{progress.students_expected}
            </span>
            <span className="text-xs text-muted min-[420px]:text-sm">
              {t("home.ringPaid")}
            </span>
          </span>
        </span>
      )}
      <dl className="grid min-w-0 flex-1 basis-[12rem] grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1.5">
        <dt>{t("home.ringCollected")}</dt>
        <dd className="whitespace-nowrap text-right font-display text-xl font-extrabold tracking-tight">
          {formatMoney(data.total_collected_this_month)}
        </dd>
        {withShare && (
          <>
            <dt className="text-sm text-muted">
              {t("home.ringYours")}
            </dt>
            <dd className="whitespace-nowrap text-right font-display font-extrabold text-brand">
              {formatMoney(data.share_this_month.teacher)}
            </dd>
          </>
        )}
        {due && (
          <>
            <dt className="text-sm text-muted">
              {t("home.ringLeft")}
            </dt>
            <dd className="whitespace-nowrap text-right font-display font-extrabold">
              {formatMoney(
                remainingAmount(progress.expected, progress.settled),
              )}
            </dd>
          </>
        )}
      </dl>
    </Link>
  );
}

/**
 * A line that opens on a tap to show what it gathers: its title, a summary of what is inside,
 * and a chevron that turns. Amber (`warn`) when something inside needs checking.
 */
function Fold({
  title,
  summary,
  warn = false,
  children,
}: {
  title: string;
  summary: string;
  warn?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section
      className={`overflow-hidden rounded-2xl ${warn ? "bg-warn-soft" : "border border-line bg-surface"}`}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className={`block font-bold ${warn ? "text-warn" : ""}`}>
            {title}
          </span>
          <span className="block text-sm text-ink">{summary}</span>
        </span>
        <ChevronRightIcon
          className={`h-5 w-5 shrink-0 text-muted motion-safe:transition-transform ${open ? "rotate-90" : ""}`}
        />
      </button>
      {open && (
        <div id={id} className="flex flex-col gap-4 px-4 pb-4">
          {children}
        </div>
      )}
    </section>
  );
}

/** Who falls due in the next seven days and hasn't paid yet, soonest first. */
function DueThisWeek({
  rows,
  asOf,
}: {
  rows: DashboardSummary["due_this_week"];
  asOf: string;
}) {
  const { t } = useTranslation();
  if (rows.length === 0) return null;
  const tomorrow = nextDay(asOf);
  const when = (due: string) =>
    due === asOf
      ? t("home.dueToday")
      : due === tomorrow
        ? t("home.dueTomorrow")
        : t("home.dueOn", { day: formatWeekday(due) });
  // Folded into one line with its count and total (decision 0021): who to expect matters, but
  // less than who to chase, above it.
  const total = formatMoney(sumAmounts(rows.map((d) => d.amount)));
  return (
    <Fold
      title={t("home.week")}
      summary={`${t("home.weekCount", { count: rows.length })}\u00a0· ${total}`}
    >
      <StudentRows label={t("home.week")} flush>
        {rows.map((d) => (
          <StudentRow
            key={`${d.student_id}-${d.due_date}`}
            to={`/students/${d.student_id}`}
            name={d.name}
            facts={[when(d.due_date), d.class_label]}
            right={<AmountPill amount={d.amount} />}
          />
        ))}
      </StudentRows>
    </Fold>
  );
}

/**
 * Payments typed in today, newest first, so a typo is caught the same day: a back payment
 * recorded today is here too. Each row opens the student on the month it paid for, where it
 * can be corrected. Hidden when nothing was recorded.
 */
function RecordedToday({
  rows,
  asOf,
}: {
  rows: DashboardSummary["recorded_today"];
  asOf: string;
}) {
  const { t } = useTranslation();
  const readOnly = useReadOnly();
  if (rows.length === 0) return null;
  const label = t("home.recordedToday");
  return (
    <section className="flex flex-col gap-3">
      {/* Inside « À traiter »: a heading like « À vérifier »'s, the rows to the card's edges. */}
      <h3 className="font-bold">
        {label} · {rows.length}
      </h3>
      <StudentRows label={label} flush>
        {rows.map((p) => (
          <StudentRow
            key={`${p.student_id}-${p.cycle_number}`}
            to={`/students/${p.student_id}?month=${p.for_month}`}
            name={p.name}
            facts={[
              formatMonthTitle(p.for_month),
              // Paid today goes without saying.
              p.paid_date !== asOf &&
                t("home.paidOn", { date: formatDayMonth(p.paid_date) }),
            ]}
            right={<AmountPill amount={p.amount} />}
          />
        ))}
      </StudentRows>
      {/* Corrections need a connection: offline the hint would promise what the tap can't do. */}
      {!readOnly && (
        <p className="text-sm text-muted">{t("home.recordedTodayHint")}</p>
      )}
    </section>
  );
}

/** An amount with no verdict attached, unlike `OwedPill`. */
function AmountPill({ amount }: { amount: string }) {
  return (
    <span className="whitespace-nowrap rounded-full bg-brand-soft px-3 py-1 text-sm font-bold text-brand">
      {formatMoney(amount)}
    </span>
  );
}

/** "2026-11-30" → "2026-12-01", by the calendar, not by adding milliseconds. */
function nextDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

type AttentionItem = { id: string; to: string; text: string; action: string };

/**
 * Data problems that quietly cost money, each with the link that fixes it: last month's school
 * share still to hand over, a student with no price, a student marked gone with no date.
 */
function attentionItems(data: DashboardSummary, t: TFunction): AttentionItem[] {
  const pending = data.school_share_pending;
  return [
    // Last month's share for the school, until it is handed over (Bilan › École).
    ...(pending
      ? [
          {
            id: `share-${pending.year}-${pending.month}`,
            to: "/reports/school",
            text: t("home.sharePending", {
              month: formatMonthInSentence(
                `${pending.year}-${String(pending.month).padStart(2, "0")}`,
              ),
              amount: formatMoney(pending.remaining),
            }),
            action: t("home.handOver"),
          },
        ]
      : []),
    ...data.unbilled_students.map((s) => ({
      id: String(s.student_id),
      to: `/students/${s.student_id}`,
      text: t("home.noPrice", { name: s.name }),
      action: t("home.choosePack"),
    })),
    ...data.missing_leave_date.map((s) => ({
      id: String(s.student_id),
      to: `/students/${s.student_id}`,
      text: t("home.leftNoDate", { name: s.name }),
      action: t("home.fix"),
    })),
  ];
}

/** « À vérifier », inside « À traiter »: each problem with the link that fixes it. */
function Attention({ items }: { items: AttentionItem[] }) {
  const { t } = useTranslation();
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-bold text-warn">{t("home.attention")}</h3>
      <ul className="flex flex-col gap-2">
        {items.map((item) => (
          <li
            key={`${item.id}-${item.action}`}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
          >
            <span className="text-ink">{item.text}</span>
            <Link
              to={item.to}
              className="min-h-11 content-center font-bold text-warn underline"
            >
              {item.action}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
