import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";
// The app's real i18n singleton, so tests assert on the copy the teacher actually sees and a
// missing translation key fails a test rather than rendering its own name.
import i18n from "../i18n";
import { resetOutboxForTests } from "../lib/outbox";
import { resetOutboxSenderForTests } from "../lib/outboxSender";
import { resetConnectivity } from "../lib/connectivity";

beforeEach(async () => {
  // Locale leaks between tests otherwise: one that switches to French would change every
  // assertion after it.
  await i18n.changeLanguage("en");
});

afterEach(() => {
  cleanup();
  // jsdom's storage lives as long as the test file: clear it so one test's theme, locale or
  // offline-copy time doesn't reach the next.
  localStorage.clear();
  // Read back from the cleared storage, as a fresh page load would.
  resetOutboxForTests();
  resetOutboxSenderForTests();
  // A test that marks the app offline and fails before undoing it mustn't make the next one
  // offline too.
  resetConnectivity();
});
