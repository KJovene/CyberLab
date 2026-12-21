// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginResult } from "@/application/ports/SessionGateway";
import { TestServices, withServices } from "../testing";
import { SignInForm } from "./SignInForm";

const PASSWORD = "correct-horse-42";
const USER = { id: "1", username: "Neo", email: "neo@example.test" };

let services: TestServices;
const onSignedIn = vi.fn();

beforeEach(() => {
  onSignedIn.mockReset();
  services = new TestServices();
  render(withServices(services, <SignInForm onSignedIn={onSignedIn} />));
});
afterEach(cleanup);

async function submit(email = "neo@example.test", password = PASSWORD) {
  const user = userEvent.setup();
  if (email) await user.type(screen.getByLabelText("E-mail"), email);
  if (password) await user.type(screen.getByLabelText("Mot de passe"), password);
  await user.click(screen.getByRole("button", { name: "Se connecter" }));
}

describe("SignInForm", () => {
  it("expose des champs étiquetés avec autocomplete", () => {
    expect(screen.getByLabelText("E-mail")).toHaveAttribute("autocomplete", "email");
    expect(screen.getByLabelText("Mot de passe")).toHaveAttribute("autocomplete", "current-password");
  });

  it("signale la session ouverte", async () => {
    services.sessions.loginResult = { kind: "signedIn", user: USER };
    await submit();
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(services.sessions.logins).toEqual([{ email: "neo@example.test", password: PASSWORD }]);
  });

  it.each<[LoginResult, string]>([
    [{ kind: "refused" }, "E-mail ou mot de passe incorrect."],
    [{ kind: "throttled" }, "Trop de tentatives. Patiente quelques secondes avant de réessayer."],
    [{ kind: "failed" }, "Une erreur est survenue. Réessaie dans un instant."],
  ])("affiche le refus %j sous le formulaire, qui reste utilisable", async (result, message) => {
    services.sessions.loginResult = result;
    await submit();
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("button", { name: "Se connecter" })).toBeEnabled();
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it.each([
    ["pas-un-email", PASSWORD, "Saisis une adresse e-mail valide."],
    ["neo@example.test", "", "Saisis ton mot de passe."],
  ])("valide avant l'envoi : %j", async (email, password, message) => {
    await submit(email, password);
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(services.sessions.logins).toEqual([]);
  });

  it("désactive le bouton pendant l'envoi", async () => {
    const { promise, resolve } = Promise.withResolvers<LoginResult>();
    services.sessions.loginResult = promise;
    await submit();
    expect(screen.getByRole("button", { name: "Connexion…" })).toBeDisabled();
    resolve({ kind: "signedIn", user: USER });
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
  });
});
