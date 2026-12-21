// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "./Button";
import { Panel } from "./Panel";

afterEach(cleanup);

const inRouter = (children: ReactNode) => render(<MemoryRouter>{children}</MemoryRouter>);

describe("Button", () => {
  it("rend un lien avec href", () => {
    inRouter(<Button href="/x">Aller</Button>);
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

describe("Panel (API)", () => {
  it("nomme la section par son titre via aria-labelledby et gère headingLevel", () => {
    render(
      <Panel title="Carte" headingLevel={3} id="p" data-x="1" aria-describedby="d">
        x
      </Panel>,
    );
    const region = screen.getByRole("region", { name: "Carte" });
    const h = screen.getByRole("heading", { level: 3, name: "Carte" });
    expect(region.getAttribute("aria-labelledby")).toBe(h.id);
    expect(region.getAttribute("aria-label")).toBeNull();
    expect(region.id).toBe("p");
    expect(region.getAttribute("data-x")).toBe("1");
    expect(region.getAttribute("aria-describedby")).toBe("d");
  });
  it("un div titré devient un groupe nommé", () => {
    render(
      <Panel as="div" title="Mission">
        x
      </Panel>,
    );
    expect(screen.getByRole("group", { name: "Mission" })).toBeTruthy();
  });
});

describe("Button (lien)", () => {
  it("transmet aria-*, id, data-* et onClick au lien", () => {
    let clicked = false;
    inRouter(
      <Button href="/x" aria-label="Retour" id="back" data-x="1" onClick={() => (clicked = true)}>
        Aller
      </Button>,
    );
    const link = screen.getByRole("link", { name: "Retour" });
    expect(link.id).toBe("back");
    expect(link.getAttribute("data-x")).toBe("1");
    link.click();
    expect(clicked).toBe(true);
  });
});
