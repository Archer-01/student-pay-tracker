import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "./Button";

/**
 * A question asked in place before a save, never a browser pop-up: the form's own buttons give
 * way to it until it's answered. Amber, not red: nothing is lost, it only checks a choice that
 * has consequences (a price of 0, a corrected join date). Each message is one sentence.
 */
export function ConfirmBox({
  messages,
  onConfirm,
  onCancel,
  pending,
  confirmLabel,
  danger,
  detail,
}: {
  messages: string[];
  /** One plain line under the question, not bold: what to do instead, say. */
  detail?: string;
  /** What « oui » does, when not a save (« Oui, inscrire »). */
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  pending?: boolean;
  /** Deleting something: red, like the other deletions, rather than the amber of a check. */
  danger?: boolean;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  // Brought into view when it appears, clear of the tab bar (its scroll margin): asked at the end
  // of a page (« Se déconnecter »), it would otherwise appear below the screen. In a sheet's bar
  // it is already in view, and nothing moves.
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <div
      ref={ref}
      className={`flex scroll-mb-[calc(5rem+env(safe-area-inset-bottom))] flex-col gap-3 rounded-2xl p-3 lg:scroll-mb-4 ${danger ? "bg-bad-soft" : "bg-warn-soft"}`}
      role="group"
      aria-live="polite"
    >
      {messages.map((message) => (
        <p key={message} className="font-bold text-ink">
          {message}
        </p>
      ))}
      {detail && <p className="text-sm text-ink">{detail}</p>}
      {/* The same order as every sheet's bottom (decision 0021): the answer that acts, full width,
          then « Non, revenir » as text under it. type="button": inside a form, a plain button
          submits it, and would ask again. Not « Annuler »: next to a form whose own « Annuler »
          closes it, this one only goes back. */}
      <div className="flex flex-col gap-2">
        <Button
          type="button"
          variant={danger ? "danger" : "primary"}
          pending={pending}
          onClick={onConfirm}
          className="min-h-12 w-full"
        >
          {confirmLabel ?? t("common.yesSave")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} className="w-full">
          {t("common.noGoBack")}
        </Button>
      </div>
    </div>
  );
}
