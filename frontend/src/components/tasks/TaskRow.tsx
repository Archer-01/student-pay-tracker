import { useTranslation } from "react-i18next";
import { canEdit, type ShownTask } from "../../lib/tasks";
import { formatDate, todayIso } from "../../lib/dates";

type Props = {
  task: ShownTask;
  /** Done as the teacher sees it: ticked at once, before the server answers. */
  done: boolean;
  /** The server refused the last tick: said here, on the task. */
  error?: string;
  /**
   * Offline: it can be ticked (kept on the phone, decision 0018), and edited only if it was
   * created here and never tried (decision 0020, `canEdit`).
   */
  readOnly: boolean;
  /** On a student's page, that student goes without saying: only the others are named. */
  hideStudentId?: number;
  onToggle: (task: ShownTask) => void;
  onEdit: (task: ShownTask) => void;
};

/**
 * One task: a box to tick on the left (its own 44px target), the text and who it is about on the
 * right, which opens it to edit. A done task reads struck through, with the day it was done.
 */
export function TaskRow({ task, done: isDone, error, readOnly, hideStudentId, onToggle, onEdit }: Props) {
  const { t } = useTranslation();
  const names = task.students.filter((s) => s.id !== hideStudentId).map((s) => s.full_name);
  // On a student's page the others are named « avec … », so a shared task doesn't read as
  // being about them alone.
  const who = names.length === 0 ? "" : hideStudentId === undefined ? names.join(", ") : t("tasks.with", { names: names.join(", ") });
  const body = (
    <>
      <span className={`block whitespace-pre-line break-words ${isDone ? "text-muted line-through" : ""}`}>
        {task.text}
      </span>
      {(who !== "" || isDone) && (
        <span className="block text-sm text-muted">
          {who}
          {who !== "" && isDone && " · "}
          {isDone && (
            <span className="whitespace-nowrap">{t("tasks.doneOn", { date: formatDate(task.done_on ?? todayIso()) })}</span>
          )}
        </span>
      )}
      {/* On its own line, in the brand colour like a waiting payment: what isn't sent stands out. */}
      {task.waiting && (
        <span className="block text-sm font-bold text-brand">{t(task.tried ? "tasks.waitingKept" : "tasks.waiting")}</span>
      )}
      {error && <span className="block text-sm font-bold text-bad">{error}</span>}
    </>
  );

  return (
    <li className="flex items-start gap-1 px-2 py-1">
      <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center">
        <input
          type="checkbox"
          checked={isDone}
          onChange={() => onToggle(task)}
          aria-label={t(isDone ? "tasks.untick" : "tasks.tick", { text: task.text })}
          className="h-5 w-5 accent-brand"
        />
      </label>
      {!canEdit(task, readOnly) ? (
        <div className="min-w-0 flex-1 py-2.5">{body}</div>
      ) : (
        <button
          type="button"
          onClick={() => onEdit(task)}
          className="min-h-11 min-w-0 flex-1 rounded-xl py-2.5 pr-2 text-left hover:bg-ground"
        >
          {body}
        </button>
      )}
    </li>
  );
}
