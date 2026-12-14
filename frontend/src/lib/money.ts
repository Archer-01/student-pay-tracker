import i18n from "../i18n";

/**
 * Money arrives as decimal strings (e.g. "300.00") — render as-is, never parse to a JS float for
 * math. `Number()` here only feeds `Intl` for display.
 *
 * Fees are whole dirhams, so cents appear only when there are some ("240 DH", "240,50 DH"), and
 * the currency is always named unless the caller says the sentence already does.
 */
export function formatMoney(value: string, { currency = true }: { currency?: boolean } = {}): string {
  const cents = /\.(\d+)/.exec(value)?.[1] ?? "";
  const hasCents = /[1-9]/.test(cents);
  const number = new Intl.NumberFormat(i18n.language, {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(Number(value));
  return currency ? `${number}\u00a0DH` : number;
}

/** "25" → "25 %" in French, "25%" in English. `Number` only feeds `Intl` for display. */
export function formatPercent(value: string): string {
  return new Intl.NumberFormat(i18n.language, { style: "percent", maximumFractionDigits: 2 }).format(
    Number(value) / 100,
  );
}

/**
 * Whether typed text is a plain decimal number: digits and at most one decimal point ("200",
 * "199.5", ".5"), after the comma was turned into a point. `Number()` alone also takes "1e3",
 * "Infinity" and "+5", which the server would read as 1000, refuse, or take as typed.
 */
export function isPlainDecimal(typed: string): boolean {
  return /^(\d+\.?\d*|\.\d+)$/.test(typed);
}

/** Whether a typed amount is zero ("0", "0,00", " 0.0 "); empty is not zero, it means "none". */
export function isZeroAmount(value: string): boolean {
  const typed = value.trim().replace(",", ".");
  return typed !== "" && Number(typed) === 0;
}

/**
 * `a − b` for two decimal strings, in cents so no float rounding creeps in, never below 0:
 * "2480.00" − "1910.00" → "570.00". What is still to come this month on Accueil (decision 0021).
 */
export function remainingAmount(a: string, b: string): string {
  const cents = (value: string) => {
    const [whole = "0", fraction = ""] = value.split(".");
    return Number(whole) * 100 + Number(fraction.padEnd(2, "0").slice(0, 2));
  };
  const left = Math.max(0, cents(a) - cents(b));
  return `${Math.floor(left / 100)}.${String(left % 100).padStart(2, "0")}`;
}
