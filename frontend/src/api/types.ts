import type { components } from "./schema";

/** The signed-in user. Deliberately has no password field — the backend schema never sends one. */
export type UserOut = components["schemas"]["UserOut"];
export type LoginRequest = components["schemas"]["LoginRequest"];

export type StudentOut = components["schemas"]["StudentOut"];
/** List rows carry `cumulative_drift` on top of the base StudentOut fields. */
export type StudentListItem = components["schemas"]["StudentListItemOut"];
/** "priced", "free" (a price of 0 set on purpose) or "unset" (no pack, no agreed price). */
export type PriceStatus = StudentListItem["price_status"];
export type StudentDetailOut = components["schemas"]["StudentDetailOut"];
export type StudentCreate = components["schemas"]["StudentCreate"];
export type StudentUpdate = components["schemas"]["StudentUpdate"];
export type LedgerOut = components["schemas"]["LedgerOut"];
export type LedgerEntry = components["schemas"]["LedgerEntryOut"];
export type PaymentCreate = components["schemas"]["PaymentCreate"];
export type PaymentOut = components["schemas"]["PaymentOut"];
export type PaymentUpdate = components["schemas"]["PaymentUpdate"];
export type OverrideCreate = components["schemas"]["OverrideCreate"];
export type OverrideOut = components["schemas"]["OverrideOut"];
export type DashboardSummary = components["schemas"]["DashboardSummaryOut"];
/** Moroccan school levels, in school order — shared by classes and (later) pack pricing. */
export type ClassLevel = components["schemas"]["ClassLevel"];
export type ClassOut = components["schemas"]["ClassOut"];
export type ClassBrief = components["schemas"]["ClassBriefOut"];
export type ClassListItem = components["schemas"]["ClassListItemOut"];
export type ClassDetailOut = components["schemas"]["ClassDetailOut"];
export type ClassCreate = components["schemas"]["ClassCreate"];

export type ClassUpdate = components["schemas"]["ClassUpdate"];
export type MonthlyReport = components["schemas"]["MonthlyReportOut"];
export type PackDetail = components["schemas"]["PackDetailOut"];
export type PackCreate = components["schemas"]["PackCreate"];
export type PackUpdate = components["schemas"]["PackUpdate"];
export type AnnualReport = components["schemas"]["AnnualReportOut"];
export type EnrollmentPeriod = components["schemas"]["PeriodOut"];
export type DebtStatus = components["schemas"]["DebtStatusOut"];
export type Leavers = components["schemas"]["LeaversOut"];
export type ReturnResult = components["schemas"]["ReturnResultOut"];
export type Share = components["schemas"]["ShareOut"];
export type SchoolShare = components["schemas"]["SchoolShareOut"];
export type ShareMonth = components["schemas"]["ShareMonthOut"];

// The to-do list (decision 0018).
export type Task = components["schemas"]["TaskOut"];
export type TaskCreate = components["schemas"]["TaskCreate"];
export type TaskUpdate = components["schemas"]["TaskUpdate"];
export type TaskDone = components["schemas"]["TaskDone"];
