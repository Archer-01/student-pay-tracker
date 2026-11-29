import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Modal } from "./Modal";

/** True from `sm` (640 px) up, where a menu can open under its button instead of as a sheet. */
function useWide(): boolean {
  const query = "(min-width: 640px)";
  const [wide, setWide] = useState(() => typeof window.matchMedia === "function" && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(query);
    const update = () => setWide(list.matches);
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, []);
  return wide;
}

/**
 * A short list of actions opened from a button (« ⋯ ») (decision 0021, D2): a bottom sheet on a
 * phone, where the thumb is; on a computer a small menu anchored under the button, like any
 * desktop app, rather than a panel in the middle of the screen far from where the click was.
 *
 * The anchored menu closes on Escape, on a click outside, or when focus leaves it; it takes focus
 * on opening (the first action), moves with the arrow keys, and gives focus back to the button.
 */
export function ActionMenu({
  title,
  anchor,
  onClose,
  header,
  children,
}: {
  /** Names the menu (the sheet's title on a phone, the menu's label on a computer). */
  title: string;
  anchor: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** One line above the actions (offline: « Hors ligne · noter pour plus tard »). */
  header?: ReactNode;
  /** The actions: buttons, one per row. */
  children: ReactNode;
}) {
  const wide = useWide();
  if (!wide) {
    return (
      <Modal title={title} onClose={onClose}>
        {header && <div className="-mt-1 mb-2">{header}</div>}
        {children}
      </Modal>
    );
  }
  return (
    <AnchoredMenu title={title} anchor={anchor} onClose={onClose} header={header}>
      {children}
    </AnchoredMenu>
  );
}

function AnchoredMenu({
  title,
  anchor,
  onClose,
  header,
  children,
}: {
  title: string;
  anchor: RefObject<HTMLElement | null>;
  onClose: () => void;
  header?: ReactNode;
  children: ReactNode;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; right: number } | null>(null);

  // Under the button, its right edge on the button's right edge.
  useLayoutEffect(() => {
    const place = () => {
      const rect = anchor.current?.getBoundingClientRect();
      if (rect) setPosition({ top: rect.bottom + 8, right: Math.max(8, window.innerWidth - rect.right) });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor]);

  // Focus the first action once the menu is placed (a browser won't focus it while it is still
  // hidden, waiting for its position); give focus back to the button on closing.
  const placed = position !== null;
  useEffect(() => {
    if (placed) menuRef.current?.querySelector<HTMLElement>("button:not([disabled])")?.focus();
  }, [placed]);
  useEffect(() => {
    const opener = anchor.current;
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, [anchor]);

  // A click outside closes it (the button itself too: it toggles).
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      // The button's own click toggles the menu: closing here first would only reopen it.
      if (anchor.current?.contains(target)) return;
      if (!menuRef.current?.contains(target)) onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [anchor, onClose]);

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? []);
    if (items.length === 0) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "ArrowDown" ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
    items[next]!.focus();
  }

  return createPortal(
    <div
      ref={menuRef}
      role="dialog"
      aria-label={title}
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        const to = e.relatedTarget as Node | null;
        // Focus moving to the « ⋯ » button is its own click, which toggles the menu closed.
        if (anchor.current?.contains(to)) return;
        if (!menuRef.current?.contains(to)) onClose();
      }}
      style={position ? { top: position.top, right: position.right } : { visibility: "hidden" }}
      className="fixed z-50 w-80 animate-fade-in rounded-2xl border border-line bg-surface p-2 shadow-2xl"
    >
      {header && <div className="px-2 pb-2 pt-1">{header}</div>}
      {children}
    </div>,
    document.body,
  );
}
