import { describe, expect, it } from "vitest";
import { makeSession } from "../testing/fixtures";
import { applyCompletion, complete } from "./complete";

function session() {
  const s = makeSession();
  for (const name of ["nmap", "curl"]) {
    s.registry.register({ name, summary: "x", manual: { synopsis: [], description: [], examples: [] }, run: () => ({ stdout: "", exitCode: 0 }) });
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

describe("complétion étendue (Task 9)", () => {
  it("commandes du registre et mot-clé for", () => {
    const s = makeSession();
    expect(complete(s, "syst").replacement).toBe("systemctl ");
    expect(complete(s, "sha").suggestions).toEqual(["sha1sum", "sha256sum"]);
    expect(complete(s, "fo").replacement).toBe("for ");
  });

  it("variables : $HO propose $HOME, $HOM le complète", () => {
    const s = makeSession();
    expect(complete(s, "echo $HO").suggestions).toContain("$HOME");
    expect(complete(s, "echo $HOM").replacement).toBe("echo $HOME ");
    expect(complete(s, "cd $HOM").replacement).toBe("cd $HOME ");
  });

  it("nom de commande après sudo, man, help, which, type, xargs", () => {
    const s = makeSession();
    expect(complete(s, "sudo syst").replacement).toBe("sudo systemctl ");
    expect(complete(s, "man nma").replacement).toBe("man nmap ");
    expect(complete(s, "help hist").replacement).toBe("help history ");
    expect(complete(s, "which ifc").replacement).toBe("which ifconfig ");
    expect(complete(s, "find . | xargs gre").replacement).toBe("find . | xargs grep ");
    // Un chemin reste un chemin, un deuxième argument aussi.
    expect(complete(s, "sudo ./mi").replacement).toBe("sudo ./mission.txt ");
    expect(complete(s, "sudo cat mi").replacement).toBe("sudo cat mission.txt ");
  });

  it("options longues prises en charge, d'après la page de manuel ; pas celles qui ne sont pas simulées", () => {
    const s = makeSession();
    expect(complete(s, "grep -r --inc").replacement).toBe("grep -r --include=");
    expect(complete(s, "grep --ex").suggestions).toEqual(["--exclude-dir=", "--exclude="]);
    expect(complete(s, "grep --col")).toEqual({ replacement: "grep --col", suggestions: [] });
    expect(complete(s, "du --max").replacement).toBe("du --max-depth=");
    expect(complete(s, "cut -d: --comp").replacement).toBe("cut -d: --complement ");
    expect(complete(s, "ls --").replacement).toBe("ls --help ");
    expect(complete(s, "sudo -u admin grep --inc").replacement).toBe("sudo -u admin grep --include=");
    expect(complete(s, "cat f | sort --nu").replacement).toBe("cat f | sort --numeric-sort ");
    // echo n'a pas d'options longues : --help y est un texte comme un autre.
    expect(complete(s, "echo --h").suggestions).toEqual([]);
    expect(complete(s, "inconnu --h").suggestions).toEqual([]);
  });

  it("lanceurs : sudo -u nom, xargs -n 1, find -exec ; help ne propose que les commandes internes", () => {
    const s = makeSession();
    expect(complete(s, "sudo -u admin syst").replacement).toBe("sudo -u admin systemctl ");
    expect(complete(s, "cat ips.txt | xargs -n 1 pin").replacement).toBe("cat ips.txt | xargs -n 1 ping ");
    expect(complete(s, "find . -name '*.log' -exec gre").replacement).toBe("find . -name '*.log' -exec grep ");
    expect(complete(s, "find . | xargs grep --inc").replacement).toBe("find . | xargs grep --include=");
    expect(complete(s, "find /etc -exec grep -l --inc").replacement).toBe("find /etc -exec grep -l --include=");
    expect(complete(s, "help h").suggestions).toEqual(["help", "history"]);
    expect(complete(s, "help ex").suggestions).toEqual(["exit", "export"]);
    expect(complete(s, "help l")).toEqual({ replacement: "help l", suggestions: [] });
  });

  it("--help proposé seulement en premier argument (là où il est honoré)", () => {
    const s = makeSession();
    expect(complete(s, "ls --he").replacement).toBe("ls --help ");
    expect(complete(s, "ls -l --he")).toEqual({ replacement: "ls -l --he", suggestions: [] });
    expect(complete(s, "sudo grep --he").replacement).toBe("sudo grep --help ");
    expect(s.execute("ls -l --help").stderr).toContain("non simulée");
  });

  it("chemins : rien d'un dossier illisible, même pour son propriétaire", () => {
    const s = makeSession();
    s.execute("mkdir prive; touch prive/secret; chmod 311 prive");
    expect(complete(s, "cat prive/se")).toEqual({ replacement: "cat prive/se", suggestions: [] });
    expect(complete(s, "ls prive/").suggestions).toEqual([]);
    s.execute("chmod 700 prive");
    expect(complete(s, "cat prive/se").replacement).toBe("cat prive/secret ");
  });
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
