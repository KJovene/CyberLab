import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ signOut: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));

vi.mock("@/lib/auth-client", () => ({ authClient: { signOut: mocks.signOut } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace, refresh: mocks.refresh }) }));

import { SignOutButton } from "./SignOutButton";

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("SignOutButton", () => {
  it("ferme la session puis renvoie vers /connexion", async () => {
    mocks.signOut.mockResolvedValue({ data: { success: true }, error: null });
    render(<SignOutButton />);
    await userEvent.click(screen.getByRole("button", { name: "Se déconnecter" }));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/connexion"));
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
  });

  it("signale un échec et reste sur la page", async () => {
    mocks.signOut.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<SignOutButton />);
    await userEvent.click(screen.getByRole("button", { name: "Se déconnecter" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Déconnexion impossible. Réessaie.");
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Se déconnecter" })).toBeEnabled();
  });
});
