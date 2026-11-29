import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useReadOnly } from "../lib/connectivity";
import { newestFirst, rowKey, type ShownTask } from "../lib/tasks";
import { useTaskList } from "../lib/useTaskList";
import { useTaskTicks } from "../lib/useTaskTicks";
import { AsyncView, Button } from "../components/ui";
import { PlusIcon } from "../components/icons";
import { RefusedTasks } from "../components/tasks/RefusedTasks";
import { TaskRow } from "../components/tasks/TaskRow";
import { TaskSheet } from "../components/tasks/TaskSheet";

/**
 * À faire (decision 0018): what there is to do, newest first, each ticked from its own box; the
 * tasks done fold away below, with the day each was done. A task is about no student, one or
 * several. Offline, adding and ticking are kept on the phone and sent later; a task added here
 * can be edited or deleted until it starts being sent (decision 0020), others need a connection.
 * What the server refused is listed first, to be checked.
 */
export function Tasks() {
  const { t } = useTranslation();
  const { state, tasks: shown, refused } = useTaskList();
  const readOnly = useReadOnly();
  const [sheet, setSheet] = useState<{ task?: ShownTask } | null>(null);
  const [showDone, setShowDone] = useState(false);
  const ticks = useTaskTicks(state.reload);
  const row = (task: ShownTask) => (
    <TaskRow
      key={rowKey(task)}
      task={task}
      done={ticks.isDone(task)}
      error={ticks.errorFor(task)}
      readOnly={readOnly}
      onToggle={(x) => void ticks.toggle(x)}
      onEdit={(x) => setSheet({ task: x })}
    />
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl font-extrabold tracking-tight">{t("tasks.title")}</h1>
        <Button onClick={() => setSheet({})} className="whitespace-nowrap">
          <PlusIcon className="h-5 w-5" />
          {t("tasks.new")}
        </Button>
      </div>

      <RefusedTasks entries={refused} />

      <AsyncView state={state} onRetry={state.reload}>
        {() => {
          const tasks = shown ?? [];
          // Newest first, a task ticked just now staying in its place (useTaskTicks).
          const open = tasks.filter(ticks.stillListed).sort(newestFirst);
          const finished = tasks.filter((task) => !ticks.stillListed(task));
          return (
            <div className="flex flex-col gap-5">
              {open.length === 0 ? (
                <p className="rounded-2xl border border-line bg-surface p-4 text-muted">{t("tasks.empty")}</p>
              ) : (
                <ul aria-label={t("tasks.title")} className="divide-y divide-line rounded-2xl border border-line bg-surface">
                  {open.map(row)}
                </ul>
              )}

              {finished.length > 0 && (
                <section className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setShowDone(!showDone)}
                    aria-expanded={showDone}
                    className="flex min-h-11 items-center self-start rounded-xl font-bold text-brand"
                  >
                    {t(showDone ? "tasks.hideDone" : "tasks.showDone", { count: finished.length })}
                  </button>
                  {showDone && (
                    <ul aria-label={t("tasks.doneTitle")} className="divide-y divide-line rounded-2xl border border-line bg-surface">
                      {finished.map(row)}
                    </ul>
                  )}
                </section>
              )}
            </div>
          );
        }}
      </AsyncView>

      {sheet && (
        <TaskSheet
          task={sheet.task}
          onClose={() => setSheet(null)}
          onDone={() => {
            setSheet(null);
            state.reload();
          }}
        />
      )}
    </div>
  );
}
