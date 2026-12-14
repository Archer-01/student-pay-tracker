import { useContext, useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { createTask, deleteTask, listStudents, updateTask } from "../../api/endpoints";
import type { ShownTask } from "../../lib/tasks";
import { useApi } from "../../lib/useApi";
import { useAccount } from "../../lib/authContext";
import { useReadOnly } from "../../lib/connectivity";
import { deleteKeptTask, editKeptTask, newPaymentKey, queueTask } from "../../lib/outbox";
import { later } from "../../lib/outboxSender";
import { PaymentSheetContext } from "../../lib/paymentSheetContext";
import { useMutation } from "../../lib/useMutation";
import { resolveErrorMessage } from "../../lib/errors";
import { matchesName } from "../../lib/search";
import { ActionBar, Button, ConfirmBox, Modal, TextAreaField } from "../ui";
import { PlusIcon } from "../icons";
import { QUICK_PHRASES, withPhrase } from "./quickPhrases";

/** The server's limit on a task's text (backend `TASK_TEXT_MAX`). */
const TASK_TEXT_MAX = 500;
/** Matches offered at once while searching: enough to find a name, short on a phone. */
const SUGGESTIONS = 5;

type Picked = { id: number; full_name: string };

/** The phone couldn't keep a task (storage full or blocked): said as such, not as a server error. */
class NotKept extends Error {}
/** A task kept here whose sending started meanwhile: no longer the phone's alone to change. */
class SentMeanwhile extends Error {}
/** Editing or deleting a task kept here, refused by storage (blocked): nothing changed. */
class ChangeNotKept extends Error {}

type Props = {
  /** The task to edit (one kept on the phone too, decision 0020); none to create one. */
  task?: ShownTask;
  /** Students already picked for a new task (opened from a student's page). */
  presetStudents?: Picked[];
  /** The text a new task starts with (« Noter pour plus tard », decision 0020). */
  presetText?: string;
  onDone: () => void;
  onClose: () => void;
};

/**
 * Adding or editing a task: what there is to do, and, if it is about anyone, which students
 * (none, one or several, decision 0018), found by typing a name. Editing also offers deleting.
 *
 * A new task is sent with its own key and account. Offline, or when the server can't be reached,
 * it is kept on the phone and sent later (with the same key: if the first try did arrive, the
 * server answers with what it has). Editing and deleting a task the server has need a connection;
 * one kept here and never tried is changed or taken out on the phone alone (decision 0020).
 */
export function TaskSheet({ task, presetStudents = [], presetText = "", onDone, onClose }: Props) {
  const { t } = useTranslation();
  const [text, setText] = useState(task?.text ?? presetText);
  const [picked, setPicked] = useState<Picked[]>(task?.students ?? presetStudents);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [askingDelete, setAskingDelete] = useState(false);
  // Bumped when a phrase is tapped: the caret goes to the end of the text, field still focused.
  const [phraseTaps, setPhraseTaps] = useState(0);
  const account = useAccount();
  const readOnly = useReadOnly();
  // The app's one toast (optional: the sheet renders on its own in tests).
  const announce = useContext(PaymentSheetContext)?.changed;
  const save = useMutation(async (students: Picked[]) => {
    const body = { text: text.trim(), student_ids: students.map((s) => s.id) };
    if (task?.keptKey) {
      let edited: boolean;
      try {
        edited = editKeptTask(task.keptKey, { text: body.text, students });
      } catch {
        throw new ChangeNotKept();
      }
      if (!edited) throw new SentMeanwhile();
      return;
    }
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
    // Known to be offline (the phone says so even before a read fails): kept untried, so it can
    // still be changed on the phone (decision 0020).
    if (readOnly || navigator.onLine === false) return keep(false);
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
  useEffect(() => {
    if (phraseTaps === 0) return;
    const field = document.getElementById("task-text");
    if (!(field instanceof HTMLTextAreaElement)) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [phraseTaps]);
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
      setError(message(err));
    }
  }

  function message(err: unknown): string {
    if (err instanceof NotKept) return t("tasks.notKept");
    if (err instanceof ChangeNotKept) return t("tasks.tickNotKept");
    if (err instanceof SentMeanwhile) return t("tasks.sendingNow");
    return resolveErrorMessage(err, t);
  }

  async function confirmDelete() {
    if (!task) return;
    try {
      if (task.keptKey) {
        let deleted: boolean;
        try {
          deleted = deleteKeptTask(task.keptKey);
        } catch {
          throw new ChangeNotKept();
        }
        if (!deleted) throw new SentMeanwhile();
      } else {
        await remove.mutate(task.id);
      }
      onDone();
    } catch (err) {
      setAskingDelete(false);
      setError(message(err));
    }
  }

  return (
    <Modal title={t(task ? "tasks.editTitle" : "tasks.newTitle")} onClose={onClose} focusField>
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

        {/* Under the text, above the keyboard's reach: one row that scrolls sideways on a phone (it wraps
            from `sm`), so the students' search below stays in view. Real buttons that don't take focus from the
            field, so the keyboard stays up. A new task only. */}
        {!task && (
          <ul
            aria-label={t("tasks.phrasesLabel")}
            className={`-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 sm:mx-0 sm:flex-wrap sm:px-0 ${error ? "" : "-mt-2"}`}
          >
            {QUICK_PHRASES.map((id) => {
              const phrase = t(`tasks.phrases.${id}`);
              const next = withPhrase(text, phrase);
              return (
                <li key={id} className="shrink-0">
                  <button
                    type="button"
                    disabled={next.length > TASK_TEXT_MAX}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setText(next);
                      setError(null);
                      setPhraseTaps((n) => n + 1);
                    }}
                    className="flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full border-2 border-line bg-surface px-3 font-bold text-ink transition active:scale-[0.97] disabled:opacity-50"
                  >
                    <PlusIcon className="h-4 w-4 shrink-0 text-brand" />
                    {phrase}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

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

        {/* Rare and destructive: in the body, under what it deletes; it asks through the bar. */}
        {task && !askingDelete && (
          <button
            type="button"
            onClick={() => setAskingDelete(true)}
            className="min-h-11 w-full rounded-xl px-4 font-bold text-bad hover:bg-bad-soft"
          >
            {t("tasks.delete")}
          </button>
        )}

        <ActionBar>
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
            <>
              {readOnly && (!task || task.keptKey) && (
                <p className="rounded-xl bg-brand-soft p-3 text-sm text-ink">{t("tasks.formOffline")}</p>
              )}
              <Button type="submit" pending={save.status === "pending"} className="min-h-12 w-full">
                {t(task ? "common.save" : "tasks.add")}
              </Button>
              <Button type="button" variant="ghost" onClick={onClose} className="w-full">
                {t("common.cancel")}
              </Button>
            </>
          )}
        </ActionBar>
      </form>
    </Modal>
  );
}
