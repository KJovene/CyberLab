import { describe, expect, it } from "vitest";
import { makeSession } from "../testing/fixtures";
import { complete } from "./complete";

function session() {
  const s = makeSession();
  for (const name of ["nmap", "curl"]) {
    s.registry.register({ name, summary: "x", manual: "x", run: () => ({ stdout: "", exitCode: 0 }) });
  }
  return s;
}

describe("complete", () => {
  it("commande unique", () => expect(complete(session(), "nm").replacement).toBe("nmap "));
  it("commandes multiples", () => {
    const r = complete(session(), "c");
    expect(r.suggestions).toEqual(["cat", "cd", "clear", "curl"]);
    expect(r.replacement).toBe("c");
  });
  it("dossier", () => expect(complete(session(), "cat no").replacement).toBe("cat notes/"));
  it("fichier dans un sous-dossier", () => expect(complete(session(), "cat notes/to").replacement).toBe("cat notes/todo.txt "));
  it("liste du home", () => expect(complete(session(), "cat ").suggestions).toEqual(["mission.txt", "notes/"]));
  it("préfixe commun", () => expect(complete(session(), "ls m").replacement).toBe("ls mission.txt "));
  it("hôte découvert", () => {
    const s = session();
    expect(complete(s, "curl 10.").replacement).toBe("curl 10.");
    s.events.emit({ type: "host_discovered", host: "10.10.0.10" });
    expect(complete(s, "curl 10.").replacement).toBe("curl 10.10.0.10");
  });
  it("aucun résultat", () => expect(complete(session(), "cat zz")).toEqual({ replacement: "cat zz", suggestions: [] }));
});
