import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/session", () => ({ requireUser: async () => ({}) }));
vi.mock("./RuntimeHarness", () => ({ RuntimeHarness: () => null }));

import DevRuntimePage from "./page";

afterEach(() => vi.unstubAllEnvs());

describe("/dev/runtime", () => {
  it("renvoie 404 dans un build de production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => DevRuntimePage()).toThrow(expect.objectContaining({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" }));
  });

  it("s'affiche en développement", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(DevRuntimePage()).toBeTruthy();
  });
});
