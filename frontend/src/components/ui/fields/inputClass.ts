/** Shared input styling for all form fields: tall enough for a thumb, with a red border on error. */
export function inputClass(error?: boolean): string {
  return `min-h-12 w-full rounded-xl border-2 bg-surface px-3 py-2 text-base text-ink placeholder:text-placeholder focus:outline-none ${
    error ? "border-bad" : "border-line focus:border-brand"
  }`;
}

/**
 * For the native date and month pickers, on top of `inputClass`. iOS Safari draws them at their
 * own width, about 30 px wider than `w-full` on a phone, so they ran past the sheet's edge, and
 * centres their text; without the native appearance they fill the field like any other and read
 * from the left. The picker still opens on a tap.
 */
export const pickerClass = "appearance-none [&::-webkit-date-and-time-value]:text-left";
