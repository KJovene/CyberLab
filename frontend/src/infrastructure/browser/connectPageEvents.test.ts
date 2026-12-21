// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { connectPageEvents } from "./connectPageEvents";

const saves = { retry: vi.fn(), flush: vi.fn() };
const disconnect = connectPageEvents(saves);
afterEach(() => {
  vi.restoreAllMocks();
  saves.retry.mockClear();
  saves.flush.mockClear();
});

const visibility = (state: DocumentVisibilityState) => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange"));
};

it.each(["online", "focus"])("%s : nouvel essai", (event) => {
  window.dispatchEvent(new Event(event));
  expect(saves.retry).toHaveBeenCalledTimes(1);
  expect(saves.flush).not.toHaveBeenCalled();
});

it("page fermée ou masquée : dernier envoi ; affichée de nouveau : nouvel essai", () => {
  window.dispatchEvent(new Event("pagehide"));
  visibility("hidden");
  expect(saves.flush).toHaveBeenCalledTimes(2);
  expect(saves.retry).not.toHaveBeenCalled();
  visibility("visible");
  expect(saves.retry).toHaveBeenCalledTimes(1);
});

it("déconnecté : ne réagit plus", () => {
  disconnect();
  window.dispatchEvent(new Event("online"));
  expect(saves.retry).not.toHaveBeenCalled();
});
