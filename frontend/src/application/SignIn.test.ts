import { describe, expect, it, vi } from "vitest";
import type { LoginResult } from "./ports/SessionGateway";
import { SignIn } from "./SignIn";

function setup(result: LoginResult = { kind: "refused" }) {
  const login = vi.fn(async () => result);
  return { login, signIn: new SignIn({ login, current: async () => null, logout: async () => {} }) };
}

describe("SignIn", () => {
  it("retire les blancs autour de l'e-mail, jamais ceux du mot de passe", async () => {
    const user = { id: "1", username: "Alice", email: "alice@example.test" };
    const { login, signIn } = setup({ kind: "signedIn", user });
    expect(await signIn.execute(" alice@example.test ", " secret ")).toBe("signedIn");
    expect(login).toHaveBeenCalledExactlyOnceWith("alice@example.test", " secret ");
  });

  it.each([
    ["pas-un-email", "x", "invalidEmail"],
    ["", "", "invalidEmail"],
    ["alice@example.test", "", "missingPassword"],
  ])("%j / %j : refusé sans appeler le serveur (%s)", async (email, password, outcome) => {
    const { login, signIn } = setup();
    expect(await signIn.execute(email, password)).toBe(outcome);
    expect(login).not.toHaveBeenCalled();
  });

  it.each(["refused", "throttled", "failed"] as const)("rend le refus du serveur : %s", async (kind) => {
    expect(await setup({ kind }).signIn.execute("alice@example.test", "x")).toBe(kind);
  });
});
