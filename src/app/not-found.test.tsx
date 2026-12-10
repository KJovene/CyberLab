import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import NotFound from "./not-found";

afterEach(cleanup);

describe("page introuvable", () => {
  it("titre en français et lien de retour aux missions", () => {
    render(<NotFound />);
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Page introuvable" })).toBeInTheDocument();
    const back = screen.getByRole("link", { name: "Retour aux missions" });
    expect(back.getAttribute("href")).toBe("/");
    expect(back.getAttribute("data-variant")).toBe("primary");
  });
});
