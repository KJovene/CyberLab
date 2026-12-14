import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ signOut: vi.fn(), assign: vi.fn() }));

vi.mock("@/lib/auth-client", () => ({ authClient: { signOut: mocks.signOut } }));

import { THEME_STORAGE_KEY } from "@/lib/themes";
import { SignOutButton } from "./SignOutButton";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("location", { assign: mocks.assign, origin: "http://localhost:3000" });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SignOutButton", () => {
  it("ferme la session puis renvoie vers /connexion (navigation complète)", async () => {
    mocks.signOut.mockResolvedValue({ data: { success: true }, error: null });
    render(<SignOutButton />);
    await userEvent.click(screen.getByRole("button", { name: "Se déconnecter" }));
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith("http://localhost:3000/connexion"));
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
  });

  it("oublie le thème mis en cache : sur un appareil partagé, /connexion revient au thème par défaut", async () => {
    localStorage.setItem(THEME_STORAGE_KEY, "clair");
    mocks.signOut.mockResolvedValue({ data: { success: true }, error: null });
    render(<SignOutButton />);
    await userEvent.click(screen.getByRole("button", { name: "Se déconnecter" }));
    await waitFor(() => expect(mocks.assign).toHaveBeenCalled());
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it("déconnexion échouée : le thème en cache reste", async () => {
    localStorage.setItem(THEME_STORAGE_KEY, "clair");
    mocks.signOut.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<SignOutButton />);
    await userEvent.click(screen.getByRole("button", { name: "Se déconnecter" }));
    await screen.findByRole("alert");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("clair");
    localStorage.clear();
  });

  it("signale un échec et reste sur la page", async () => {
    mocks.signOut.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<SignOutButton />);
    await userEvent.click(screen.getByRole("button", { name: "Se déconnecter" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Déconnexion impossible. Réessaie.");
    expect(mocks.assign).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Se déconnecter" })).toBeEnabled();
  });
});
