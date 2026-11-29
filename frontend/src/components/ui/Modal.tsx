import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

/** Anything a user can tab to. Disabled and `tabindex="-1"` elements are deliberately excluded. */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Lightweight modal: a sheet that rises from the bottom on a phone (where the thumb already is,
 * and the way phone apps present a quick task) and a centred panel from `sm` up. Closes on
 * backdrop click, the × button, or Escape.
 *
 * Focus is managed, because `aria-modal` is a promise to assistive technology that the rest of
 * the page is inert — and on its own it does nothing to make that true:
 *
 * - opening moves focus into the dialog, so a keyboard user isn't left behind the overlay;
 * - Tab and Shift+Tab wrap inside it rather than walking onto the page underneath;
 * - closing returns focus to whatever opened it, so the user keeps their place;
 * - the page behind is locked from scrolling while it is open.
 *
 * It fills the part of the screen that is actually visible (`visualViewport`), not the layout
 * viewport: with the on-screen keyboard up, a sheet sized in `vh` ran behind the keyboard, and so
 * did its main button (decision 0021). The sheet scrolls inside itself; on a computer it is
 * centred and never taller than the window.
 */
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const visible = useVisibleViewport();

  // Escape closes. Kept in its own effect so it re-binds if `onClose` changes identity.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;

    // Prefer the first field over the × button: these dialogs are mostly forms, and landing on
    // "close" is a poor first stop. Falls back to the panel itself when there is nothing to fill in.
    const firstField = bodyRef.current?.querySelector<HTMLElement>(FOCUSABLE);
    (firstField ?? dialogRef.current)?.focus();
    // A text already filled in (a task to complete, a note to edit) is continued, not typed in
    // front of: focus alone leaves the caret at its start.
    if (firstField instanceof HTMLTextAreaElement) {
      firstField.setSelectionRange(firstField.value.length, firstField.value.length);
    }

    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = overflow;
      // The opener may have unmounted with the dialog (a row that was deleted, say).
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  function trapTab(e: React.KeyboardEvent) {
    if (e.key !== "Tab") return;
    // Re-queried on each press: dialog contents change as fields appear and disappear.
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [],
    );
    if (focusable.length === 0) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;

    if (e.shiftKey && (active === first || active === dialogRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return createPortal(
    <div
      className="fixed inset-x-0 top-0 z-50 flex h-full animate-fade-in items-end justify-center bg-black/45 sm:items-center sm:p-4"
      style={visible}
      onClick={onClose}
      role="presentation"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={trapTab}
        className="max-h-[92%] w-full animate-sheet-up scroll-pb-40 overflow-y-auto overscroll-contain rounded-t-3xl bg-surface shadow-2xl focus:outline-none sm:max-h-full sm:max-w-md sm:animate-dialog-in sm:rounded-3xl"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 bg-surface px-5 pb-2 pt-5">
          <h2 id={titleId} className="font-display text-xl font-extrabold tracking-tight text-ink">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ground text-muted hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
          >
            ✕
          </button>
        </div>
        <div ref={bodyRef} className="px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-2">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * The visible part of the screen, as a position for a fixed overlay: the keyboard on a phone or
 * a tablet shrinks it, and on iOS it can also be scrolled down within the page. Without
 * `visualViewport` (old browsers, tests) the overlay simply fills the window.
 */
function useVisibleViewport(): CSSProperties | undefined {
  const [style, setStyle] = useState<CSSProperties | undefined>(undefined);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      setStyle({ height: vv.height, top: vv.offsetTop });
      // The keyboard just opened or closed: the field being typed in may now sit under the
      // sheet's bar. Brought back to the middle of what is visible (the sheet's `scroll-pb`
      // keeps it clear of the bar when the browser scrolls to it itself).
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && focused.closest('[role="dialog"]')) {
        requestAnimationFrame(() => focused.scrollIntoView?.({ block: "center" }));
      }
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);
  return style;
}
