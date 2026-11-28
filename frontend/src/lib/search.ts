/**
 * Whether a name matches what was typed: anywhere in it, without case or accents ("sela" finds
 * Mehdi Sélami, "BEN" Salma Benali). Done on the phone rather than by the server, so a search
 * works offline on the stored list of students (decision 0017).
 */
export function matchesName(fullName: string, query: string): boolean {
  const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
  return query === "" || fold(fullName).includes(fold(query.trim()));
}
