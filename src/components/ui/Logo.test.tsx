import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { iconSvg, icoFromPngs, PATHS } from "../../../scripts/generate-icons.mjs";
import { Logo, LOGO_PATHS, LogoMark } from "./Logo";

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

describe("icônes générées", () => {
  it("reprennent exactement les tracés du logo", () => {
    expect(PATHS).toEqual(LOGO_PATHS);
  });

  it("src/app/icon.svg est à jour (relancer `node scripts/generate-icons.mjs` sinon)", () => {
    expect(readFileSync(join(process.cwd(), "src/app/icon.svg"), "utf8")).toBe(iconSvg());
  });

  it("assemble un ICO valide", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const ico = icoFromPngs([{ size: 16, data: png }]);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(1);
    expect(ico.readUInt32LE(6 + 8)).toBe(png.length);
    expect(ico.subarray(22)).toEqual(png);
  });
});
