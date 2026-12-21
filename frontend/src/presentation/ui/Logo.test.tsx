// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Logo, LogoMark } from "./Logo";

describe("Logo", () => {
  it("affiche le nom, le symbole restant décoratif", () => {
    render(<Logo />);
    expect(screen.getByText("CyberLab")).toBeTruthy();
    expect(screen.getByTestId("logo-mark").getAttribute("aria-hidden")).toBe("true");
  });

  it("suit le thème actif (couleurs = variables des jetons, aucune couleur fixe)", () => {
    const { container } = render(<LogoMark />);
    const colors = [...container.querySelectorAll("path, rect")].map((el) => el.getAttribute("stroke") ?? el.getAttribute("fill"));
    expect(colors).toEqual(["var(--color-brume)", "var(--color-papier)", "var(--color-sodium)"]);
  });
});
