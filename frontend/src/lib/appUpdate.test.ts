import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchForNewVersion, type AppUpdateEnv } from "./appUpdate";

let visibility: DocumentVisibilityState;
let path: string;
let online: boolean;
let writing: boolean;
let container: EventTarget & { controller: object | null };
let update: ReturnType<typeof vi.fn>;
let reload: ReturnType<typeof vi.fn>;
let stop: () => void;

function start(controller: object | null = {}) {
  container = Object.assign(new EventTarget(), { controller });
  const env: AppUpdateEnv = {
    container: container as unknown as AppUpdateEnv["container"],
    registration: { update } as unknown as AppUpdateEnv["registration"],
    doc: document,
    path: () => path,
    online: () => online,
    writing: () => writing,
    reload,
  };
  stop = watchForNewVersion(env);
}

/** The new build's worker has taken over the page. */
function newWorker() {
  container.dispatchEvent(new Event("controllerchange"));
}

function goAwayAndBack() {
  visibility = "hidden";
  document.dispatchEvent(new Event("visibilitychange"));
  visibility = "visible";
  document.dispatchEvent(new Event("visibilitychange"));
}

function type(into: HTMLElement) {
  into.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  path = "/";
  online = true;
  writing = false;
  update = vi.fn().mockResolvedValue(undefined);
  reload = vi.fn();
});
afterEach(() => {
  stop();
  document.body.innerHTML = "";
  delete (document as { visibilityState?: unknown }).visibilityState;
});

describe("watchForNewVersion", () => {
  it("looks for a new version each time the app comes back, and reloads only once one took over", () => {
    start();
    goAwayAndBack();
    expect(update).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();

    newWorker();
    expect(reload).not.toHaveBeenCalled(); // never in front of the teacher
    goAwayAndBack();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("doesn't reload when the page had no worker: its first one is the same version", () => {
    start(null);
    newWorker();
    goAwayAndBack();
    expect(reload).not.toHaveBeenCalled();

    // A real new version after that one does count.
    newWorker();
    goAwayAndBack();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("waits while a sheet is open, and reloads once it is closed", () => {
    start();
    newWorker();
    const sheet = document.createElement("div");
    sheet.setAttribute("role", "dialog");
    document.body.append(sheet);
    goAwayAndBack();
    expect(reload).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalled();

    sheet.remove();
    goAwayAndBack();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("waits while something typed on the page is still on screen, until the app moves on", () => {
    path = "/students/new";
    start();
    newWorker();
    const field = document.createElement("input");
    document.body.append(field);
    type(field);
    goAwayAndBack();
    expect(reload).not.toHaveBeenCalled();

    path = "/students/12"; // saved, or left: the form is gone
    goAwayAndBack();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("counts a choice in a list as typing too", () => {
    start();
    newWorker();
    const list = document.createElement("select");
    document.body.append(list);
    list.dispatchEvent(new Event("change", { bubbles: true }));
    goAwayAndBack();
    expect(reload).not.toHaveBeenCalled();
  });

  it("leaves typing inside a sheet to the sheet's own check", () => {
    start();
    newWorker();
    const sheet = document.createElement("div");
    sheet.setAttribute("role", "dialog");
    const field = document.createElement("textarea");
    sheet.append(field);
    document.body.append(sheet);
    type(field);
    sheet.remove(); // saved or cancelled: what was typed went with it
    goAwayAndBack();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("doesn't reload offline: the stored app would open, but there is no reason to risk it", () => {
    start();
    newWorker();
    online = false;
    goAwayAndBack();
    expect(reload).not.toHaveBeenCalled();
    online = true;
    goAwayAndBack();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("waits while a write is unanswered: an online tick is noted only once its answer is in", () => {
    start();
    newWorker();
    writing = true;
    goAwayAndBack();
    expect(reload).not.toHaveBeenCalled();
    writing = false;
    goAwayAndBack();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads once, however often the app comes back while the page goes", () => {
    start();
    newWorker();
    goAwayAndBack();
    goAwayAndBack();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the app goes to the back", () => {
    start();
    newWorker();
    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(reload).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps going when looking for a new version fails (offline)", async () => {
    update.mockRejectedValue(new Error("offline"));
    start();
    goAwayAndBack();
    await Promise.resolve();
    newWorker();
    goAwayAndBack();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
