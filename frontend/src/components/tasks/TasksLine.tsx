import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toDo } from "../../lib/tasks";
import { useTaskList } from "../../lib/useTaskList";
import { ChevronRightIcon, TasksIcon } from "../icons";

/** Accueil's word on the to-do list: how many tasks are left, one tap from the tab. Quiet when none. */
export function TasksLine() {
  const { t } = useTranslation();
  // Tasks added or ticked on the phone count already: the teacher sees what they did.
  const { tasks } = useTaskList();
  const count = tasks ? toDo(tasks).length : 0;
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
