import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  deleteClass,
  downloadClassRoster,
  getClass,
  listClasses,
  listStudents,
  moveStudentsToClass,
} from "../api/endpoints";
import type { ClassDetailOut, ClassListItem, StudentListItem } from "../api/types";
import { useApi } from "../lib/useApi";
import { useReadOnly } from "../lib/connectivity";
import { useMutation } from "../lib/useMutation";
import { resolveErrorMessage } from "../lib/errors";
import { classLabel } from "../lib/classes";
import { slugify } from "../lib/slug";
import { ActionBar, AsyncView, Button, ConfirmBox, Modal, Select, TextField } from "../components/ui";
import { OwedPill } from "../components/people";
import { StudentRow, StudentRows } from "../components/StudentRow";
import { ChevronLeftIcon, PlusIcon } from "../components/icons";
import { useMoneyFacts } from "../lib/useMoneyFacts";
import { updateClass } from "../api/endpoints";
import { usePaymentsVersion } from "../lib/paymentSheetContext";

export function ClassDetail() {
  const { id } = useParams();
  const classId = Number(id);
  const navigate = useNavigate();

  // Two reads rather than one: the roster is the existing students endpoint filtered by class,
  // so there is a single representation of "a list of students" across the app.
  // Refreshes after a payment taken from the shared sheet, wherever it was opened.
  const paymentsVersion = usePaymentsVersion();
  const state = useApi(
    () => Promise.all([getClass(classId), listStudents({ class_id: classId })]),
    [classId, paymentsVersion],
  );

  return (
    <div>
      <AsyncView state={state} onRetry={state.reload}>
        {([schoolClass, roster]) => (
          <ClassView
            schoolClass={schoolClass}
            roster={roster}
            onChanged={state.reload}
            onDeleted={() => navigate("/settings/classes")}
          />
        )}
      </AsyncView>
    </div>
  );
}

function ClassView({
  schoolClass,
  roster,
  onChanged,
  onDeleted,
}: {
  schoolClass: ClassDetailOut;
  roster: StudentListItem[];
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  // Said after a move, on this page: how many went, and where.
  const [moved, setMoved] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const remove = useMutation(deleteClass);
  const [askingDelete, setAskingDelete] = useState(false);
  const moneyFacts = useMoneyFacts();
  const readOnly = useReadOnly();
  const label = classLabel(schoolClass);
  const byName = (a: StudentListItem, b: StudentListItem) => a.full_name.localeCompare(b.full_name);
  const current = roster.filter((s) => s.status !== "inactive").sort(byName);
  const former = roster.filter((s) => s.status === "inactive").sort(byName);
  const row = (s: StudentListItem) => (
    <StudentRow
      key={s.id}
      to={`/students/${s.id}`}
      name={s.full_name}
      backLabel={label}
      facts={moneyFacts({ monthsOverdue: s.months_overdue, drift: s.cumulative_drift })}
      right={<OwedPill monthsOverdue={s.months_overdue} amountOwed={s.amount_owed} priceStatus={s.price_status} />}
    />
  );

  async function handleDelete() {
    setActionError(null);
    try {
      await remove.mutate(schoolClass.id);
      onDeleted();
    } catch (err) {
      // The common failure is a 409: the class still has students. Show the backend's
      // already-localized detail rather than guessing at the reason.
      setAskingDelete(false);
      setActionError(resolveErrorMessage(err, t));
    }
  }

  async function handleDownload() {
    setDownloadError(null);
    try {
      await downloadClassRoster(schoolClass.id, `${slugify(label)}-roster.pdf`, schoolClass.as_of);
    } catch (err) {
      // Offline above all: PDFs aren't kept for offline use, so say so instead of doing nothing.
      setDownloadError(resolveErrorMessage(err, t));
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <Link to="/settings/classes" className="-ml-1 flex min-h-11 items-center gap-1 self-start font-bold text-brand">
        <ChevronLeftIcon className="h-5 w-5" />
        {t("classes.backToClasses")}
      </Link>
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-3xl font-extrabold tracking-tight">{label}</h1>
        <p className="text-muted">
          {[
            t("dashboard.activeStudents", { count: current.length }),
            schoolClass.cumulative_drift > 0 && t("home.lateTotal", { count: schoolClass.cumulative_drift }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </header>

      {/* Pre-fills (and shows) the class on the enrolment form, never silently. Greyed out
          offline rather than hidden, so nothing moves (decision 0021). */}
      {readOnly ? (
        <span
          aria-disabled="true"
          className="flex min-h-12 cursor-not-allowed items-center justify-center gap-2 rounded-xl bg-brand px-5 font-bold text-brand-ink opacity-50 sm:self-start"
        >
          <PlusIcon className="h-5 w-5" />
          {t("classes.addStudent")}
        </span>
      ) : (
        <Link
          to={`/students/new?class_id=${schoolClass.id}`}
          className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand px-5 font-bold text-brand-ink hover:opacity-90 sm:self-start"
        >
          <PlusIcon className="h-5 w-5" />
          {t("classes.addStudent")}
        </Link>
      )}

      {renaming && (
        <RenameClassModal
          schoolClass={schoolClass}
          onClose={() => setRenaming(false)}
          onRenamed={() => {
            setRenaming(false);
            onChanged();
          }}
        />
      )}

      {moving && (
        <MoveStudentsModal
          schoolClass={schoolClass}
          roster={roster}
          onClose={() => setMoving(false)}
          onMoved={(message) => {
            setMoving(false);
            setMoved(message);
            onChanged();
          }}
        />
      )}
      {moved && (
        <p role="status" className="rounded-2xl bg-ok-soft p-4 font-bold text-ok">
          {moved}
        </p>
      )}

      {/* The group's current students; those who left in a section of their own below, out of
          the count, so the group reads as it is today (decision 0021). They stay listed, and
          movable, because a group with former students in it can't be deleted. */}
      {current.length === 0 ? (
        <p className="rounded-2xl border border-line bg-surface p-4 text-muted">{t("classes.rosterEmpty")}</p>
      ) : (
        <StudentRows label={label}>{current.map(row)}</StudentRows>
      )}
      {former.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-bold">{t("students.filters.left")}</h2>
          <StudentRows label={t("students.filters.left")}>{former.map(row)}</StudentRows>
        </section>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button variant="secondary" onClick={() => setRenaming(true)} disabled={readOnly}>
          {t("classes.rename")}
        </Button>
        {roster.length > 0 && (
          <Button
            variant="secondary"
            onClick={() => {
              setMoved(null);
              setMoving(true);
            }}
            disabled={readOnly}
          >
            {t("classes.move")}
          </Button>
        )}
        <Button
          variant="secondary"
          onClick={handleDownload}
        >
          {t("classes.downloadRoster")}
        </Button>
      </div>
      {downloadError && <p className="text-sm font-bold text-bad">{downloadError}</p>}

      {/* Alone at the bottom, away from the everyday buttons: deleting is rare and needs the
          class to be empty first (every student assigned counts, former ones too, as on the
          server), so it is only offered then, and asked in the page, never a browser pop-up. */}
      <div className="flex flex-col gap-2 border-t border-line pt-5">
        {schoolClass.student_count > 0 ? (
          <p className="text-sm text-muted">{t("classes.deleteNeedsEmpty")}</p>
        ) : askingDelete ? (
          <ConfirmBox
            danger
            messages={[t("classes.deleteConfirm")]}
            confirmLabel={t("classes.deleteYes")}
            pending={remove.status === "pending"}
            onConfirm={() => void handleDelete()}
            onCancel={() => setAskingDelete(false)}
          />
        ) : (
          <Button
            variant="ghost"
            onClick={() => setAskingDelete(true)}
            disabled={readOnly}
            className="text-bad sm:self-start"
          >
            {t("classes.delete")}
          </Button>
        )}
        {actionError && <p className="text-sm font-bold text-bad">{actionError}</p>}
      </div>
    </div>
  );
}

function RenameClassModal({
  schoolClass,
  onClose,
  onRenamed,
}: {
  schoolClass: ClassDetailOut;
  onClose: () => void;
  onRenamed: () => void;
}) {
  const { t } = useTranslation();
  const rename = useMutation(updateClass);
  const [name, setName] = useState(schoolClass.name);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError(t("classes.validation.nameRequired"));
      return;
    }
    try {
      await rename.mutate(schoolClass.id, { name: name.trim() });
      onRenamed();
    } catch (err) {
      setError(resolveErrorMessage(err, t));
    }
  }

  return (
    <Modal title={t("classes.renameTitle")} onClose={onClose} focusField>
      <form onSubmit={handleSubmit} className="space-y-4">
        <TextField
          id="class-rename"
          label={t("classes.name")}
          value={name}
          onChange={setName}
          error={error ?? undefined}
          autoCapitalize="words"
          required
        />
        <ActionBar>
          <Button type="submit" pending={rename.status === "pending"} className="min-h-12 w-full">
            {t("classes.rename")}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose} className="w-full">
            {t("common.cancel")}
          </Button>
        </ActionBar>
      </form>
    </Modal>
  );
}

/**
 * Put several of this group's students in another group at once: splitting a level into groups
 * (49 students of « 3AC Groupe A », really two groups) one student form at a time took dozens of
 * edits. One request, all or nothing; payments and lateness never change (a group only
 * organises students).
 */
function MoveStudentsModal({
  schoolClass,
  roster,
  onClose,
  onMoved,
}: {
  schoolClass: ClassDetailOut;
  roster: StudentListItem[];
  onClose: () => void;
  onMoved: (message: string) => void;
}) {
  const { t } = useTranslation();
  const classes = useApi(() => listClasses(), []);
  const move = useMutation(moveStudentsToClass);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Current students first, those who left after them (each says « Parti »): they can still be
  // moved, so the group can be emptied.
  const byName = (a: StudentListItem, b: StudentListItem) => a.full_name.localeCompare(b.full_name);
  const students = [
    ...roster.filter((s) => s.status !== "inactive").sort(byName),
    ...roster.filter((s) => s.status === "inactive").sort(byName),
  ];

  // The same level's other groups first: splitting 3AC into A and B is the usual move.
  const others = (rows: ClassListItem[]) =>
    rows
      .filter((c) => c.id !== schoolClass.id)
      .sort((a, b) => Number(b.level === schoolClass.level) - Number(a.level === schoolClass.level));

  function toggle(id: number) {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Preselected only within the same level: moving 24 students to « 1AC — Groupe A » because it
  // came first would put every one of them at the wrong level without a word.
  const preset = (choices: ClassListItem[]) => choices.find((c) => c.level === schoolClass.level);
  const chosen = (choices: ClassListItem[]) =>
    target ? choices.find((c) => String(c.id) === target) : preset(choices);

  async function handleSubmit(e: FormEvent, choices: ClassListItem[]) {
    e.preventDefault();
    setError(null);
    const to = chosen(choices);
    if (!to || picked.size === 0) return;
    try {
      await move.mutate(to.id, [...picked]);
      // The group's whole name on one line: « 2BAC — Groupe » then « B. » alone reads badly.
      onMoved(t("classes.moved", { count: picked.size, group: classLabel(to).replace(/ /g, "\u00a0") }));
    } catch (err) {
      setError(resolveErrorMessage(err, t));
    }
  }

  return (
    <Modal title={t("classes.moveTitle")} onClose={onClose}>
      <AsyncView state={classes} onRetry={classes.reload}>
        {(rows) => {
          const choices = others(rows);
          if (choices.length === 0) {
            return (
              <div className="flex flex-col gap-4">
                <p>{t("classes.moveNoOther")}</p>
                <Link to="/settings/classes" className="flex min-h-11 items-center font-bold text-brand">
                  {t("classes.backToClasses")}
                </Link>
              </div>
            );
          }
          return (
            <form onSubmit={(e) => void handleSubmit(e, choices)} className="flex flex-col gap-4">
              <Select
                id="move-to"
                label={t("classes.moveTo")}
                value={target || String(preset(choices)?.id ?? "")}
                onChange={setTarget}
                options={[
                  ...(preset(choices) ? [] : [{ value: "", label: t("classes.moveChoose") }]),
                  ...choices.map((c) => ({ value: String(c.id), label: classLabel(c) })),
                ]}
              />
              <fieldset className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-3">
                  <legend className="text-sm font-bold">{t("classes.moveWho")}</legend>
                  <button
                    type="button"
                    onClick={() =>
                      setPicked(picked.size === students.length ? new Set() : new Set(students.map((s) => s.id)))
                    }
                    className="-mr-2 min-h-11 rounded-xl px-2 font-bold text-brand hover:bg-brand-soft"
                  >
                    {t(picked.size === students.length ? "classes.moveNone" : "classes.moveAll")}
                  </button>
                </div>
                <ul className="divide-y divide-line rounded-2xl border border-line">
                  {students.map((s) => (
                    <li key={s.id}>
                      <label className="flex min-h-12 cursor-pointer items-center gap-3 px-4 py-2">
                        <input
                          type="checkbox"
                          checked={picked.has(s.id)}
                          onChange={() => toggle(s.id)}
                          className="h-5 w-5 shrink-0 accent-brand"
                        />
                        <span className="min-w-0 flex-1 truncate">{s.full_name}</span>
                        {s.status === "inactive" && <span className="shrink-0 text-sm text-muted">{t("student.leftTitle")}</span>}
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
              {error && <p className="text-sm font-bold text-bad">{error}</p>}
              <ActionBar>
                <Button
                  type="submit"
                  pending={move.status === "pending"}
                  disabled={picked.size === 0 || !chosen(choices)}
                  className="min-h-12 w-full"
                >
                  {picked.size === 0 ? t("classes.moveNothing") : t("classes.moveSubmit", { count: picked.size })}
                </Button>
                <Button type="button" variant="ghost" onClick={onClose} className="w-full">
                  {t("common.cancel")}
                </Button>
              </ActionBar>
            </form>
          );
        }}
      </AsyncView>
    </Modal>
  );
}
