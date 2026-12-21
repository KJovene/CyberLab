import { expect, it } from "vitest";
import { commandHistory } from "./run";

it("l'historique ne garde que les lignes tapées, sans les indices ni les actions inconnues", () => {
  expect(
    commandHistory([
      { type: "cmd", line: "cat mission.txt" },
      { type: "hint" },
      { type: "note-future", line: "à relire" },
      { type: "cmd", ligne: "mal formée" },
      { type: "cmd", line: "nmap 10.10.0.10" },
    ]),
  ).toEqual(["cat mission.txt", "nmap 10.10.0.10"]);
});
