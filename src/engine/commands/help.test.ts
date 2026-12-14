import { describe, expect, it } from "vitest";
import { expectQuick } from "../testing/timing";
import type { Script } from "../shell/ast";
import { literalText } from "../shell/ast";
import { parseScript } from "../shell/parser";
import { makeSession } from "../testing/fixtures";
import { FAMILIES } from "./families";
import { KEYWORD_TOPICS } from "./help";
import { longOptions, MAN_WIDTH, renderManPage, type ManPage } from "./manpage";
import { MAX_OUTPUT } from "./limits";
import { createDefaultRegistry, NO_HELP_OPTION } from "./registry";

const registry = createDefaultRegistry();
const pages: { name: string; summary: string; manual: ManPage }[] = [
  ...registry.names().map((n) => registry.get(n)!),
  ...KEYWORD_TOPICS,
];
const known = new Set(pages.map((p) => p.name));

/** Noms de commande d'un script analysé : chaque commande simple, les corps de for, les `$(…)`. */
function commandNames(script: Script): string[] {
  const out: string[] = [];
  const substs = (raw: string) => {
    for (const m of raw.matchAll(/\$\(([^()]*)\)/g)) {
      const inner = parseScript(m[1]);
      if (!inner.ok) throw new Error(`$(${m[1]}) : ${inner.error}`);
      out.push(...commandNames(inner.script));
    }
  };
  for (const { pipeline } of script.items) {
    for (const cmd of pipeline.commands) {
      if (cmd.kind === "for") {
        out.push("for");
        for (const w of cmd.items ?? []) substs(w.raw);
        out.push(...commandNames(cmd.body));
        continue;
      }
      for (const w of [...cmd.assignments, ...cmd.words]) substs(w.raw);
      const words = cmd.words.map((w) => literalText(w) ?? w.raw);
      if (words.length === 0) continue;
      out.push(words[0]);
      // `sudo [-u nom] commande` : la commande lancée doit aussi exister.
      if (words[0] === "sudo") {
        let k = 1;
        while (words[k]?.startsWith("-")) k += words[k] === "-u" ? 2 : 1;
        if (words[k] !== undefined) out.push(words[k]);
      }
    }
  }
  return out;
}

describe("pages de manuel : toutes les commandes", () => {
  it("chaque commande du registre et chaque mot-clé simulé a une page complète", () => {
    expect(pages.length).toBeGreaterThan(100);
    for (const { name, summary, manual } of pages) {
      const text = renderManPage(name, summary, manual);
      expect(manual.synopsis.length, name).toBeGreaterThan(0);
      expect(manual.description.length, name).toBeGreaterThan(0);
      expect(manual.examples.length, name).toBeGreaterThan(0);
      for (const s of manual.synopsis) expect(s.split(" "), `${name} : ${s}`).toContain(name);
      for (const header of ["NOM", "SYNOPSIS", "DESCRIPTION", "EXEMPLES"]) expect(text, name).toMatch(new RegExp(`(^|\\n)${header}\\n`));
    }
  });

  it("chaque ligne tient sur un téléphone (70 colonnes)", () => {
    for (const { name, summary, manual } of pages) {
      for (const line of renderManPage(name, summary, manual).split("\n")) {
        expect(line.length, `${name} : ${line}`).toBeLessThanOrEqual(MAN_WIDTH);
      }
    }
  });

  it("chaque exemple s'analyse et n'appelle que des commandes qui existent", () => {
    // Commandes non simulées : leurs exemples montrent les commandes à utiliser à la place.
    const replaced = new Set(["top", "htop", "watch", "whereis", "journalctl", "set", "split"]);
    for (const { name, manual } of pages) {
      const used = new Set<string>();
      for (const [line] of manual.examples) {
        const parsed = parseScript(line);
        expect(parsed.ok, `${name} : ${line} ${parsed.ok ? "" : parsed.error}`).toBe(true);
        if (!parsed.ok) continue;
        for (const n of commandNames(parsed.script)) {
          expect(known.has(n), `${name} : ${line} → ${n}`).toBe(true);
          used.add(n);
        }
      }
      if (!replaced.has(name)) expect([...used], `${name} : aucun exemple ne l'utilise`).toContain(name);
    }
  });

  it("chaque option longue citée (et donc proposée par Tab) est prise en charge par la commande", () => {
    const refused: string[] = [];
    for (const { name, manual } of pages) {
      for (const o of longOptions(manual)) {
        const r = makeSession().execute(`${name} ${o}${o.endsWith("=") ? "1" : ""} mission.txt`);
        // Refus de `--x` comme de `--x=1` (le message peut citer l'option avec ou sans sa valeur).
        const base = o.replace(/=$/, "");
        if (new RegExp(`option '${base}(=[^']*)?' non simulée`).test(r.stderr ?? "")) refused.push(`${name} ${o} : ${r.stderr}`);
      }
    }
    expect(refused).toEqual([]);
    // Le détecteur reconnaît bien un refus (option longue non simulée, avec valeur).
    expect(makeSession().execute("grep --color=always x mission.txt").stderr).toMatch(/option '--color(=[^']*)?' non simulée/);
  });

  it("typographie : aucune ligne repliée ne commence par une ponctuation fermante, pas de point doublé", () => {
    const bad: string[] = [];
    for (const { name, summary, manual } of pages) {
      const text = renderManPage(name, summary, manual);
      const forms = (manual.options ?? []).map(([f]) => f);
      for (const line of text.split("\n")) {
        const t = line.trimStart();
        if (/^[»:;!?.,)\]]/.test(t) && !forms.some((f) => t.startsWith(f)) && !t.startsWith(`${name} `)) bad.push(`${name} : ${line}`);
      }
      if (/\.\s*»\s*\./.test(text)) bad.push(`${name} : point doublé autour d'un guillemet`);
    }
    expect(bad).toEqual([]);
  });

  it("les renvois (VOIR AUSSI) mènent à des pages qui existent", () => {
    for (const { name, manual } of pages) {
      for (const other of manual.seeAlso ?? []) expect(known.has(other), `${name} → ${other}`).toBe(true);
    }
  });

  it("pas de majuscules d'insistance : seuls les titres de section et les sigles", () => {
    const acronyms = new Set([
      "ASCII", "BEGIN", "CPU", "CYBERLAB", "DELETE", "ELF", "END", "FAILED", "FROM", "FTP", "GET", "GNU", "HEAD", "HOME",
      "HTML", "HTTP", "HTTPS", "ICMP", "IPV4", "IPV6", "ISO", "JPEG", "JSON", "KILL", "LISTEN", "MIME", "NOPASSWD",
      "OLDPWD", "PATH", "PDF", "PID", "PNG", "POST", "PPID", "PUT", "ROT13", "SELINUX", "SHA", "SIGKILL", "SIGTERM",
      "SSH", "TCP", "TERM", "UDP", "UID", "USER", "UTC", "UTF", "WHAT", "XML", "ZIP", "CDPATH", "MD5", "SHA1",
      "SHA256", "SETUID", "SETGID", "GIF", "MEM", "LINUX", "OPENSSH",
      // Titres de section de man, cités par la page de man.
      "NOM", "SYNOPSIS", "DESCRIPTION", "OPTIONS", "EXEMPLES",
      // Noms de variables des exemples.
      "CIBLE",
    ]);
    const shouted: string[] = [];
    for (const { name, summary, manual } of pages) {
      const prose = [summary, ...manual.description, ...(manual.options ?? []).map((o) => o[1]), ...manual.examples.map((e) => e[1]), manual.notSimulated ?? ""];
      for (const p of prose) {
        for (const w of p.match(/\b[A-ZÀ-Ý][A-ZÀ-Ý0-9]{3,}\b/g) ?? []) if (!acronyms.has(w)) shouted.push(`${name} : ${w}`);
      }
    }
    expect(shouted).toEqual([]);
  });

  it("man : page mise en forme, plusieurs pages, section ignorée, inconnu", () => {
    const s = makeSession();
    const ls = s.execute("man ls");
    expect(ls.exitCode).toBe(0);
    expect(ls.stdout).toMatch(/^NOM\n {4}ls - Liste le contenu d'un répertoire\.\n\nSYNOPSIS\n {4}ls \[-lahRtSdrA1\] \[chemin\.\.\.\]\n/);
    expect(ls.stdout).toContain("\nOPTIONS\n    -l  format détaillé");
    expect(ls.stdout).toContain("Non simulé dans CyberLab : -i");
    expect(ls.stdout).toContain("\nEXEMPLES\n    ls -la\n        tout le dossier courant");
    expect(s.execute("man 1 ls").stdout).toBe(ls.stdout);
    expect(s.execute("man cd").stdout).toContain("cd - Change de répertoire courant.");
    expect(s.execute("man for").stdout).toContain("for nom in mot...; do commandes; done");
    expect(s.execute("man ls inconnu")).toMatchObject({ stdout: ls.stdout, stderr: "No manual entry for inconnu", exitCode: 16 });
    expect(s.execute("man inconnu")).toMatchObject({ stdout: "", stderr: "No manual entry for inconnu", exitCode: 16 });
    expect(s.execute("man")).toMatchObject({ stderr: "What manual page do you want?\nFor example, try 'man man'.", exitCode: 1 });
    expect(s.execute("man -f ls")).toMatchObject({ exitCode: 2, stderr: expect.stringContaining("man: option '-f' non simulée") });
  });

  it("man -k cherche dans les noms et les résumés (sans tenir compte des accents)", () => {
    const s = makeSession();
    const net = s.execute("man -k reseau");
    expect(net.exitCode).toBe(0);
    expect(net.stdout).toContain("nmap (1)             - Scanne les ports et services d'une machine ou\n");
    expect(net.stdout).toBe(s.execute("man -k RÉSEAU").stdout);
    const hash = s.execute("man -k empreinte").stdout.split("\n").filter((l) => /^\S/.test(l)).map((l) => l.split(" ")[0]);
    expect(hash).toEqual(["md5sum", "sha1sum", "sha256sum"]);
    expect(s.execute("man -k ifconfig").stdout).toMatch(/^ifconfig \(8\) {9}- /);
    expect(s.execute("man -k boucle").stdout).toContain("for (1)");
    expect(s.execute("man -k zzzz")).toMatchObject({ stdout: "", stderr: "zzzz: nothing appropriate.", exitCode: 16 });
    expect(s.execute("man -k")).toMatchObject({ stderr: "apropos what?", exitCode: 1 });
  });
});

describe("cmd --help", () => {
  it("chaque commande affiche son synopsis court, sans s'exécuter", () => {
    const s = makeSession();
    for (const name of registry.names()) {
      if (NO_HELP_OPTION.has(name)) continue;
      const r = s.execute(`${name === "[" ? "'['" : name} --help`);
      expect(r.exitCode, name).toBe(0);
      expect(r.stdout, name).toContain(registry.get(name)!.manual.synopsis[0].split(" ")[0]);
      expect(r.stdout, name).toContain(`man ${name}`);
    }
    expect(s.execute("ls --help").stdout).toBe(
      "Utilisation :\n  ls [-lahRtSdrA1] [chemin...]\nListe le contenu d'un répertoire.\nTape « man ls » pour la page complète (options et exemples).\n",
    );
    // Rien n'a été lancé : rm --help ne supprime rien, submit --help ne soumet rien.
    expect(s.execute("rm --help mission.txt").exitCode).toBe(0);
    expect(s.execute("cat mission.txt").stdout).toBe("Bienvenue");
  });

  it("commande interne : l'aide de help ; arguments de données : pas d'aide", () => {
    const s = makeSession();
    expect(s.execute("cd --help").stdout).toBe(s.execute("help cd").stdout);
    expect(s.execute("echo --help").stdout).toBe("--help\n");
    expect(s.execute("test --help").exitCode).toBe(0);
    expect(s.execute("true --help")).toMatchObject({ stdout: "", exitCode: 0 });
    // Ailleurs qu'en premier argument, --help reste un argument comme un autre.
    expect(s.execute("grep -e --help mission.txt").exitCode).toBe(1);
    // Lancée par sudo (programme), la commande montre aussi son aide.
    expect(s.execute("sudo --help").stdout).toContain("Utilisation :\n  sudo [-u utilisateur]");
  });
});

describe("help", () => {
  it("liste chaque commande une seule fois, rangée par famille", () => {
    const s = makeSession();
    const out = s.execute("help").stdout;
    for (const f of FAMILIES) expect(out).toContain(`\n${f.title} :\n`);
    for (const name of [...registry.names(), "for"]) {
      const lines = out.split("\n").filter((l) => l.startsWith(`  ${name} `));
      expect(lines.length, name).toBe(1);
    }
    expect(out).toContain(`  ${"cat".padEnd("sha256sum".length)}  Affiche le contenu de fichiers.`);
    for (const line of out.split("\n")) expect(line.length, line).toBeLessThanOrEqual(MAN_WIDTH);
  });

  it("chaque commande enregistrée est dans exactement une famille, et rien d'autre", () => {
    const listed = FAMILIES.flatMap((f) => f.names);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual([...registry.names(), ...KEYWORD_TOPICS.map((t) => t.name)].sort());
  });

  it("help commande-interne : l'aide courte, à la manière de bash", () => {
    const s = makeSession();
    const cd = s.execute("help cd");
    expect(cd.exitCode).toBe(0);
    expect(cd.stdout).toMatch(/^cd: cd \[chemin\] \| cd -\n {4}Change de répertoire courant\.\n\n {4}cd change le répertoire courant/);
    expect(cd.stdout).toContain("Tape « man cd » pour la page complète.");
    expect(s.execute("help for").stdout).toMatch(/^for: for nom in mot\.\.\.; do commandes; done\n/);
    expect(s.execute("help export history").stdout).toMatch(/^export: [\s\S]*\nhistory: history \[n\]\n/);
  });

  it("help programme ou inconnu : le message de bash, et le renvoi vers man", () => {
    const s = makeSession();
    expect(s.execute("help ls")).toMatchObject({
      stdout: "",
      stderr: "bash: help: no help topics match `ls'.  Try `help help' or `man -k ls' or `info ls'.\n(CyberLab) ls est un programme, pas une commande interne du shell : tape « man ls ».",
      exitCode: 1,
    });
    expect(s.execute("help zz")).toMatchObject({ stderr: "bash: help: no help topics match `zz'.  Try `help help' or `man -k zz' or `info zz'.", exitCode: 1 });
    expect(s.execute("help -d cd")).toMatchObject({ exitCode: 2, stderr: expect.stringContaining("help: option '-d' non simulée") });
  });
});

describe("man et help : travail borné et compté (DoS)", () => {
  const words = (n: number) => Array.from({ length: n }, (_, k) => `mot${k}`).join(" ");

  it("man -k : chaque mot distinct est compté ; trop de mots arrêtent la ligne vite", () => {
    const s = makeSession();
    const t0 = performance.now();
    // 4 000 mots distincts (le maximum d'une commande) : vite fait, mais compté ; deux fois épuisent la ligne.
    const r = s.execute(`man -k ${words(4000)}; man -k ${words(4000)}`);
    expectQuick(performance.now() - t0, 1000);
    expect(s.work.left).toBeLessThan(0);
    expect(r).toMatchObject({ stdout: "", exitCode: 1, stderr: expect.stringContaining("man: (CyberLab) arrêt") });
    // Les doublons ne coûtent rien de plus : 4 000 fois le même mot passent.
    expect(s.execute(`man -k ${"reseau ".repeat(4000)}`).stdout).toContain("nmap (1)");
  });

  it("une boucle de man -k ne gèle pas la ligne", () => {
    const s = makeSession();
    const t0 = performance.now();
    const r = s.execute(`for i in $(seq 1 100); do man -k ${words(300)}; done`);
    expectQuick(performance.now() - t0, 2000);
    expect(s.work.left).toBeLessThan(0);
    expect(r.stderr).toContain("arrêt");
  });

  it("man avec des milliers de noms : sortie bornée à MAX_OUTPUT, arrêt rapide", () => {
    const s = makeSession();
    const t0 = performance.now();
    const r = s.execute(`man ${"ls ".repeat(4000)}`);
    expectQuick(performance.now() - t0, 1000);
    expect(r.stdout.length).toBeLessThanOrEqual(MAX_OUTPUT + 200);
    const h = s.execute(`help ${"cd ".repeat(20000)}`);
    expect(h.stdout.length).toBeLessThanOrEqual(MAX_OUTPUT + 200);
  });
});

describe("man : analyse des arguments comme man-db", () => {
  it("-k n'importe où, -- termine les options", () => {
    const s = makeSession();
    expect(s.execute("man reseau -k").stdout).toBe(s.execute("man -k reseau").stdout);
    expect(s.execute("man -- ls").stdout).toBe(s.execute("man ls").stdout);
    expect(s.execute("man -- -k")).toMatchObject({ stderr: "No manual entry for -k", exitCode: 16 });
    expect(s.execute("help -- cd").stdout).toBe(s.execute("help cd").stdout);
    // help : options en tête seulement, comme bash ; ensuite ce sont des noms.
    expect(s.execute("help cd -d")).toMatchObject({ stdout: s.execute("help cd").stdout, stderr: expect.stringContaining("no help topics match `-d'"), exitCode: 1 });
  });
});
