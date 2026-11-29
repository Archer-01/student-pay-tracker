import { describe, expect, it } from "vitest";
import { backTo } from "./back";

const fallback = { to: "/students", label: "Students" };
const names = { "/": "Home", "/students": "Students", "/tasks": "To do", "/reports": "Reports" };

describe("backTo: where a student page's « ‹ » goes (decision 0021)", () => {
  it("goes back to the page the row was on, by that page's name", () => {
    expect(backTo({ from: "/" }, fallback, names)).toEqual({ to: "/", label: "Home" });
    expect(backTo({ from: "/reports/monthly" }, fallback, names)).toEqual({ to: "/reports/monthly", label: "Reports" });
  });

  it("keeps Élèves' filter and search, which live in the address", () => {
    expect(backTo({ from: "/students?filter=owing&q=am" }, fallback, names)).toEqual({
      to: "/students?filter=owing&q=am",
      label: "Students",
    });
  });

  it("uses the label the row gave, for a page its section can't name (a group)", () => {
    expect(backTo({ from: "/settings/classes/5", fromLabel: "2BAC — Groupe A" }, fallback, names)).toEqual({
      to: "/settings/classes/5",
      label: "2BAC — Groupe A",
    });
  });

  it("falls back to Élèves when opened from a link or a bookmark", () => {
    expect(backTo(null, fallback, names)).toEqual(fallback);
    expect(backTo({}, fallback, names)).toEqual(fallback);
  });
});
