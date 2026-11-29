import { useState } from "react";
import { useTranslation } from "react-i18next";
import { getAnnualReport, downloadAnnualReportPdf } from "../api/endpoints";
import { useApi } from "../lib/useApi";
import { formatMoney } from "../lib/money";
import { formatMonthShort, todayIso } from "../lib/dates";
import { schoolYearStart } from "../lib/schoolYear";
import { resolveErrorMessage } from "../lib/errors";
import { usePaymentsVersion } from "../lib/paymentSheetContext";
import { ReportTabs } from "../components/ReportTabs";
import { AsyncView, Button } from "../components/ui";
import { BarChart, Figure, Stepper } from "../components/report";
import { ShareSplit } from "../components/ShareSplit";

/**
 * Bilan › Année: a school year's takings, September to August, month by month, with arrows
 * between school years (decision 0022): the year the teacher thinks in, as everywhere else.
 */
export function AnnualReport() {
  const { t, i18n } = useTranslation();
  const thisYear = schoolYearStart(todayIso());
  const [year, setYear] = useState(thisYear);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  // Refreshes after a payment taken from the shared sheet, wherever it was opened.
  const paymentsVersion = usePaymentsVersion();
  const state = useApi(() => getAnnualReport(year), [year, paymentsVersion]);

  // Month names come from the browser's locale data rather than a hand-kept list.
  const monthName = (month: number) =>
    new Intl.DateTimeFormat(i18n.language, { month: "long" }).format(new Date(2000, month - 1, 1));
  const capitalized = (month: number) => {
    const name = monthName(month);
    return name.charAt(0).toLocaleUpperCase(i18n.language) + name.slice(1);
  };

  async function handleDownload() {
    setDownloadError(null);
    try {
      await downloadAnnualReportPdf(year, `annual-${year}-${year + 1}.pdf`);
    } catch (err) {
      setDownloadError(resolveErrorMessage(err, t));
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <ReportTabs />
      <Stepper
        label={`${year}\u2013${year + 1}`}
        previousLabel={t("reports.previousYear")}
        nextLabel={t("reports.nextYear")}
        onPrevious={() => setYear(year - 1)}
        onNext={() => setYear(year + 1)}
        canGoNext={year < thisYear}
      />

      <AsyncView state={state} onRetry={state.reload}>
        {(report) => {
          const earning = report.months.filter((m) => Number(m.collected) > 0);
          const best = earning.reduce(
            (a, b) => (Number(b.collected) > Number(a?.collected ?? 0) ? b : a),
            earning[0],
          );
          // Averaged over months that earned: a year that only ran from September would
          // otherwise look like it took a third of what it did. Display only; never sent back.
          const average = earning.length > 0 ? Number(report.total_collected) / earning.length : 0;

          return (
            <>
              <section className="grid grid-cols-2 gap-3">
                <Figure label={t("annual.total")} value={formatMoney(report.total_collected)} />
                <Figure label={t("annual.payments")} value={String(report.payments_count)} />
                <Figure
                  label={t("annual.average")}
                  value={formatMoney(average.toFixed(2))}
                  hint={t("annual.averageHint")}
                />
                <Figure label={t("annual.best")} value={best ? capitalized(best.month) : "—"} />
              </section>

              <ShareSplit share={report.share} />

              {report.payments_count === 0 ? (
                <p className="rounded-2xl border border-line bg-surface p-4 text-muted">{t("annual.empty")}</p>
              ) : (
                <>
                  <section className="rounded-2xl border border-line bg-surface p-4">
                    <BarChart
                      bars={report.months.map((m) => ({
                        key: `${m.year}-${m.month}`,
                        label: formatMonthShort(`${m.year}-${String(m.month).padStart(2, "0")}`),
                        title: `${capitalized(m.month)} ${m.year} · ${formatMoney(m.collected)}`,
                        value: Number(m.collected),
                        selected: best === m,
                      }))}
                    />
                  </section>
                  {/* One line a month. The teacher's part isn't repeated here: it is in the
                      Répartition card above, and month by month in Bilan › École. */}
                  <ul
                    aria-label={t("annual.months")}
                    className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface"
                  >
                    {report.months.map((m) => (
                      <li
                        key={`${m.year}-${m.month}`}
                        className={`flex min-h-11 items-center gap-3 px-4 py-2 ${Number(m.collected) > 0 ? "" : "text-muted"}`}
                      >
                        {/* The month with its year, never cut; the count under it (decision 0022). */}
                        <span className="min-w-0">
                          <span className="block font-bold">
                            {capitalized(m.month)}&nbsp;{m.year}
                          </span>
                          <span className="block text-sm text-muted">
                            {t("student.paymentsCount", { count: m.payments_count })}
                          </span>
                        </span>
                        <span className="ml-auto shrink-0 font-bold tabular-nums">{formatMoney(m.collected)}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          );
        }}
      </AsyncView>

      <Button variant="secondary" onClick={handleDownload} className="sm:self-start">
        {t("annual.downloadPdf")}
      </Button>
      {downloadError && <p className="text-sm font-bold text-bad">{downloadError}</p>}
    </div>
  );
}
