// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ScopeBand } from "./ScopeBand";

afterEach(cleanup);

describe("ScopeBand", () => {
  it("affiche le périmètre autorisé", () => {
    render(<ScopeBand scope={["10.10.0.10"]} />);
    expect(screen.getByRole("note")).toHaveTextContent("Périmètre autorisé : 10.10.0.10");
  });
  it("utilise une espace insécable avant les deux-points et permet le retour à la ligne", () => {
    const host = "a".repeat(80) + ".exemple.test";
    render(<ScopeBand scope={[host]} />);
    const text = screen.getByText(/Périmètre autorisé/);
    expect(text.textContent).toContain("autorisé\u00A0:");
    expect(text).toHaveClass("min-w-0", "break-words");
  });
  it("sépare plusieurs adresses par des virgules", () => {
    render(<ScopeBand scope={["10.10.0.10", "10.10.0.20"]} />);
    expect(screen.getByRole("note")).toHaveTextContent("10.10.0.10, 10.10.0.20");
  });
});
