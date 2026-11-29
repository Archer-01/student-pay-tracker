import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  getAnnualReport,
  getMonthlyReport,
  downloadMonthlyReportPdf,
} from "../api/endpoints";
import type {
  AnnualReport,
  MonthlyReport as MonthlyReportData,
} from "../api/types";
import { useApi } from "../lib/useApi";
import { formatMoney } from "../lib/money";
import { formatDate, formatMonthShort, formatMonthTitle } from "../lib/dates";
import { resolveErrorMessage } from "../lib/errors";
import { usePaymentsVersion } from "../lib/paymentSheetContext";
import { ReportTabs } from "../components/ReportTabs";
import { AsyncView, Button } from "../components/ui";
import { BarChart, Figure, Stepper } from "../components/report";
import { StudentRow, StudentRows } from "../components/StudentRow";
import { OwedPill } from "../components/people";
import { ShareSplit } from "../components/ShareSplit";

type YearMonth = { year: number; month: number };

const key = ({ year, month }: YearMonth) =>
  `${year}-${String(month).padStart(2, "0")}`;
const shift = ({ year, month }: YearMonth, by: number): YearMonth => {
  const index = year * 12 + (month - 1) + by;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
};

/**
 * Bilan › Mois: what came in this month and what is still owed, the school year as bars (tap
 * one to open that month), then each student on one line, who hasn't paid first. Arrows step through months instead of
 * two dropdowns; nothing after the current month, which has no figures yet.
 *
 * "Impayés" carries the date it is counted at. The month's figure is counted at the month's end,
 * Accueil's at today, and without the date the two looked like they disagreed.
 */
export function MonthlyReport() {
  const { t } = useTranslation();
  const now = new Date();
  const current: YearMonth = {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
  };
  const [selected, setSelected] = useState<YearMonth>(current);
  const { year, month } = selected;
  const schoolYear = month >= 9 ? year : year - 1;

  // Refreshes after a payment taken from the shared sheet, wherever it was opened.
  const paymentsVersion = usePaymentsVersion();
  const report = useApi(
    () => getMonthlyReport(year, month),
    [year, month, paymentsVersion],
  );
  // The school year's months, September to August, for the bars (decision 0022).
  const annual = useApi(
    () => getAnnualReport(schoolYear),
    [schoolYear, paymentsVersion],
  );
  const [downloadError, setDownloadError] = useState<string | null>(null);

  async function handleDownload() {
    setDownloadError(null);
    try {
      const filename = `${t("report.pdfFilename", { year, month })}.pdf`;
      await downloadMonthlyReportPdf(year, month, filename);
    } catch (err) {
      setDownloadError(resolveErrorMessage(err, t));
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <ReportTabs />
      <Stepper
        label={formatMonthTitle(key(selected))}
        previousLabel={t("reports.previousMonth")}
        nextLabel={t("reports.nextMonth")}
        onPrevious={() => setSelected(shift(selected, -1))}
        onNext={() => setSelected(shift(selected, 1))}
        canGoNext={key(selected) < key(current)}
      />

      <AsyncView state={report} onRetry={report.reload}>
        {(data) => (
          // Two columns on a computer (decision 0021, D4): the month's figures and the year's
          // bars beside who paid; one column on a phone, in this order.
          <div className="flex flex-col gap-5 xl:grid xl:grid-cols-2 xl:items-start xl:gap-x-8">
            <div className="flex min-w-0 flex-col gap-5">
              <section className="grid grid-cols-2 gap-3">
                <Figure
                  label={t("report.totalCollected")}
                  value={formatMoney(data.total_collected)}
                />
                <Figure
                  label={t("home.outstanding", {
                    date: formatDate(data.as_of),
                  })}
                  value={formatMoney(data.total_outstanding)}
                  alarming={Number(data.total_outstanding) > 0}
                />
              </section>

              <ShareSplit share={data.share} />

              {annual.status === "success" && (
                <section className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
                  <h2 className="font-bold">
                    {t("student.schoolYear", {
                      from: schoolYear,
                      to: schoolYear + 1,
                    })}
                  </h2>
                  <SchoolYearBars
                    report={annual.data}
                    selected={key(selected)}
                    latest={key(current)}
                    onSelect={(ym) =>
                      setSelected({
                        year: Number(ym.slice(0, 4)),
                        month: Number(ym.slice(5, 7)),
                      })
                    }
                  />
                </section>
              )}
              {/* On a computer, under the bars: after the long list it would sit alone. */}
              <Button
                variant="secondary"
                onClick={handleDownload}
                className="hidden self-start xl:inline-flex"
              >
                {t("report.downloadPdf")}
              </Button>
            </div>
            <div className="flex min-w-0 flex-col gap-5">
              <PerStudent data={data} />
            </div>
          </div>
        )}
      </AsyncView>

      <Button
        variant="secondary"
        onClick={handleDownload}
        className="sm:self-start xl:hidden"
      >
        {t("report.downloadPdf")}
      </Button>
      {downloadError && (
        <p className="text-sm font-bold text-bad">{downloadError}</p>
      )}
    </div>
  );
}

function SchoolYearBars({
  report,
  selected,
  latest,
  onSelect,
}: {
  report: AnnualReport;
  selected: string;
  latest: string;
  onSelect: (ym: string) => void;
}) {
  // Already in school order, each month with its own year.
  const months = report.months.map((m) => ({
    ym: `${m.year}-${String(m.month).padStart(2, "0")}`,
    collected: m.collected,
  }));
  return (
    <BarChart
      bars={months.map((m) => ({
        key: m.ym,
        label: formatMonthShort(m.ym),
        title: `${formatMonthTitle(m.ym)} · ${formatMoney(m.collected)}`,
        value: Number(m.collected),
        selected: m.ym === selected,
      }))}
      onSelect={(ym) => {
        // Months still to come can't be opened: there is nothing in them yet.
        if (ym <= latest) onSelect(ym);
      }}
    />
  );
}

type Row = MonthlyReportData["rows"][number];

/**
 * Each student on one line: what they paid this month, and what they still owe. Who hasn't paid
 * comes first, most owed first, since that is who to chase; then who has, alphabetically. A group
 * with nobody in it is left out. `Number` only compares amounts.
 */
function PerStudent({ data }: { data: MonthlyReportData }) {
  const { t } = useTranslation();
  if (data.rows.length === 0) {
    return (
      <p className="rounded-2xl border border-line bg-surface p-4 text-muted">
        {t("report.empty")}
      </p>
    );
  }
  const unpaid = data.rows
    .filter((row) => Number(row.outstanding) > 0)
    .sort(
      (a, b) =>
        Number(b.outstanding) - Number(a.outstanding) ||
        a.name.localeCompare(b.name),
    );
  const paid = data.rows
    .filter((row) => !(Number(row.outstanding) > 0))
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <StudentGroup
        title={t("reports.unpaidGroup", { count: unpaid.length })}
        rows={unpaid}
      />
      <StudentGroup
        title={t("reports.paidGroup", { count: paid.length })}
        rows={paid}
      />
    </>
  );
}

function StudentGroup({ title, rows }: { title: string; rows: Row[] }) {
  const { t } = useTranslation();
  if (rows.length === 0) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-bold">{title}</h2>
      <StudentRows label={title}>
        {rows.map((row) => (
          <StudentRow
            key={row.student_id}
            to={`/students/${row.student_id}`}
            name={row.name}
            facts={[
              Number(row.collected) > 0
                ? t("reports.paid", { amount: formatMoney(row.collected) })
                : t("reports.paidNothing"),
              row.cumulative_drift > 0 &&
                t("home.lateTotal", { count: row.cumulative_drift }),
              row.status === "inactive" && t("student.leftTitle"),
            ]}
            right={
              Number(row.outstanding) > 0 ? (
                // Everything owed at the month's end, coloured by how many months it covers:
                // amber for one, red for two or more, as everywhere else (decision 0021).
                <OwedPill
                  monthsOverdue={row.months_overdue}
                  amountOwed={row.outstanding}
                  priceStatus="priced"
                />
              ) : (
                <span className="shrink-0 whitespace-nowrap rounded-full bg-ok-soft px-3 py-1 text-sm font-bold text-ok">
                  {t("owed.paidUp")}
                </span>
              )
            }
          />
        ))}
      </StudentRows>
    </section>
  );
}
