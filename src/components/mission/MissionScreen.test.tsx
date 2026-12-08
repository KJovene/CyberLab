import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { MissionScreen } from "./MissionScreen";

afterEach(cleanup);

describe("MissionScreen", () => {
  it("l'indice périmé disparaît quand l'objectif change", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" />);
    const input = screen.getByLabelText("Commande");
    const run = async (cmd: string) => user.type(input, `${cmd}{Enter}`);

    await run("cat mission.txt");
    await user.click(screen.getByRole("button", { name: "Demander un indice" }));
    const hint = screen.getByRole("status", { name: "Dernier indice" });
    expect(hint).toHaveTextContent(/^Indice 1\/3 – /);

    await run("nmap 10.10.0.10");
    expect(screen.queryByRole("status", { name: "Dernier indice" })).not.toBeInTheDocument();
  });

  it("l'indice n'est plus affiché une fois la mission capturée", async () => {
    const user = userEvent.setup();
    render(<MissionScreen missionId="initiation" />);
    const input = screen.getByLabelText("Commande");
    await user.click(screen.getByRole("button", { name: "Demander un indice" }));
    for (const cmd of [
      "cat mission.txt",
      "nmap 10.10.0.10",
      "curl http://10.10.0.10/",
      'curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login',
      "submit CYBERLAB{premier_contact_reussi}",
    ]) {
      await user.type(input, `${cmd}{Enter}`);
    }
    expect(screen.queryByRole("status", { name: "Dernier indice" })).not.toBeInTheDocument();
  });
});
