import { describe, expect, it } from "vitest";
import { matchesName } from "./search";

describe("matchesName", () => {
  it("finds a name anywhere in it, without case or accents", () => {
    expect(matchesName("Mehdi Sélami", "sela")).toBe(true);
    expect(matchesName("Salma Benali", "BEN")).toBe(true);
    expect(matchesName("Salma Benali", " salma ")).toBe(true);
    expect(matchesName("Salma Benali", "")).toBe(true);
    expect(matchesName("Salma Benali", "amina")).toBe(false);
  });
});
