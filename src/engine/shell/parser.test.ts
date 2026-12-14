import { describe, expect, it } from "vitest";
import { simpleCommandArgv } from "./parser";

describe("simpleCommandArgv (façade pour l'interface)", () => {
  it("mots d'une commande simple, guillemets retirés", () => {
    expect(simpleCommandArgv("ls -la /etc")).toEqual(["ls", "-la", "/etc"]);
    expect(simpleCommandArgv(`python "mon script.py"`)).toEqual(["python", "mon script.py"]);
    expect(simpleCommandArgv("ls ~/scripts # commentaire")).toEqual(["ls", "~/scripts"]);
  });

  it("null pour tout le reste : liste, tube, redirection, affectation, développement, ligne vide, erreur", () => {
    for (const line of ["", "   ", "# rien", "ls; pwd", "ls && pwd", "ls | cat", "python a.py > out", "A=1 python a.py", "python $F", 'echo "x']) {
      expect(simpleCommandArgv(line)).toBeNull();
    }
  });
});
