import { useTranslation } from "react-i18next";
import { removeEntry, type TaskEntry, type TickEntry } from "../../lib/outbox";
import { Button } from "../ui";

/**
 * Tasks and ticks kept on the phone that the server refused (decision 0018), each with what was
 * typed and the server's reason, until « J'ai vérifié ». Like refused payments on Accueil: never
 * dropped without the teacher seeing them.
 */
export function RefusedTasks({ entries }: { entries: (TaskEntry | TickEntry)[] }) {
  const { t } = useTranslation();
  if (entries.length === 0) return null;
  return (
    <section aria-labelledby="tasks-refused" className="flex flex-col gap-3 rounded-2xl bg-bad-soft p-4 text-ink">
      <h2 id="tasks-refused" className="font-bold text-bad">
        {t("tasks.refusedTitle", { count: entries.length })}
      </h2>
      <ul className="flex flex-col gap-3">
        {entries.map((e) => (
          <li key={e.key} className="flex flex-col gap-2 rounded-xl bg-surface p-3">
            <span className="whitespace-pre-line break-words font-bold">{e.text}</span>
            {/* Who it is about: a noted action (« Marquer comme parti ») doesn't name them itself. */}
            {e.kind === "task" && e.students.length > 0 && (
              <span className="text-sm">{e.students.map((s) => s.full_name).join(", ")}</span>
            )}
            <span className="text-sm text-muted">
              {t(e.kind === "task" ? "tasks.refusedCreate" : e.done ? "tasks.refusedTick" : "tasks.refusedUntick")}
            </span>
            <p className="text-sm">{e.refused?.message}</p>
            <Button variant="secondary" onClick={() => removeEntry(e.key)} className="sm:self-start">
              {t("outbox.dismiss")}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
