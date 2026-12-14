import { Navigate, Route, Routes, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Layout } from "./components/Layout";
import { LoadingState } from "./components/ui";
import { Login } from "./routes/Login";
import { useAuth } from "./lib/authContext";
import { useDismissKeyboardOnTap } from "./lib/useDismissKeyboard";
import { Dashboard } from "./routes/Dashboard";
import { StudentsList } from "./routes/StudentsList";
import { StudentDetail } from "./routes/StudentDetail";
import { EnrollStudent } from "./routes/EnrollStudent";
import { MonthlyReport } from "./routes/MonthlyReport";
import { ClassesList } from "./routes/ClassesList";
import { ClassDetail } from "./routes/ClassDetail";
import { PacksList } from "./routes/PacksList";
import { AnnualReport } from "./routes/AnnualReport";
import { SchoolShare } from "./routes/SchoolShare";
import { LeaversWithDebt } from "./routes/LeaversWithDebt";
import { NotFound } from "./routes/NotFound";
import { Settings } from "./routes/Settings";
import { Tasks } from "./routes/Tasks";

/**
 * The gate. Signed out, the only thing that renders is the login screen — including for a deep
 * link like /students/3, which is why this is a tree swap rather than a redirect: there is no URL
 * to preserve or restore, and the address bar keeps the page the teacher was heading for.
 *
 * This is convenience, not security. Every figure on every page comes from a gated API call, so a
 * reader who bypassed this would get a shell full of 401s.
 */
export default function App() {
  const { user } = useAuth();
  const { t } = useTranslation();
  useDismissKeyboardOnTap();

  // `undefined` means the /auth/me probe is still in flight. Rendering the login form here would
  // flash it on every reload for someone who is already signed in.
  if (user === undefined) return <LoadingState label={t("auth.checking")} />;
  if (user === null) return <Login />;

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="students" element={<StudentsList />} />
        <Route path="students/new" element={<EnrollStudent />} />
        <Route path="students/:id" element={<StudentDetail />} />

        {/* Bilan: the month is the view you want nine times out of ten. */}
        <Route path="reports" element={<Navigate to="/reports/monthly" replace />} />
        <Route path="reports/monthly" element={<MonthlyReport />} />
        <Route path="reports/annual" element={<AnnualReport />} />
        <Route path="reports/school" element={<SchoolShare />} />
        <Route path="reports/leavers" element={<LeaversWithDebt />} />

        <Route path="tasks" element={<Tasks />} />
        <Route path="settings" element={<Settings />} />
        <Route path="settings/classes" element={<ClassesList />} />
        <Route path="settings/classes/:id" element={<ClassDetail />} />
        <Route path="settings/packs" element={<PacksList />} />
        <Route path="settings/prices" element={<Navigate to="/settings/packs" replace />} />

        {/* Where these pages used to live, so bookmarks and muscle memory still land. */}
        <Route path="classes" element={<Navigate to="/settings/classes" replace />} />
        <Route path="classes/:id" element={<LegacyClassRedirect />} />
        <Route path="packs" element={<Navigate to="/settings/packs" replace />} />
        <Route path="debts" element={<Navigate to="/reports/leavers" replace />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

function LegacyClassRedirect() {
  const { id } = useParams();
  return <Navigate to={`/settings/classes/${id}`} replace />;
}
