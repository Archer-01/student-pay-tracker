import type { ReactNode } from "react";

/**
 * The bottom of a sheet or of a long form (decision 0021): pinned to the bottom of what scrolls,
 * so its main button, or the question that takes its place, is always in view. In a sheet it
 * sits at the sheet's bottom edge, which `Modal` keeps above the keyboard; on a page, just above
 * the tab bar (on a computer, the window's bottom).
 *
 * It holds one of two things, never more: the main button, full width, with « Annuler » as text
 * under it; or a `ConfirmBox` asking before that save. A line that belongs to the main button
 * (« Hors ligne : … gardé sur le téléphone ») goes above it, inside the bar. Everything else, a
 * delete or a « Retirer » included, stays in the sheet's body and asks through this bar.
 */
export function ActionBar({ children, page = false }: { children: ReactNode; page?: boolean }) {
  if (page) {
    // A band across the page (the main column's padding undone), its buttons the width of a form.
    // Put it outside any `Card`: `overflow-hidden` there would stop it from pinning.
    return (
      <div className="sticky bottom-[calc(4rem+1px+env(safe-area-inset-bottom))] z-30 -mx-4 border-t border-line bg-ground px-4 py-3 sm:-mx-6 sm:px-6 lg:bottom-0 lg:-mx-10 lg:px-10">
        <div className="flex max-w-lg flex-col gap-2">{children}</div>
      </div>
    );
  }
  return (
    // `!` on the margins: a form spaced with `space-y-*` would otherwise override them (its
    // `> * + *` rule is more specific), leaving a gap under the bar and the inset counted twice.
    <div className="sticky bottom-0 z-10 -mx-5 !mb-[calc(-1.5rem-env(safe-area-inset-bottom))] !mt-2 flex flex-col gap-2 border-t border-line bg-surface px-5 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3">
      {children}
    </div>
  );
}
