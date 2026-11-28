import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useReadOnly } from "../../lib/connectivity";
import { newestFirst, rowKey, tasksOf, type ShownTask } from "../../lib/tasks";
import { useTaskList } from "../../lib/useTaskList";
import { useTaskTicks } from "../../lib/useTaskTicks";
import { PlusIcon } from "../icons";
import { TaskRow } from "./TaskRow";
import { TaskSheet } from "./TaskSheet";

/**
 * A student's page: the tasks about them still to do (alone or with others), and adding one with
 * them already picked (offline too: kept on the phone). The whole list is read and filtered here,
 * so it reads offline too. With
 * none, only a quiet « + Ajouter une tâche », like the note's.
 */
export function StudentTasks({ studentId, studentName }: { studentId: number; studentName: string }) {
  const { t } = useTranslation();
  const { state, tasks: shown } = useTaskList();
  const readOnly = useReadOnly();
  const [sheet, setSheet] = useState<{ task?: ShownTask } | null>(null);
  const ticks = useTaskTicks(state.reload);
  const tasks = shown ? tasksOf(shown, studentId).filter(ticks.stillListed).sort(newestFirst) : [];

  const sheetView = sheet && (
    <TaskSheet
      task={sheet.task}
      presetStudents={[{ id: studentId, full_name: studentName }]}
      onClose={() => setSheet(null)}
      onDone={() => {
        setSheet(null);
        state.reload();
      }}
    />
  );

  if (tasks.length === 0) {
    return (
      <>
        <button
          type="button"
          onClick={() => setSheet({})}
          className="-my-2 flex min-h-11 items-center gap-1.5 self-start font-bold text-brand"
        >
          <PlusIcon className="h-4 w-4" />
          {t("tasks.addForStudent")}
        </button>
        {sheetView}
      </>
    );
  }

  return (
    <section aria-labelledby="student-tasks" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <h2 id="student-tasks" className="text-lg font-bold">
          {t("tasks.title")}
        </h2>
        <button
          type="button"
          onClick={() => setSheet({})}
          className="-mr-2 flex min-h-11 items-center gap-1 rounded-xl px-2 font-bold text-brand hover:bg-brand-soft"
        >
          <PlusIcon className="h-5 w-5" />
          {t("tasks.addShort")}
        </button>
      </div>
      <ul aria-label={t("tasks.title")} className="divide-y divide-line rounded-2xl border border-line bg-surface">
        {tasks.map((task) => (
          <TaskRow
            key={rowKey(task)}
            task={task}
            done={ticks.isDone(task)}
            error={ticks.errorFor(task)}
            readOnly={readOnly}
            hideStudentId={studentId}
            onToggle={(x) => void ticks.toggle(x)}
            onEdit={(x) => setSheet({ task: x })}
          />
        ))}
      </ul>
      {sheetView}
    </section>
  );
}
