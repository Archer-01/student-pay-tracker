import { NavLink, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";

const tabs = [
  { to: "/reports/monthly", key: "month" },
  { to: "/reports/annual", key: "year" },
  { to: "/reports/school", key: "school" },
  { to: "/reports/leavers", key: "leavers" },
] as const;

/**
 * Bilan's four views of the money: this month, the year, the school's share and whether it was
 * handed over, and former students who left owing.
 * They are tabs rather than places in the bottom bar, which has room for four and no more.
 */
export function ReportTabs() {
  const { t } = useTranslation();
  // One header for every tab (decision 0021): « Bilan », then the tabs, then the view, without the
  // gap there was. École keeps its own title (frozen until its rework, with #2).
  const onSchool = useLocation().pathname === "/reports/school";
  return (
    <>
      {!onSchool && (
        <h1 className="font-display text-3xl font-extrabold tracking-tight">
          {t("nav.reports")}
        </h1>
      )}
      <div className="flex gap-1 overflow-x-auto rounded-xl bg-surface p-1 ring-1 ring-line">
        {tabs.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            className={({ isActive }) =>
              `min-h-11 flex-1 shrink-0 whitespace-nowrap rounded-lg px-2 py-2 sm:px-3 text-center text-sm font-bold ${
                isActive
                  ? "bg-brand text-brand-ink"
                  : "text-muted hover:text-ink"
              }`
            }
          >
            {t(`reports.tabs.${tab.key}`)}
          </NavLink>
        ))}
      </div>
    </>
  );
}
