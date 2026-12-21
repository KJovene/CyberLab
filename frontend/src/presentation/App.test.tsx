// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServiceUnavailableError, SignedOutError } from "@/application/errors";
import { App, routes } from "./App";
import { TestServices } from "./testing";

const USER = { id: "1", username: "Neo", email: "neo@example.test" };

let services: TestServices;
beforeEach(() => {
  services = new TestServices();
});
afterEach(cleanup);

function open(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <StrictMode>
      <App services={services} router={router} />
    </StrictMode>,
  );
  return { address: () => router.state.location.pathname + router.state.location.search };
}

describe("adresses", () => {
  it("/ mène à la première mission", async () => {
    const { address } = open("/");
    expect(await screen.findByRole("heading", { level: 1, name: "Premier contact" })).toBeInTheDocument();
    expect(address()).toBe("/missions/initiation");
    expect(document.title).toBe("CyberLab");
  });

  it.each(["/n-importe-quoi", "/missions/inexistante"])("%s : page introuvable", async (path) => {
    open(path);
    expect(await screen.findByRole("heading", { name: "Page introuvable" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Retour aux missions" })).toHaveAttribute("href", "/");
  });

  it("mission sans session : connexion, puis retour à la mission", async () => {
    services.catalogueError = new SignedOutError();
    const { address } = open("/missions/initiation");
    const email = await screen.findByLabelText("E-mail");
    expect(address()).toBe("/connexion?retour=%2Fmissions%2Finitiation");
    expect(document.title).toBe("Connexion · CyberLab");

    services.catalogueError = null;
    services.loginResult = { kind: "signedIn", user: USER };
    const user = userEvent.setup();
    await user.type(email, USER.email);
    await user.type(screen.getByLabelText("Mot de passe"), "secret{Enter}");
    expect(await screen.findByLabelText("Commande")).toBeInTheDocument();
    expect(address()).toBe("/missions/initiation");
  });

  it("déjà connecté : la page de connexion renvoie au chemin demandé, jamais hors du site", async () => {
    services.user = USER;
    const { address } = open("/connexion?retour=https%3A%2F%2Fevil.example");
    await waitFor(() => expect(address()).toBe("/missions/initiation"));
  });

  it("serveur injoignable : « Réessayer » relance la lecture", async () => {
    services.catalogueError = new ServiceUnavailableError();
    open("/missions/initiation");
    expect(await screen.findByRole("heading", { name: "Quelque chose s'est mal passé" })).toBeInTheDocument();
    services.catalogueError = null;
    await userEvent.setup().click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByLabelText("Commande")).toBeInTheDocument();
  });

  it("erreur imprévue : même page d'erreur, sans détail technique", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    services.catalogueError = new TypeError("détail interne");
    open("/missions/initiation");
    expect(await screen.findByRole("heading", { name: "Quelque chose s'est mal passé" })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("détail interne");
    logged.mockRestore();
  });
});
