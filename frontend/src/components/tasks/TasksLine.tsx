import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { listTasks } from "../../api/endpoints";
import { useApi } from "../../lib/useApi";
import { toDo } from "../../lib/tasks";
import { ChevronRightIcon, TasksIcon } from "../icons";

/** Accueil's word on the to-do list: how many tasks are left, one tap from the tab. Quiet when none. */
export function TasksLine() {
  const { t } = useTranslation();
  const state = useApi(() => listTasks(), []);
  const count = state.status === "success" ? toDo(state.data).length : 0;
  if (count === 0) return null;
  return (
    <Link
      to="/tasks"
      className="flex min-h-14 items-center gap-3 rounded-2xl border border-line bg-surface px-4 font-bold hover:bg-ground"
    >
      <TasksIcon className="h-5 w-5 shrink-0 text-brand" />
      <span className="flex-1">{t("tasks.homeCount", { count })}</span>
      <ChevronRightIcon className="h-5 w-5 text-muted" />
    </Link>
  );
}
