import { useEffect } from "react";

/** Things a tap on is meant for: leave their taps alone, so the keyboard stays for a field and
    a button still does what it says. The sheet's own panel is not one (it has a tabindex only so
    it can take focus). */
const TAPPABLE = "input, textarea, select, button, a, label, summary, [role='button'], [role='menuitem']";

const TAP_MOVE_PX = 10;
const TAP_MAX_MS = 500;

function isTyping(el: Element | null): el is HTMLElement {
  if (el instanceof HTMLTextAreaElement) return true;
  return el instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit", "range"].includes(el.type);
}

/**
 * A tap on empty space closes the phone's keyboard (the field loses focus).
 *
 * On iOS the keyboard otherwise stays until Enter, hiding half a page, and there is no « Done »
 * on a number pad. A *tap* only: a finger that moves is scrolling (the browser then cancels the
 * pointer), and the keyboard stays for that. Pointer events rather than `click`, which iOS doesn't
 * send for a tap on something that isn't clickable.
 */
export function useDismissKeyboardOnTap() {
  useEffect(() => {
    let start: { x: number; y: number; at: number } | null = null;

    const onDown = (e: PointerEvent) => {
      start = e.pointerType === "touch" ? { x: e.clientX, y: e.clientY, at: e.timeStamp } : null;
    };
    const onCancel = () => {
      start = null;
    };
    const onUp = (e: PointerEvent) => {
      const down = start;
      start = null;
      if (!down) return;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > TAP_MOVE_PX) return;
      if (e.timeStamp - down.at > TAP_MAX_MS) return;
      const typing = document.activeElement;
      if (!isTyping(typing)) return;
      if (e.target instanceof Element && e.target.closest(TAPPABLE)) return;
      typing.blur();
    };

    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointerup", onUp, true);
    document.addEventListener("pointercancel", onCancel, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("pointercancel", onCancel, true);
    };
  }, []);
}
