// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServiceUnavailableError } from "@/application/errors";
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
  return { router, address: () => router.state.location.pathname + router.state.location.search };
}

describe("adresses", () => {
  it("/ mène à la première mission", async () => {
    const { address } = open("/");
    expect(await screen.findByRole("heading", { level: 1, name: "Premier contact" })).toBeInTheDocument();
    expect(address()).toBe("/missions/initiation");
    await waitFor(() => expect(document.title).toBe("CyberLab"));
  });

  it.each(["/n-importe-quoi", "/missions/inexistante"])("%s : page introuvable", async (path) => {
    open(path);
    expect(await screen.findByRole("heading", { name: "Page introuvable" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Retour aux missions" })).toHaveAttribute("href", "/");
  });

  it("mission sans session : connexion, puis retour à la mission", async () => {
    services.sessions.user = null;
    const { address } = open("/missions/initiation");
    const email = await screen.findByLabelText("E-mail");
    expect(address()).toBe("/connexion?retour=%2Fmissions%2Finitiation");
    await waitFor(() => expect(document.title).toBe("Connexion · CyberLab"));

    services.sessions.loginResult = { kind: "signedIn", user: USER };
    const user = userEvent.setup();
    await user.type(email, USER.email);
    await user.type(screen.getByLabelText("Mot de passe"), "secret{Enter}");
    expect(await screen.findByLabelText("Commande")).toBeInTheDocument();
    expect(address()).toBe("/missions/initiation");
  });

  it("déjà connecté : la page de connexion renvoie au chemin demandé, jamais hors du site", async () => {
    services.sessions.user = USER;
    const { address } = open("/connexion?retour=https%3A%2F%2Fevil.example");
    await waitFor(() => expect(address()).toBe("/missions/initiation"));
  });

  it("le formulaire est là pendant la vérification de la session", () => {
    services.sessions.current = () => new Promise(() => {});
    open("/connexion");
    expect(screen.getByLabelText("E-mail")).toBeInTheDocument();
  });

  it("reconnexion : la mission n'est pas ouverte une seconde fois, le joueur est renvoyé à son onglet", async () => {
    const MESSAGE = "Tu es reconnecté. Reviens à l'onglet de ta mission : elle va se sauvegarder toute seule.";
    services.sessions.user = null;
    const { address } = open("/connexion?reconnexion");
    expect(screen.queryByText(MESSAGE)).toBeNull();
    services.sessions.loginResult = { kind: "signedIn", user: USER };
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("E-mail"), USER.email);
    await user.type(screen.getByLabelText("Mot de passe"), "secret{Enter}");
    expect(await screen.findByRole("status")).toHaveTextContent(MESSAGE);
    expect(screen.queryByLabelText("E-mail")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(address()).toBe("/connexion?reconnexion");
    expect(services.engine.loads).toBe(0);
  });

  it("page de connexion quittée pendant la vérification de la session : aucune redirection ensuite", async () => {
    const { promise, resolve } = Promise.withResolvers<typeof USER>();
    services.sessions.current = () => promise;
    const { router, address } = open("/connexion");
    await act(() => router.navigate("/n-importe-quoi"));
    await act(async () => resolve(USER));
    expect(address()).toBe("/n-importe-quoi");
  });

  it("changement de compte : le formulaire reste, même avec une session, puis ramène à la mission", async () => {
    services.sessions.user = USER;
    const { address } = open("/connexion?retour=%2Fmissions%2Finitiation&autre-compte");
    await act(async () => {});
    services.sessions.loginResult = { kind: "signedIn", user: { ...USER, id: "2" } };
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("E-mail"), USER.email);
    await user.type(screen.getByLabelText("Mot de passe"), "secret{Enter}");
    await screen.findByLabelText("Commande");
    expect(address()).toBe("/missions/initiation");
  });

  it("reconnexion déjà faite ailleurs : le message s'affiche tout de suite", async () => {
    open("/connexion?reconnexion");
    expect(await screen.findByRole("status")).toHaveTextContent("Tu es reconnecté.");
  });

  it("mission quittée pendant une panne puis rouverte : rien n'est perdu", async () => {
    services.runs.answer({ kind: "unavailable", retryAfterMs: 2_000 });
    services.sessions.user = USER;
    const { router } = open("/missions/initiation");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "Terminal" }));
    await user.type(screen.getByLabelText("Commande"), "echo D{Enter}");
    await screen.findByText(/Sauvegarde impossible/);
    await act(() => router.navigate("/n-importe-quoi"));
    await act(() => router.navigate("/missions/initiation"));
    expect(await screen.findByRole("log")).toHaveTextContent("echo D");
    await waitFor(() => expect(screen.getByText("Sauvegardé")).toBeInTheDocument());
    expect(services.runs.saves.map((save) => save.lines)).toEqual([["echo D"], ["echo D"]]);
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
