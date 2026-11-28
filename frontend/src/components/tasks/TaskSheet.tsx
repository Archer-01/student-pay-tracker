import { useContext, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { createTask, deleteTask, listStudents, updateTask } from "../../api/endpoints";
import type { Task } from "../../api/types";
import { useApi } from "../../lib/useApi";
import { useAccount } from "../../lib/authContext";
import { useReadOnly } from "../../lib/connectivity";
import { newPaymentKey, queueTask } from "../../lib/outbox";
import { later } from "../../lib/outboxSender";
import { PaymentSheetContext } from "../../lib/paymentSheetContext";
import { useMutation } from "../../lib/useMutation";
import { resolveErrorMessage } from "../../lib/errors";
import { matchesName } from "../../lib/search";
import { Button, ConfirmBox, Modal, TextAreaField } from "../ui";
import { PlusIcon } from "../icons";

/** The server's limit on a task's text (backend `TASK_TEXT_MAX`). */
const TASK_TEXT_MAX = 500;
/** Matches offered at once while searching: enough to find a name, short on a phone. */
const SUGGESTIONS = 5;

type Picked = { id: number; full_name: string };

/** The phone couldn't keep a task (storage full or blocked): said as such, not as a server error. */
class NotKept extends Error {}

type Props = {
  /** The task to edit; none to create one. */
  task?: Task;
  /** Students already picked for a new task (opened from a student's page). */
  presetStudents?: Picked[];
  onDone: () => void;
  onClose: () => void;
};

/**
 * Adding or editing a task: what there is to do, and, if it is about anyone, which students
 * (none, one or several, decision 0018), found by typing a name. Editing also offers deleting.
 *
 * A new task is sent with its own key and account. Offline, or when the server can't be reached,
 * it is kept on the phone and sent later (with the same key: if the first try did arrive, the
 * server answers with what it has). Editing and deleting need a connection.
 */
export function TaskSheet({ task, presetStudents = [], onDone, onClose }: Props) {
  const { t } = useTranslation();
  const [text, setText] = useState(task?.text ?? "");
  const [picked, setPicked] = useState<Picked[]>(task?.students ?? presetStudents);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [askingDelete, setAskingDelete] = useState(false);
  const account = useAccount();
  const readOnly = useReadOnly();
  // The app's one toast (optional: the sheet renders on its own in tests).
  const announce = useContext(PaymentSheetContext)?.changed;
  const save = useMutation(async (students: Picked[]) => {
    const body = { text: text.trim(), student_ids: students.map((s) => s.id) };
    if (task) {
      await updateTask(task.id, body);
      return;
    }
    const key = newPaymentKey();
    const keep = (attempted: boolean) => {
      try {
        if (account === null) throw new Error("signed out");
        queueTask({ key, account, text: body.text, students, doneOn: null }, { attempted });
        announce?.(t("tasks.kept"));
      } catch {
        throw new NotKept();
      }
    };
    if (readOnly) return keep(false);
    try {
      await createTask({ ...body, idempotency_key: key, ...(account !== null ? { account_id: account } : {}) });
    } catch (err) {
      if (!later(err)) throw err;
      keep(true);
    }
  });
  const remove = useMutation(deleteTask);
  // The stored list of current students (the same address as the offline copy), searched here.
  const students = useApi(() => listStudents({ status: "active" }), []);
  const q = query.trim();
  const matches =
    q === "" || students.status !== "success"
      ? []
      : students.data.filter((s) => matchesName(s.full_name, q) && !picked.some((p) => p.id === s.id));
  const suggestions = matches.slice(0, SUGGESTIONS);
  // Grows with the text, so a long task is read whole rather than scrolled in a small box.
  const rows = Math.min(8, Math.max(3, text.split("\n").length + Math.floor(text.length / 40)));

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!text.trim()) {
      setError(t("tasks.validation.textRequired"));
      return;
    }
    // A name typed that finds one student, but not tapped: picked anyway, rather than silently
    // dropped (the keyboard often hides the suggestion).
    const typed = matches.length === 1 ? [{ id: matches[0]!.id, full_name: matches[0]!.full_name }] : [];
    try {
      await save.mutate([...picked, ...typed]);
      onDone();
    } catch (err) {
      setError(err instanceof NotKept ? t("tasks.notKept") : resolveErrorMessage(err, t));
    }
  }

  async function confirmDelete() {
    if (!task) return;
    try {
      await remove.mutate(task.id);
      onDone();
    } catch (err) {
      setAskingDelete(false);
      setError(resolveErrorMessage(err, t));
    }
  }

  return (
    <Modal title={t(task ? "tasks.editTitle" : "tasks.newTitle")} onClose={onClose}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        <TextAreaField
          id="task-text"
          label={t("tasks.fields.text")}
          value={text}
          onChange={(value) => {
            setText(value);
            setError(null);
          }}
          rows={rows}
          placeholder={t("tasks.fields.textPlaceholder")}
          maxLength={TASK_TEXT_MAX}
          error={error ?? undefined}
        />

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-bold">{t("tasks.fields.students")}</legend>
          {/* The search first: with the keyboard up, what is typed and what it finds stay in view. */}
          <input
            type="text"
            inputMode="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("tasks.fields.searchStudent")}
            aria-label={t("tasks.fields.searchStudent")}
            className="min-h-12 rounded-xl border-2 border-line bg-surface px-3 text-base outline-none placeholder:text-placeholder focus:border-brand"
          />
          {suggestions.length > 0 ? (
            <ul className="flex flex-col">
              {suggestions.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setPicked([...picked, { id: s.id, full_name: s.full_name }]);
                      setQuery("");
                    }}
                    className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2 text-left hover:bg-ground"
                  >
                    <PlusIcon className="h-4 w-4 shrink-0 text-brand" />
                    <span className="truncate">{s.full_name}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            q !== "" && students.status === "success" && <p className="text-sm text-muted">{t("tasks.noStudentFound")}</p>
          )}
          {picked.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {picked.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => setPicked(picked.filter((p) => p.id !== s.id))}
                    aria-label={t("tasks.removeStudent", { name: s.full_name })}
                    className="flex min-h-11 items-center gap-2 rounded-full bg-brand-soft px-3 font-bold text-brand"
                  >
                    {s.full_name}
                    <span aria-hidden="true">×</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </fieldset>

        {readOnly && !task && <p className="text-sm text-muted">{t("tasks.formOffline")}</p>}

        {askingDelete ? (
          <ConfirmBox
            danger
            messages={[t("tasks.deleteConfirm")]}
            confirmLabel={t("tasks.deleteYes")}
            pending={remove.status === "pending"}
            onConfirm={() => void confirmDelete()}
            onCancel={() => setAskingDelete(false)}
          />
        ) : (
          <div className="flex flex-col gap-2">
            <Button type="submit" pending={save.status === "pending"} className="min-h-12">
              {t(task ? "common.save" : "tasks.add")}
            </Button>
            {task && (
              <button
                type="button"
                onClick={() => setAskingDelete(true)}
                className="min-h-11 rounded-xl px-4 font-bold text-bad hover:bg-bad-soft"
              >
                {t("tasks.delete")}
              </button>
            )}
          </div>
        )}
      </form>
    </Modal>
  );
}
