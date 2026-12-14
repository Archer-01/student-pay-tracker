import { useEffect, useRef } from "react";
import type { KeyboardEvent } from "react";

/** What the phone's Enter key says. The `enterKeyHint` attribute's own values. */
export type EnterKeyHint = "enter" | "done" | "go" | "next" | "previous" | "search" | "send";

const TEXT_TYPES = new Set(["text", "tel", "password", "email", "search", "url", "number"]);

/** The next field in the same form that Enter should move to: a text box or a textarea, not a
    date, a menu or a tick box (those open a picker, which Enter shouldn't do on its own). */
function nextField(input: HTMLInputElement): HTMLElement | null {
  const form = input.form;
  if (!form) return null;
  const all = Array.from(form.elements);
  for (const el of all.slice(all.indexOf(input) + 1)) {
    if (el instanceof HTMLTextAreaElement && !el.disabled && !el.readOnly) return el;
    if (el instanceof HTMLInputElement && TEXT_TYPES.has(el.type) && !el.disabled && !el.readOnly) {
      return el;
    }
  }
  return null;
}

/**
 * Enter on a phone's keyboard, for a text box inside a form: « Suivant » and a move to the next
 * field, except on the last one, which says « OK » and sends the form as the browser does.
 *
 * Shared by every text-like field, so no form has to wire it up. The key's label follows the form
 * as it is rendered (a field that appears later changes which one is last); pass `enterKeyHint`
 * to a field to pin it instead.
 */
export function useEnterKey(pinned?: EnterKeyHint) {
  const ref = useRef<HTMLInputElement>(null);

  // After every render, cheap: the form around this field can have gained or lost a field.
  useEffect(() => {
    const input = ref.current;
    if (!input || pinned) return;
    input.setAttribute("enterkeyhint", nextField(input) ? "next" : "done");
  });

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter" || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
    // A word still being composed (an IME): Enter confirms it, nothing more.
    if (e.nativeEvent.isComposing) return;
    const next = nextField(e.currentTarget);
    if (!next) return;
    e.preventDefault();
    next.focus();
    // `focus()` scrolls only until the field is barely in view, which can leave it under the
    // sheet's pinned action bar. (Optional call: jsdom has no scrollIntoView.)
    next.scrollIntoView?.({ block: "center" });
  }

  return { ref, onKeyDown, enterKeyHint: pinned };
}
