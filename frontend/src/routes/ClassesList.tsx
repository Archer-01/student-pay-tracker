import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { createClass, listClasses } from "../api/endpoints";
import type { ClassLevel } from "../api/types";
import { useApi } from "../lib/useApi";
import { useReadOnly } from "../lib/connectivity";
import { useMutation } from "../lib/useMutation";
import { fieldErrors, resolveErrorMessage } from "../lib/errors";
import { CLASS_LEVELS } from "../lib/classes";
import { ActionBar, AsyncView, Button, Modal, Select, TextField } from "../components/ui";
import { ChevronLeftIcon, ChevronRightIcon, PlusIcon } from "../components/icons";

/**
 * Réglages › Niveaux et groupes: each level (3AC, 2BAC…) with its groups under it, one line each with its size and lateness. A group is what the API calls a
 * class (a level and a name); the teacher used to type the level again in the name (« 3APIC
 * Groupe A »), so the screen now shows the level once and asks for the group only. Set up at the
 * start of the year and rarely touched after, which is why it lives under Réglages.
 */
export function ClassesList() {
  const { t } = useTranslation();
  // The level the new group is for: picked in the form, or preset from its level's button.
  const [creating, setCreating] = useState<ClassLevel | "any" | null>(null);
  const readOnly = useReadOnly();
  const state = useApi(() => listClasses(), []);

  return (
    <div className="flex flex-col gap-4">
      <Link to="/settings" className="-ml-1 flex min-h-11 items-center gap-1 self-start font-bold text-brand">
        <ChevronLeftIcon className="h-5 w-5" />
        {t("nav.settings")}
      </Link>
      {/* Wraps rather than squeezing the button's words onto two lines beside a long title. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl font-extrabold tracking-tight">{t("pages.classes")}</h1>
        <Button onClick={() => setCreating("any")} disabled={readOnly} className="whitespace-nowrap">
          <PlusIcon className="h-5 w-5" />
          {t("classes.create")}
        </Button>
      </div>

      {creating && (
        <CreateClassModal
          initialLevel={creating === "any" ? undefined : creating}
          onClose={() => setCreating(null)}
          onCreated={() => {
            setCreating(null);
            state.reload();
          }}
        />
      )}

      <AsyncView
        state={state}
        onRetry={state.reload}
        isEmpty={(rows) => rows.length === 0}
        emptyMessage={t("classes.empty")}
      >
        {(rows) => (
          <div className="flex flex-col gap-6">
            {CLASS_LEVELS.filter((level) => rows.some((c) => c.level === level)).map((level) => (
              <section key={level} aria-labelledby={`level-${level}`} className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-3">
                  <h2 id={`level-${level}`} className="font-display text-xl font-extrabold tracking-tight">
                    {level}
                  </h2>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => setCreating(level)}
                      aria-label={t("classes.addGroupTo", { level })}
                      className="-mr-2 flex min-h-11 items-center gap-1 rounded-xl px-2 font-bold text-brand hover:bg-brand-soft"
                    >
                      <PlusIcon className="h-5 w-5" />
                      {t("classes.addGroup")}
                    </button>
                  )}
                </div>
          <ul
            aria-label={level}
            className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface"
          >
            {rows.filter((c) => c.level === level).map((c) => (
              <li key={c.id}>
                <Link to={`/settings/classes/${c.id}`} className="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-ground">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold">{c.name}</span>
                    <span className="block truncate text-sm text-muted">
                      {[
                        t("dashboard.activeStudents", { count: c.student_count }),
                        c.cumulative_drift > 0 && t("home.lateTotal", { count: c.cumulative_drift }),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <ChevronRightIcon className="h-5 w-5 text-muted" />
                </Link>
              </li>
            ))}
          </ul>
              </section>
            ))}
          </div>
        )}
      </AsyncView>
    </div>
  );
}

function CreateClassModal({
  initialLevel,
  onClose,
  onCreated,
}: {
  initialLevel?: ClassLevel;
  onClose: () => void;
  onCreated: () => void;
}) {
  const { t } = useTranslation();
  const create = useMutation(createClass);
  const [level, setLevel] = useState<ClassLevel>(initialLevel ?? CLASS_LEVELS[0]);
  const [name, setName] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!name.trim()) {
      setErrors({ name: t("classes.validation.nameRequired") });
      return;
    }
    setErrors({});
    try {
      await create.mutate({ level, name: name.trim() });
      onCreated();
    } catch (err) {
      const fields = fieldErrors(err);
      if (Object.keys(fields).length > 0) setErrors(fields);
      else setFormError(resolveErrorMessage(err, t));
    }
  }

  return (
    <Modal title={t("classes.createTitle")} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <Select
          id="class-level"
          label={t("classes.level")}
          value={level}
          onChange={(value) => setLevel(value as ClassLevel)}
          options={CLASS_LEVELS.map((l) => ({ value: l, label: l }))}
        />
        <TextField
          id="class-name"
          label={t("classes.name")}
          value={name}
          onChange={setName}
          hint={t("classes.namePlaceholder")}
          error={errors.name}
          required
        />
        {formError && <p className="text-sm font-bold text-bad">{formError}</p>}
        <ActionBar>
          <Button type="submit" pending={create.status === "pending"} className="min-h-12 w-full">
            {t("classes.submit")}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose} className="w-full">
            {t("common.cancel")}
          </Button>
        </ActionBar>
      </form>
    </Modal>
  );
}
