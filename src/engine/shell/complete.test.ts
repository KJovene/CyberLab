import { describe, expect, it } from "vitest";
import { makeSession } from "../testing/fixtures";
import { applyCompletion, complete } from "./complete";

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
    expect(r.suggestions).toEqual(["cat", "cd", "chgrp", "chmod", "chown", "clear", "column", "comm", "cp", "crontab", "curl", "cut"]);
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
  it("complète un nom de commande après un pipe", () => {
    expect(complete(session(), "cat mission.txt | gre").replacement).toBe("cat mission.txt | grep ");
    expect(complete(session(), "cat mission.txt |gre").replacement).toBe("cat mission.txt |grep ");
  });
  it("complète un nom de commande après ; && ||, un chemin après une redirection", () => {
    expect(complete(session(), "cd /tmp; nm").replacement).toBe("cd /tmp; nmap ");
    expect(complete(session(), "true &&cur").replacement).toBe("true &&curl ");
    expect(complete(session(), "false || nm").replacement).toBe("false || nmap ");
    expect(complete(session(), "cat <mi").replacement).toBe("cat <mission.txt ");
    expect(complete(session(), "echo a >no").replacement).toBe("echo a >notes/");
  });
  it("ignore les espaces en début de ligne", () => expect(complete(session(), "  nm").replacement).toBe("  nmap "));
  it("variables : $NOM", () => {
    const s = session();
    expect(complete(s, "echo $HO").suggestions).toEqual(["$HOME", "$HOSTNAME"]);
    expect(complete(s, "echo $LOGN").replacement).toBe("echo $LOGNAME ");
    s.execute("MAVAR=1");
    expect(complete(s, "cd ${MAV").replacement).toBe("cd ${MAVAR} ");
  });
  it("aucun résultat", () => expect(complete(session(), "cat zz")).toEqual({ replacement: "cat zz", suggestions: [] }));
});

describe("applyCompletion (puces) = règle de Tab", () => {
  it("pas d'espace après un hôte ou un dossier, espace après commande et fichier", () => {
    const s = session();
    s.events.emit({ type: "host_discovered", host: "10.10.0.10" });
    expect(applyCompletion(s, "curl 10.10.0.", "10.10.0.10")).toBe("curl 10.10.0.10");
    expect(applyCompletion(s, "ls no", "notes/")).toBe("ls notes/");
    expect(applyCompletion(s, "cat mi", "mission.txt")).toBe("cat mission.txt ");
    expect(applyCompletion(s, "nm", "nmap")).toBe("nmap ");
    expect(complete(s, "curl 10.10.0.1").replacement).toBe("curl 10.10.0.10");
  });
});
