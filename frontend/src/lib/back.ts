/** Where a student page was opened from, carried in the router's state by `StudentRow`. */
export type BackState = { from?: string; fromLabel?: string };

/**
 * Where « ‹ » goes from a page opened by a `StudentRow`, and what it says: back to that page, by
 * its own name (Accueil, Élèves, À faire, Bilan, or the label the row gave), else to the fallback.
 */
export function backTo(
  state: unknown,
  fallback: { to: string; label: string },
  names: Record<string, string>,
): { to: string; label: string } {
  const back = (state ?? {}) as BackState;
  if (!back.from) return fallback;
  const path = back.from.split("?")[0]!;
  const section = path === "/" ? "/" : "/" + (path.split("/")[1] ?? "");
  const label = back.fromLabel ?? names[section] ?? fallback.label;
  return { to: back.from, label };
}
