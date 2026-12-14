import { describe, expect, it } from "vitest";
import { expectQuick } from "../testing/timing";
import { ReplayBudgetError } from "../shell/budget";
import type { ShellSession } from "../shell/session";
import { makeAccountsSession, makeSession } from "../testing/fixtures";

const H = "/home/recrue";

function put(s: ShellSession, path: string, content: string) {
  const abs = path.startsWith("/") ? path : `${H}/${path}`;
  s.world.attacker.vfs.mkdirp(abs.slice(0, abs.lastIndexOf("/")) || "/");
  s.world.attacker.vfs.write(abs, content);
}

const out = (s: ShellSession, line: string) => s.execute(line).stdout;

/** Exécute une ligne ; sa durée n'est bornée que dans le projet perf (`expectQuick`) : ici, ses bornes et sa sortie. */
function fast(s: ShellSession, line: string, ms = 1000) {
  const t = performance.now();
  const r = s.execute(line);
  expectQuick(performance.now() - t, ms, line.slice(0, 80));
  return r;
}

describe("sed : exemples du brief", () => {
  const s = makeSession();
  put(s, "app.log", "INFO start\nERROR disk full\nINFO ok\nERROR again\n");
  put(s, "conf", "user=bob\nmode=x\n");

  it("sed -n '/ERROR/p'", () => {
    expect(s.execute("sed -n '/ERROR/p' app.log")).toMatchObject({ stdout: "ERROR disk full\nERROR again\n", stderr: "", exitCode: 0 });
    expect(out(s, "cat app.log | sed -n '/ERROR/p'")).toBe("ERROR disk full\nERROR again\n");
  });

  it("groupes \\( \\) et \\1 \\2 dans le remplacement", () => {
    expect(out(s, "sed 's/\\(user\\)=\\(.*\\)/\\2@\\1/' conf")).toBe("bob@user\nmode=x\n");
    expect(out(s, "sed -E 's/(user)=(.*)/\\2@\\1/' conf")).toBe("bob@user\nmode=x\n");
    expect(s.execute("sed 's/(user)/\\1/' conf")).toMatchObject({ stderr: "sed: -e expression #1, char 12: invalid reference \\1 on `s' command's RHS", exitCode: 1 });
  });

  it("sed -i : il faut le droit d'écrire dans le dossier ; avec sudo, le fichier est remplacé (file_modified)", () => {
    const a = makeAccountsSession();
    const vfs = a.world.attacker.vfs;
    vfs.mkdirp("/etc/ssh");
    vfs.write("/etc/ssh/sshd_config", "Port 22\nPermitRootLogin yes\n");
    a.execute("cd /etc/ssh");
    const before = a.events.all().length;
    const r = a.execute("sed -i 's/PermitRootLogin yes/PermitRootLogin no/' sshd_config");
    expect(r.exitCode).toBe(4);
    expect(r.stderr).toMatch(/^sed: couldn't open temporary file \.\/sed[A-Za-z0-9]{6}: Permission denied$/);
    expect(vfs.read("/etc/ssh/sshd_config")).toBe("Port 22\nPermitRootLogin yes\n");
    expect(a.events.all().slice(before).filter((e) => e.type === "file_modified")).toEqual([]);
    a.execute("sudo sed -i 's/PermitRootLogin yes/PermitRootLogin no/' sshd_config");
    expect(a.execute("recrue")).toMatchObject({ stdout: "", stderr: "", exitCode: 0 });
    expect(vfs.read("/etc/ssh/sshd_config")).toBe("Port 22\nPermitRootLogin no\n");
    expect(out(a, "ls -l sshd_config; ls")).toMatch(/^-rw-r--r-- 1 root root 27 .* sshd_config\nsshd_config\n$/);
    expect(a.events.all()).toContainEqual({ type: "file_read", host: "10.10.0.2", path: "/etc/ssh/sshd_config" });
    expect(a.events.all()).toContainEqual({ type: "file_modified", host: "10.10.0.2", path: "/etc/ssh/sshd_config" });
  });
});

describe("sed : adresses et commandes", () => {
  const s = makeSession();
  it("n, $, n,m, n,/re/, /a/,/b/, !", () => {
    expect(out(s, "seq 10 | sed -n '3,5p;7q'")).toBe("3\n4\n5\n");
    expect(out(s, "seq 3 | sed '$!d'")).toBe("3\n");
    expect(out(s, "seq 5 | sed '2,/4/d'")).toBe("1\n5\n");
    expect(out(s, "seq 8 | sed -n '/2/,/4/p'")).toBe("2\n3\n4\n");
    expect(out(s, "seq 5 | sed -n '4,2p'")).toBe("4\n");
    expect(out(s, "seq 5 | sed '2!d'")).toBe("2\n");
    expect(out(s, "printf '#a\\nb\\n' | sed -n '/^#/!p'")).toBe("b\n");
  });

  it("s : drapeaux g, N, Ng, i, p ; & et \\& ; délimiteur ; correspondances vides comme GNU", () => {
    expect(out(s, "echo aaa | sed 's/a/b/'")).toBe("baa\n");
    expect(out(s, "echo aaa | sed 's/a/b/g'")).toBe("bbb\n");
    expect(out(s, "echo aaa | sed 's/a/b/2'")).toBe("aba\n");
    expect(out(s, "echo aaa | sed 's/a/b/2g'")).toBe("abb\n");
    expect(out(s, "echo abc | sed 's/B/x/I'")).toBe("axc\n");
    expect(out(s, "printf 'a\\nb\\n' | sed -n 's/a/X/p'")).toBe("X\n");
    expect(out(s, "echo x | sed 's/x/[&&]/'")).toBe("[xx]\n");
    expect(out(s, "echo abc | sed 's/b/\\&/'")).toBe("a&c\n");
    expect(out(s, "echo /usr/bin | sed 's|/|:|g'")).toBe(":usr:bin\n");
    expect(out(s, "echo 'a/b' | sed 's/\\//_/g'")).toBe("a_b\n");
    expect(out(s, "echo baaac | sed 's/a*/x/g'")).toBe("xbxcx\n");
    expect(out(s, "echo abc | sed 's/b*/x/g'")).toBe("xaxcx\n");
    expect(out(s, "echo hello | sed 's/l/\\n/'")).toBe("he\nlo\n");
    expect(out(s, "echo 'a b' | sed 's/ /\\t/'")).toBe("a\tb\n");
    expect(out(s, "printf 'x\\ny\\n' | sed -n '/x/s//z/p'")).toBe("z\n");
  });

  it("p, d, q [code], y, a, i, c, -e multiples, #n, commentaires", () => {
    expect(s.execute("seq 3 | sed 2q5")).toMatchObject({ stdout: "1\n2\n", exitCode: 5 });
    expect(out(s, "echo hello | sed 'y/abcdefghij/ABCDEFGHIJ/'")).toBe("HEllo\n");
    expect(out(s, "seq 2 | sed '1a après'")).toBe("1\naprès\n2\n");
    expect(out(s, "seq 3 | sed '2i hello; 2d'")).toBe("1\nhello; 2d\n2\n3\n");
    expect(out(s, "seq 6 | sed -e '2,4c\\' -e X")).toBe("1\nX\n5\n6\n");
    expect(out(s, "seq 3 | sed '2c\\nouveau'")).toBe("1\nnouveau\n3\n");
    expect(out(s, "echo hi | sed -e p -e p")).toBe("hi\nhi\nhi\n");
    expect(out(s, "seq 3 | sed '#n\n2p'")).toBe("2\n");
    expect(out(s, "seq 3 | sed -n '# commentaire\n3p'")).toBe("3\n");
    expect(s.execute("echo a | sed 'y/ab/x/'")).toMatchObject({ stderr: "sed: -e expression #1, char 7: strings for `y' command are different lengths", exitCode: 1 });
  });

  it("fin de ligne manquante gardée (comme GNU)", () => {
    expect(out(s, "printf a | sed p")).toBe("a\na");
    expect(out(s, "printf 'a\\nb' | sed 's/b/c/'")).toBe("a\nc");
  });

  it("commandes non simulées : message, jamais un no-op silencieux (w compris)", () => {
    for (const [script, what] of [
      ["s/l/L/w out", "s///w"],
      ["w out", "w"],
      ["{p}", "{"],
      ["N", "N"],
      ["1!G", "G"],
      ["h", "h"],
      ["=", "="],
      ["s/a/\\U&/", "s///\\U"],
      ["0,/a/d", "0,/re/"],
      ["1~2d", "first~step"],
    ]) {
      const r = s.execute(`echo hello | sed '${script}'`);
      expect(r.stderr, script).toContain(`(CyberLab) commande sed « ${what} » non simulée`);
      expect(r.exitCode, script).toBe(1);
      expect(r.stdout).toBe("");
    }
    expect(s.execute("ls out").exitCode).toBe(2);
    expect(s.execute("echo hello | sed k")).toMatchObject({ stderr: "sed: -e expression #1, char 1: unknown command: `k'", exitCode: 1 });
    expect(s.execute("echo hello | sed -i.bak s/a/b/ x").stderr).toContain("-i.bak");
    expect(s.execute("sed -s p x").stderr).toBe("sed: option '-s' non simulée dans CyberLab. Tape « man sed » pour les options disponibles.");
    expect(s.execute("sed").stderr).toBe("Usage: sed [OPTION]... {script-only-if-no-other-script} [input-file]...");
  });

  it("fichiers : absents, dossiers, illisibles (code 2), et la suite est traitée", () => {
    const a = makeAccountsSession();
    expect(a.execute("sed p absent")).toMatchObject({ stderr: "sed: can't read absent: No such file or directory", exitCode: 2 });
    expect(a.execute("sed -n p /etc")).toMatchObject({ stderr: "sed: read error on /etc: Is a directory", exitCode: 2 });
    expect(a.execute("sed -n p /srv/partage/secret.txt /srv/partage/public.txt")).toMatchObject({
      stdout: "motif public\n",
      stderr: "sed: can't read /srv/partage/secret.txt: Permission denied",
      exitCode: 2,
    });
    expect(a.execute("sed -n p mission.txt/")).toMatchObject({ stderr: "sed: can't read mission.txt/: Not a directory", exitCode: 2 });
  });
});

describe("sed -i", () => {
  it("dans un dossier à soi : remplace, garde les droits ; plusieurs fichiers, numéros par fichier", () => {
    const s = makeSession();
    s.execute("printf 'a\\nb\\n' > f1; printf 'c\\nd\\n' > f2; chmod 640 f1");
    expect(s.execute("sed -i '1s/^/>/' f1 f2")).toMatchObject({ stdout: "", stderr: "", exitCode: 0 });
    expect(out(s, "cat f1 f2")).toBe(">a\nb\n>c\nd\n");
    expect(out(s, "stat -c '%a %U' f1")).toBe("640 recrue\n");
    // q : le fichier ne garde que ce qui a été écrit (comme GNU).
    s.execute("sed -i 1q f1");
    expect(out(s, "cat f1")).toBe(">a\n");
    // Sans changement de contenu, GNU réécrit quand même le fichier : file_modified (Ruling P7-R7).
    const before = s.events.all().length;
    s.execute("sed -i 's/zzz/y/' f2");
    expect(s.events.all().slice(before)).toContainEqual({ type: "file_modified", host: "10.10.0.2", path: `${H}/f2` });
    expect(s.execute("ls").stdout).toBe("f1\nf2\nmission.txt\nnotes\n");
  });

  it("fichier en lecture seule dans un dossier à soi : remplacé (comme GNU) ; propriétaire = celui qui édite", () => {
    const a = makeAccountsSession();
    const vfs = a.world.attacker.vfs;
    // Fichier d'admin lisible par tous, dans un dossier où recrue peut écrire.
    vfs.write(`${H}/admin.txt`, "x\n");
    vfs.setAttrs(`${H}/admin.txt`, { owner: 1001, group: 1001, mode: 0o644 });
    expect(a.execute("sed -i s/x/y/ admin.txt")).toMatchObject({ stderr: "", exitCode: 0 });
    expect(out(a, "cat admin.txt; stat -c '%a %U' admin.txt")).toBe("y\n644 recrue\n");
  });

  it("dossier sticky : un fichier d'un autre ne peut pas être remplacé (temporaire retiré)", () => {
    const a = makeAccountsSession();
    const vfs = a.world.attacker.vfs;
    vfs.write("/tmp/autre", "x\n");
    vfs.setAttrs("/tmp/autre", { owner: 1001, group: 1001, mode: 0o666 });
    const r = a.execute("sed -i s/x/y/ /tmp/autre");
    expect(r.exitCode).toBe(4);
    expect(r.stderr).toMatch(/^sed: cannot rename \/tmp\/sed[A-Za-z0-9]{6}: Operation not permitted$/);
    expect(out(a, "ls /tmp")).toBe("autre\n");
    expect(vfs.read("/tmp/autre")).toBe("x\n");
  });

  it("opérandes : dossier, / final, absent, illisible, sans fichier", () => {
    const a = makeAccountsSession();
    expect(a.execute("sed -i p /srv")).toMatchObject({ stderr: "sed: couldn't edit /srv: not a regular file", exitCode: 4 });
    expect(a.execute("sed -i p mission.txt/")).toMatchObject({ stderr: "sed: can't read mission.txt/: Not a directory", exitCode: 2 });
    expect(a.execute("sed -i p absent")).toMatchObject({ stderr: "sed: can't read absent: No such file or directory", exitCode: 2 });
    expect(a.execute("sed -i p /srv/partage/secret.txt")).toMatchObject({ stderr: "sed: can't read /srv/partage/secret.txt: Permission denied", exitCode: 2 });
    expect(a.execute("sed -i p /dev/null").stderr).toBe("sed: couldn't edit /dev/null: not a regular file");
    expect(a.execute("echo x | sed -i p")).toMatchObject({ stderr: "sed: no input files", exitCode: 1 });
    expect(out(a, "cat mission.txt")).toBe("Bienvenue");
  });

  it("fichier produit trop gros : ENOSPC, l'original reste intact", () => {
    const s = makeSession();
    s.execute("printf '%0200000d\\n' 0 > big");
    const r = s.execute("sed -i p big");
    expect(r.exitCode).toBe(4);
    expect(r.stderr).toMatch(/^sed: couldn't write 400002 items to \.\/sed[A-Za-z0-9]{6}: No space left on device$/);
    expect(out(s, "wc -c big; ls")).toBe("200001 big\nbig\nmission.txt\nnotes\n");
  });
});

describe("sed : coûts bornés (arguments, sortie, budget)", () => {
  it("s///g sur une longue ligne pleine de correspondances, remplacements qui grossissent", () => {
    const s = makeSession();
    s.execute("printf '%0250000d\\n' 0 > z");
    const g = fast(s, "sed 's/0/ab/g' z | wc -c");
    expect(g.stdout).toBe("500001\n");
    const big = fast(s, "sed 's/0/abcdefgh/g' z");
    expect(big.stderr).toBe("sed: (CyberLab) espace de travail limité à 1 Mio");
    const empty = fast(s, "sed 's/x*/-/g' z | wc -c");
    expect(empty.stdout).toBe("500002\n");
    const costly = fast(s, "sed 's/\\(0*1\\)*/x/g' z");
    expect(costly.stderr).toBe("sed: (CyberLab) motif trop coûteux pour une ligne aussi longue");
  });

  it("un script de 1000 commandes sur beaucoup de lignes s'arrête sur le travail de la ligne", () => {
    const s = makeSession();
    const script = Array.from({ length: 1000 }, () => "1d").join(";");
    s.execute(`S='${script}'`);
    const r = fast(s, 'seq 100000 | sed "$S" | wc -l');
    expect(r.stderr).toContain("sed: (CyberLab) arrêt : trop de texte traité sur cette ligne");
    expect(s.execute(`sed "$S;p" mission.txt`).stderr).toBe("sed: (CyberLab) script limité à 1000 commandes");
  });

  it("boucle de sed -i sur un gros fichier : arrêtée par le travail de la ligne", () => {
    const s = makeSession();
    s.execute("printf '%0250000d\\n' 0 > z");
    const r = fast(s, "for i in $(seq 1 100); do sed -i 's/0/1/g' z; done", 3000);
    expect(r.stderr).toContain("(CyberLab) arrêt");
  });

  it("shouldStop interrompt sed (rejeu)", () => {
    let stop = false;
    const s = makeSession(undefined, { shouldStop: () => stop });
    put(s, "big", "a\n".repeat(5000));
    stop = true;
    expect(() => s.execute("sed s/a/b/ big")).toThrow(ReplayBudgetError);
  });
});
