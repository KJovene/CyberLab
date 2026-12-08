import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ScopeBand } from "./ScopeBand";

afterEach(cleanup);

describe("ScopeBand", () => {
  it("affiche le périmètre autorisé", () => {
    render(<ScopeBand scope={["10.10.0.10"]} />);
    expect(screen.getByRole("note")).toHaveTextContent("Périmètre autorisé : 10.10.0.10");
  });
  it("sépare plusieurs adresses par des virgules", () => {
    render(<ScopeBand scope={["10.10.0.10", "10.10.0.20"]} />);
    expect(screen.getByRole("note")).toHaveTextContent("10.10.0.10, 10.10.0.20");
  });
});
