/**
 * The quick phrases offered under a new task's text (issue #22): the ids of catalogue entries
 * `tasks.phrases.<id>`, so they ship with the app, offline, in both languages. The one place to
 * change the list; the teacher can't edit it yet (that would need a decision record: where it is
 * kept, how it syncs).
 *
 * A phrase never contains a student's name: the task shows its students under the text, and
 * French « de » doesn't elide before a name (decision 0020). Keep them short: they sit in one row
 * on a 390px screen.
 */
export const QUICK_PHRASES = ["checkNumber", "checkPayment", "chasePayment"] as const;

export type QuickPhrase = (typeof QUICK_PHRASES)[number];

/**
 * The text once a phrase is tapped: in place of an empty box, else after what is there, as a new
 * sentence (a full stop is added unless the text already ends with a mark).
 */
export function withPhrase(text: string, phrase: string): string {
  const base = text.trimEnd();
  if (base === "") return phrase;
  return `${base}${/[.!?;:,]$/.test(base) ? "" : "."} ${phrase}`;
}
