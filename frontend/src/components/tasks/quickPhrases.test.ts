import { describe, expect, it } from "vitest";
import fr from "../../i18n/locales/fr.json";
import en from "../../i18n/locales/en.json";
import { QUICK_PHRASES, withPhrase } from "./quickPhrases";

describe("withPhrase", () => {
  it("replaces an empty box, whitespace included", () => {
    expect(withPhrase("", "Call the parents")).toBe("Call the parents");
    expect(withPhrase("  \n", "Call the parents")).toBe("Call the parents");
  });

  it("goes after what is there, as a new sentence", () => {
    expect(withPhrase("Ask about the room", "Call the parents")).toBe("Ask about the room. Call the parents");
    expect(withPhrase("Ask about the room  ", "Call the parents")).toBe("Ask about the room. Call the parents");
  });

  it("adds no second mark after one", () => {
    expect(withPhrase("Is it paid?", "Call the parents")).toBe("Is it paid? Call the parents");
    expect(withPhrase("Done.", "Call the parents")).toBe("Done. Call the parents");
  });
});

describe("QUICK_PHRASES", () => {
  const phrases = (catalogue: typeof fr) => QUICK_PHRASES.map((id) => catalogue.tasks.phrases[id]);

  it("has a phrase in both languages for every id, each short enough for a phone's row", () => {
    for (const list of [phrases(fr), phrases(en)]) {
      for (const phrase of list) {
        expect(phrase).toBeTruthy();
        expect(phrase.length).toBeLessThanOrEqual(30);
      }
    }
  });

  it("has no catalogue entry that the list doesn't offer", () => {
    expect(Object.keys(fr.tasks.phrases).sort()).toEqual([...QUICK_PHRASES].sort());
    expect(Object.keys(en.tasks.phrases).sort()).toEqual([...QUICK_PHRASES].sort());
  });
});
