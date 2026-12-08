import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Button } from "./Button";
import { Panel } from "./Panel";

describe("Button", () => {
  it("rend un lien avec href", () => {
    render(<Button href="/x">Aller</Button>);
    expect(screen.getByRole("link", { name: "Aller" }).getAttribute("href")).toBe("/x");
  });
  it("rend un bouton de type button sans href", () => {
    render(<Button>Valider</Button>);
    expect(screen.getByRole("button", { name: "Valider" }).getAttribute("type")).toBe("button");
  });
  it("la variante primary porte bg-sodium", () => {
    render(<Button variant="primary">Go</Button>);
    expect(screen.getByRole("button", { name: "Go" }).className).toContain("bg-sodium");
  });
});

describe("Panel", () => {
  it("rend une région nommée avec un titre de niveau 2", () => {
    render(<Panel title="Objectifs">contenu</Panel>);
    expect(screen.getByRole("region", { name: "Objectifs" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Objectifs" })).toBeTruthy();
  });
});
