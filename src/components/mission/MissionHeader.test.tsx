import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MissionHeader } from "./MissionHeader";

afterEach(cleanup);

describe("MissionHeader", () => {
  it("affiche le lien de retour, le titre et le périmètre", () => {
    render(<MissionHeader title="Premier contact" scope={["10.10.0.10"]} actions={<span>action</span>} />);
    expect(screen.getByRole("link", { name: "← Missions" }).getAttribute("href")).toBe("/");
    expect(screen.getByRole("heading", { level: 1, name: "Premier contact" })).toBeVisible();
    expect(screen.getByRole("note")).toHaveTextContent("Périmètre autorisé : 10.10.0.10");
    expect(screen.getByText("action")).toBeVisible();
  });
});
