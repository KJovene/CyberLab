import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  signInEmail: vi.fn(),
  signUpEmail: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    signIn: { email: mocks.signInEmail },
    signUp: { email: mocks.signUpEmail },
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace, refresh: mocks.refresh, push: vi.fn() }),
}));

import { AuthForm } from "./AuthForm";

const PASSWORD = "correct-horse-42";

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

async function fillSignIn(email = "neo@example.com", password = PASSWORD) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("E-mail"), email);
  await user.type(screen.getByLabelText("Mot de passe"), password);
  return user;
}

async function fillSignUp(fields: Partial<Record<"username" | "email" | "password" | "confirm", string>> = {}) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Pseudo"), fields.username ?? "Neo_42");
  await user.type(screen.getByLabelText("E-mail"), fields.email ?? "neo@example.com");
  await user.type(screen.getByLabelText("Mot de passe"), fields.password ?? PASSWORD);
  await user.type(screen.getByLabelText("Confirmation du mot de passe"), fields.confirm ?? PASSWORD);
  return user;
}

describe("AuthForm — connexion", () => {
  it("expose des champs étiquetés avec autocomplete", () => {
    render(<AuthForm mode="connexion" />);
    expect(screen.getByLabelText("E-mail")).toHaveAttribute("autocomplete", "email");
    expect(screen.getByLabelText("Mot de passe")).toHaveAttribute("autocomplete", "current-password");
    expect(screen.getByRole("link", { name: /Crée un compte/ })).toHaveAttribute("href", "/inscription");
  });

  it("affiche l'erreur en français sous le formulaire", async () => {
    mocks.signInEmail.mockResolvedValue({
      data: null,
      error: { status: 401, code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" },
    });
    render(<AuthForm mode="connexion" />);
    const user = await fillSignIn();
    await user.click(screen.getByRole("button", { name: "Se connecter" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("E-mail ou mot de passe incorrect.");
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("signale la limitation des tentatives", async () => {
    mocks.signInEmail.mockResolvedValue({ data: null, error: { status: 429, message: "Too many requests" } });
    render(<AuthForm mode="connexion" />);
    const user = await fillSignIn();
    await user.click(screen.getByRole("button", { name: "Se connecter" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Trop de tentatives/);
  });

  it("désactive le bouton pendant l'envoi", async () => {
    let resolve!: (v: unknown) => void;
    mocks.signInEmail.mockReturnValue(new Promise((r) => (resolve = r)));
    render(<AuthForm mode="connexion" />);
    const user = await fillSignIn();
    await user.click(screen.getByRole("button", { name: "Se connecter" }));
    const button = screen.getByRole("button", { name: /Connexion…/ });
    expect(button).toBeDisabled();
    expect(mocks.signInEmail).toHaveBeenCalledTimes(1);
    resolve({ data: { user: {} }, error: null });
    await waitFor(() => expect(mocks.replace).toHaveBeenCalled());
  });

  it("redirige vers le chemin de retour interne après succès", async () => {
    mocks.signInEmail.mockResolvedValue({ data: { user: {} }, error: null });
    render(<AuthForm mode="connexion" retour="/missions/initiation" />);
    const user = await fillSignIn();
    await user.click(screen.getByRole("button", { name: "Se connecter" }));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/missions/initiation"));
    expect(mocks.signInEmail).toHaveBeenCalledWith({ email: "neo@example.com", password: PASSWORD });
  });

  it("remplace un retour externe par /", async () => {
    mocks.signInEmail.mockResolvedValue({ data: { user: {} }, error: null });
    render(<AuthForm mode="connexion" retour="https://evil.example" />);
    const user = await fillSignIn();
    await user.click(screen.getByRole("button", { name: "Se connecter" }));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/"));
    expect(screen.getByRole("link", { name: /Crée un compte/ })).toHaveAttribute("href", "/inscription");
  });

  it("conserve le retour dans le lien vers l'inscription", () => {
    render(<AuthForm mode="connexion" retour="/missions/initiation" />);
    expect(screen.getByRole("link", { name: /Crée un compte/ })).toHaveAttribute(
      "href",
      "/inscription?retour=%2Fmissions%2Finitiation",
    );
  });
});

describe("AuthForm — inscription", () => {
  it("expose les champs pseudo, e-mail, mot de passe et confirmation", () => {
    render(<AuthForm mode="inscription" />);
    expect(screen.getByLabelText("Pseudo")).toHaveAttribute("autocomplete", "username");
    expect(screen.getByLabelText("E-mail")).toHaveAttribute("autocomplete", "email");
    expect(screen.getByLabelText("Mot de passe")).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByLabelText("Confirmation du mot de passe")).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByRole("link", { name: /Connecte-toi/ })).toHaveAttribute("href", "/connexion");
  });

  it("envoie pseudo, e-mail et mot de passe puis redirige", async () => {
    mocks.signUpEmail.mockResolvedValue({ data: { user: {} }, error: null });
    render(<AuthForm mode="inscription" retour="/missions/initiation" />);
    const user = await fillSignUp();
    await user.click(screen.getByRole("button", { name: "Créer mon compte" }));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/missions/initiation"));
    expect(mocks.signUpEmail).toHaveBeenCalledWith({
      name: "Neo_42",
      username: "Neo_42",
      email: "neo@example.com",
      password: PASSWORD,
    });
  });

  it.each([
    [{ confirm: "autre-mot-de-passe" }, "Les deux mots de passe ne correspondent pas."],
    [{ password: "123456789", confirm: "123456789" }, "Le mot de passe doit contenir au moins 10 caractères."],
    [{ username: "nom avec espace" }, "Le pseudo doit contenir 3 à 24 caractères : lettres, chiffres, _ ou -."],
    [{ email: "pas-un-email" }, "Saisis une adresse e-mail valide."],
  ])("valide localement %j", async (fields, message) => {
    render(<AuthForm mode="inscription" />);
    const user = await fillSignUp(fields);
    await user.click(screen.getByRole("button", { name: "Créer mon compte" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(mocks.signUpEmail).not.toHaveBeenCalled();
  });

  it.each([
    ["USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL", 422, "Impossible de créer le compte avec ces informations."],
    ["USERNAME_IS_ALREADY_TAKEN", 400, "Ce pseudo est déjà pris. Choisis-en un autre."],
    ["PASSWORD_TOO_SHORT", 400, "Le mot de passe doit contenir au moins 10 caractères."],
    ["QUELQUE_CHOSE", 500, "Une erreur est survenue. Réessaie dans un instant."],
  ])("traduit l'erreur serveur %s", async (code, status, message) => {
    mocks.signUpEmail.mockResolvedValue({ data: null, error: { status, code, message: "english" } });
    render(<AuthForm mode="inscription" />);
    const user = await fillSignUp();
    await user.click(screen.getByRole("button", { name: "Créer mon compte" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("affiche une erreur si le réseau échoue", async () => {
    mocks.signUpEmail.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<AuthForm mode="inscription" />);
    const user = await fillSignUp();
    await user.click(screen.getByRole("button", { name: "Créer mon compte" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Une erreur est survenue. Réessaie dans un instant.");
    expect(screen.getByRole("button", { name: "Créer mon compte" })).toBeEnabled();
  });
});
