import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ShellContext } from "@/components/shell/shellContext";
import { MissionHeader } from "./MissionHeader";

afterEach(cleanup);

describe("MissionHeader", () => {
  it("affiche le titre, le périmètre et les actions (navigation : barre latérale ou menu)", () => {
    render(<MissionHeader title="Premier contact" scope={["10.10.0.10"]} actions={<span>action</span>} />);
    expect(screen.getByRole("heading", { level: 1, name: "Premier contact" })).toBeVisible();
    expect(screen.getByRole("note")).toHaveTextContent("Périmètre autorisé : 10.10.0.10");
    expect(screen.getByText("action")).toBeVisible();
  });

  it("dans l'application, porte le bouton menu du téléphone (tiroir de navigation)", () => {
    let opened = 0;
    render(
      <ShellContext value={{ menuOpen: false, openMenu: () => opened++ }}>
        <MissionHeader title="Premier contact" scope={["10.10.0.10"]} />
      </ShellContext>,
    );
    screen.getByRole("button", { name: "Menu" }).click();
    expect(opened).toBe(1);
  });
});
