import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "../test/render";
import * as endpoints from "../api/endpoints";
import { AnnualReport } from "./AnnualReport";

const share = (teacher: string, school: string) => ({ percent: "25", school, teacher });

beforeEach(() => {
  // A school year (decision 0022): September 2026 to August 2027, in that order.
  vi.spyOn(endpoints, "getAnnualReport").mockResolvedValue({
    school_year: 2026,
    total_collected: "1610.00",
    payments_count: 7,
    share: share("1207.50", "402.50"),
    months: Array.from({ length: 12 }, (_, i) => {
      const month = ((8 + i) % 12) + 1;
      const year = month >= 9 ? 2026 : 2027;
      return month === 10
        ? { year, month, collected: "1610.00", payments_count: 7, share: share("1207.50", "402.50") }
        : { year, month, collected: "0.00", payments_count: 0, share: share("0.00", "0.00") };
    }),
  } as never);
});

describe("Bilan › Année, month by month", () => {
  it("gives each month one line: its name, how many payments, and the amount", async () => {
    renderWithProviders(<AnnualReport />);
    const months = await screen.findByRole("list", { name: "Months" });
    const items = within(months).getAllByRole("listitem");
    expect(items).toHaveLength(12);
    // September first; each month says its year, since the school year spans two.
    expect(items[0]).toHaveTextContent(/^September 2026/);
    expect(items[11]).toHaveTextContent(/^August 2027/);
    expect(items[1]).toHaveTextContent(/^October 20267 payments1,610 DH$/);
    // The share is in the Répartition card above and in Bilan › École, not on every month.
    expect(within(months).queryByText(/your share/i)).not.toBeInTheDocument();
  });

  it("mutes a month where nothing came in", async () => {
    renderWithProviders(<AnnualReport />);
    const months = await screen.findByRole("list", { name: "Months" });
    const items = within(months).getAllByRole("listitem");
    expect(items[0]).toHaveClass("text-muted");
    expect(items[1]).not.toHaveClass("text-muted");
  });
});

describe("Bilan › Année, the school year (decision 0022)", () => {
  it("opens on the current school year and names it as one, 2026–2027", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-02-10T10:00:00") });
    renderWithProviders(<AnnualReport />);
    // February 2027 is in the school year that began in September 2026.
    expect(await screen.findByText("2026–2027")).toBeInTheDocument();
    expect(endpoints.getAnnualReport).toHaveBeenCalledWith(2026);
    vi.useRealTimers();
  });
});
