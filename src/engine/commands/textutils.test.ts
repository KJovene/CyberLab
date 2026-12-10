import { describe, expect, it } from "vitest";
import { ReplayBudgetError } from "../shell/budget";
import { makeAccountsSession, makeSession, makeTestWorld } from "../testing/fixtures";
import type { ShellSession } from "../shell/session";
import { digest } from "./hash";

const H = "/home/recrue";

/** Écrit un fichier tel quel (contenu exact, propriétaire root, 0644). */
function put(s: ShellSession, path: string, content: string) {
  const abs = path.startsWith("/") ? path : `${H}/${path}`;
  s.world.attacker.vfs.mkdirp(abs.slice(0, abs.lastIndexOf("/")) || "/");
  s.world.attacker.vfs.write(abs, content);
}

const fileReads = (s: ShellSession) => s.events.all().filter((e) => e.type === "file_read").map((e) => (e as { path: string }).path);

describe("références GNU du plan (Task 6, Step 1)", () => {
  it("sort | uniq -c | sort -rn sur un journal", () => {
    const s = makeSession();
    const ips = ["10.0.0.5", "10.0.0.12", "10.0.0.5", "192.168.1.7", "10.0.0.2", "10.0.0.12", "10.0.0.5", "10.0.0.2"];
    put(s, "access.log", ips.map((ip, i) => `${ip} - - [08/Dec/2026:13:${10 + i}:00 +0000] "GET / HTTP/1.1" 200 612\n`).join(""));
    const r = s.execute("cut -d' ' -f1 access.log | sort | uniq -c | sort -rn");
    expect(r).toMatchObject({ stderr: "", exitCode: 0 });
    // Égalités (2) départagées par la ligne entière, inversée : "10.0.0.2" > "10.0.0.12" octet par octet.
    expect(r.stdout).toBe("      3 10.0.0.5\n      2 10.0.0.2\n      2 10.0.0.12\n      1 192.168.1.7\n");
  });

  it("cut -d: -f1,7 /etc/passwd", () => {
    expect(makeSession().execute("cut -d: -f1,7 /etc/passwd").stdout).toBe(
      [
        "root:/bin/bash",
        "daemon:/usr/sbin/nologin",
        "bin:/usr/sbin/nologin",
        "sys:/usr/sbin/nologin",
        "www-data:/usr/sbin/nologin",
        "nobody:/usr/sbin/nologin",
        "recrue:/bin/bash",
        "",
      ].join("\n"),
    );
  });

  it("tr '[:lower:]' '[:upper:]'", () => {
    const s = makeSession();
    expect(s.execute("echo 'Bonjour, été 2026 !' | tr '[:lower:]' '[:upper:]'").stdout).toBe("BONJOUR, éTé 2026 !\n");
    expect(s.execute("tr '[:lower:]' '[:upper:]' < notes/todo.txt").stdout).toBe("SCANNER\nVISITER\n");
  });

  it("wc -l *.log avec la ligne total", () => {
    const s = makeSession();
    put(s, "a.log", "1\n2\n3\n");
    put(s, "b.log", Array.from({ length: 10 }, (_, i) => `ligne ${i}\n`).join(""));
    put(s, "c.txt", "x\n");
    // Largeur : chiffres de la taille cumulée (6 + 80 = 86 octets → 2).
    expect(s.execute("wc -l *.log")).toMatchObject({ stdout: " 3 a.log\n10 b.log\n13 total\n", exitCode: 0 });
    expect(s.execute("wc a.log b.log")).toMatchObject({ stdout: " 3  3  6 a.log\n10 20 80 b.log\n13 23 86 total\n" });
  });

  it("diff -u a b", () => {
    const s = makeSession();
    put(s, "a", "un\ndeux\ntrois\nquatre\n");
    put(s, "b", "un\ndeux\n3\nquatre\ncinq\n");
    const stamp = "2026-12-08 13:32:00.000000000 +0000";
    expect(s.execute("diff -u a b")).toMatchObject({
      stdout: `--- a\t${stamp}\n+++ b\t${stamp}\n@@ -1,4 +1,5 @@\n un\n deux\n-trois\n+3\n quatre\n+cinq\n`,
      exitCode: 1,
    });
    expect(s.execute("diff a b")).toMatchObject({ stdout: "3c3\n< trois\n---\n> 3\n4a5\n> cinq\n", exitCode: 1 });
    expect(s.execute("diff a a")).toMatchObject({ stdout: "", exitCode: 0 });
  });

  it("sha256sum de abc (et md5sum, sha1sum)", () => {
    const s = makeSession();
    expect(s.execute("echo -n abc | sha256sum").stdout).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  -\n");
    expect(s.execute("echo -n abc | md5sum").stdout).toBe("900150983cd24fb0d6963f7d28e17f72  -\n");
    expect(s.execute("echo -n abc | sha1sum").stdout).toBe("a9993e364706816aba3e25717850c26c9cd0d89d  -\n");
  });

  it("xxd sur 20 octets", () => {
    expect(makeSession().execute("echo -n 'CyberLab: 0123456789' | xxd").stdout).toBe(
      "00000000: 4379 6265 724c 6162 3a20 3031 3233 3435  CyberLab: 012345\n" + "00000010: 3637 3839                                6789\n",
    );
  });

  it("grep -rn --include='*.conf' Listen /etc", () => {
    const s = makeSession();
    put(s, "/etc/apache2/ports.conf", "# ports\nListen 80\n\n<IfModule ssl_module>\n\tListen 443\n</IfModule>\n");
    put(s, "/etc/apache2/apache2.conf", "ServerRoot /etc/apache2\n");
    put(s, "/etc/apache2/notes.txt", "Listen 8080\n");
    put(s, "/etc/nginx/nginx.conf", "# Listen is not used here\n");
    expect(s.execute("grep -rn --include='*.conf' Listen /etc")).toEqual(
      expect.objectContaining({
        stdout: "/etc/apache2/ports.conf:2:Listen 80\n/etc/apache2/ports.conf:5:\tListen 443\n/etc/nginx/nginx.conf:1:# Listen is not used here\n",
        // /etc/sudoers.d (0750 root) ne peut pas être lu par recrue : grep le signale et finit en code 2.
        stderr: "grep: /etc/sudoers.d: Permission denied",
        exitCode: 2,
      }),
    );
    expect(s.execute("grep -rn --include='*.conf' Listen /etc 2>/dev/null").exitCode).toBe(2);
  });
});

describe("wc", () => {
  it("entrée standard : largeur 7, un seul nombre sans largeur", () => {
    const s = makeSession();
    expect(s.execute("echo bonjour le monde | wc").stdout).toBe("      1       3      17\n");
    expect(s.execute("echo bonjour | wc -l").stdout).toBe("1\n");
    expect(s.execute("wc -c mission.txt").stdout).toBe("9 mission.txt\n");
  });
  it("-m compte les caractères, -c les octets", () => {
    expect(makeSession().execute("echo -n été | wc -m -c").stdout).toBe("      3       5\n");
  });
  it("dossier : erreur et ligne de zéros ; fichier absent : erreur seule", () => {
    expect(makeSession().execute("wc notes nope mission.txt")).toMatchObject({
      stdout: "      0       0       0 notes\n      0       1       9 mission.txt\n      0       1       9 total\n",
      stderr: "wc: notes: Is a directory\nwc: nope: No such file or directory",
      exitCode: 1,
    });
  });
});

describe("sort", () => {
  const s = makeSession();
  put(s, "n.txt", "10\n9\n-3\n2.5\nabc\n100\n");
  put(s, "h.txt", "2K\n1M\n512\n3G\n1.5K\n");
  put(s, "p.txt", "bob:x:1001:100\nalice:x:1000:100\ncarol:x:999:50\n");
  put(s, "c.txt", "b\nA\na\nB\na\n");
  it("ordre des octets (locale C.UTF-8), -r, -u", () => {
    expect(s.execute("sort c.txt").stdout).toBe("A\nB\na\na\nb\n");
    expect(s.execute("sort -r c.txt").stdout).toBe("b\na\na\nB\nA\n");
    expect(s.execute("sort -u c.txt").stdout).toBe("A\nB\na\nb\n");
    expect(s.execute("sort -f c.txt").stdout).toBe("A\na\na\nB\nb\n");
    // -u : la première ligne (dans l'ordre d'entrée) de chaque groupe égal, sans dernier recours.
    expect(s.execute("sort -fu c.txt").stdout).toBe("A\nb\n");
  });
  it("-n, -h", () => {
    expect(s.execute("sort -n n.txt").stdout).toBe("-3\nabc\n2.5\n9\n10\n100\n");
    expect(s.execute("sort -h h.txt").stdout).toBe("512\n1.5K\n2K\n1M\n3G\n");
  });
  it("-t et -k", () => {
    expect(s.execute("sort -t: -k3 -n p.txt").stdout).toBe("carol:x:999:50\nalice:x:1000:100\nbob:x:1001:100\n");
    expect(s.execute("sort -t: -k4,4n -k1,1r p.txt").stdout).toBe("carol:x:999:50\nbob:x:1001:100\nalice:x:1000:100\n");
    expect(s.execute("printf 'a 2\\nb  1\\nc 3\\n' | sort -k2n").stdout).toBe("b  1\na 2\nc 3\n");
  });
  it("erreurs : la première arrête tout (code 2)", () => {
    expect(s.execute("sort nope c.txt")).toMatchObject({ stdout: "", stderr: "sort: cannot read: nope: No such file or directory", exitCode: 2 });
    expect(s.execute("sort notes")).toMatchObject({ stderr: "sort: read failed: notes: Is a directory", exitCode: 2 });
    expect(s.execute("sort -V c.txt").exitCode).toBe(2);
    expect(s.execute("sort -t ab c.txt").stderr).toBe("sort: multi-character tab 'ab'");
  });
});

describe("uniq", () => {
  const s = makeSession();
  put(s, "u.txt", "a\na\nb\nA\na\nc\nc\n");
  it("-c, -d, -u, -i", () => {
    expect(s.execute("uniq u.txt").stdout).toBe("a\nb\nA\na\nc\n");
    expect(s.execute("uniq -c u.txt").stdout).toBe("      2 a\n      1 b\n      1 A\n      1 a\n      2 c\n");
    expect(s.execute("uniq -d u.txt").stdout).toBe("a\nc\n");
    expect(s.execute("uniq -u u.txt").stdout).toBe("b\nA\na\n");
    expect(s.execute("uniq -ci u.txt").stdout).toBe("      2 a\n      1 b\n      2 A\n      2 c\n");
  });
  it("fichier de sortie non simulé", () => expect(s.execute("uniq u.txt out").stderr).toContain("(CyberLab)"));
});

describe("cut", () => {
  const s = makeSession();
  put(s, "t.tsv", "a\tb\tc\nsans-tab\n1\t2\t3\n");
  it("-f (tabulation par défaut), -s, --complement, --output-delimiter", () => {
    expect(s.execute("cut -f2 t.tsv").stdout).toBe("b\nsans-tab\n2\n");
    expect(s.execute("cut -sf1,3 t.tsv").stdout).toBe("a\tc\n1\t3\n");
    expect(s.execute("cut -f2 --complement t.tsv").stdout).toBe("a\tc\nsans-tab\n1\t3\n");
    expect(s.execute("cut -f1- --output-delimiter=, t.tsv").stdout).toBe("a,b,c\nsans-tab\n1,2,3\n");
  });
  it("-c et -b (octets, comme coreutils)", () => {
    expect(s.execute("echo abcdefgh | cut -c2-4,7-").stdout).toBe("bcdgh\n");
    expect(s.execute("echo abcdefgh | cut -b-3").stdout).toBe("abc\n");
  });
  it("erreurs de coreutils", () => {
    expect(s.execute("cut t.tsv")).toMatchObject({ stderr: "cut: you must specify a list of bytes, characters, or fields\nTry 'cut --help' for more information.", exitCode: 1 });
    expect(s.execute("cut -f0 t.tsv").stderr).toContain("cut: fields and positions are numbered from 1");
    expect(s.execute("cut -d ab -f1 t.tsv").stderr).toContain("cut: the delimiter must be a single character");
    expect(s.execute("cut -f3-1 t.tsv").stderr).toContain("cut: invalid decreasing range");
  });
});

describe("tr", () => {
  const s = makeSession();
  it("plages, -d, -s, -c, ROT13", () => {
    expect(s.execute("echo hello | tr a-y b-z").stdout).toBe("ifmmp\n");
    expect(s.execute("echo 'a1b2c3' | tr -d '0-9'").stdout).toBe("abc\n");
    expect(s.execute("echo 'a   b    c' | tr -s ' '").stdout).toBe("a b c\n");
    expect(s.execute("echo 'mot1, mot2!' | tr -c 'a-z0-9' '_'").stdout).toBe("mot1__mot2__");
    expect(s.execute("echo 'mot1, mot2!' | tr -cd 'a-z'").stdout).toBe("motmot");
    expect(s.execute("echo Uryyb | tr 'A-Za-z' 'N-ZA-Mn-za-m'").stdout).toBe("Hello\n");
    expect(s.execute("printf 'a\\r\\nb\\r\\n' | tr -d '\\r'").stdout).toBe("a\nb\n");
    expect(s.execute("echo abc | tr abc 'x*'").stdout).toBe("x**\n");
    expect(s.execute("echo abcd | tr abcd '[x*2]y'").stdout).toBe("xxyy\n");
  });
  it("erreurs", () => {
    expect(s.execute("tr a").stderr).toBe("tr: missing operand after 'a'\nTwo strings must be given when translating.\nTry 'tr --help' for more information.");
    expect(s.execute("tr").stderr).toBe("tr: missing operand\nTry 'tr --help' for more information.");
    expect(s.execute("tr -d a b").stderr).toContain("Only one string may be given when deleting without squeezing repeated characters.");
    expect(s.execute("echo x | tr z-a b").stderr).toBe("tr: range-endpoints of 'z-a' are in reverse collating sequence order");
    expect(s.execute("tr a b mission.txt").stderr).toBe("tr: extra operand 'mission.txt'\nTry 'tr --help' for more information.");
  });
});

describe("tee", () => {
  it("écrit, ajoute (-a), passe l'entrée à la suite ; événements du contrat", () => {
    const s = makeSession();
    expect(s.execute("echo un | tee copie.txt | tr a-z A-Z")).toMatchObject({ stdout: "UN\n", exitCode: 0 });
    expect(s.execute("echo deux | tee -a copie.txt > /dev/null").exitCode).toBe(0);
    expect(s.execute("cat copie.txt").stdout).toBe("un\ndeux\n");
    const ev = s.events.all().filter((e) => e.type.startsWith("file_") && e.type !== "file_read");
    expect(ev).toEqual([
      { type: "file_created", host: "10.10.0.2", path: `${H}/copie.txt` },
      { type: "file_modified", host: "10.10.0.2", path: `${H}/copie.txt` },
    ]);
    expect(s.execute("echo x | tee /dev/null").stdout).toBe("x\n");
  });
  it("droits : refus sur un fichier ou un dossier protégé, les autres fichiers sont écrits", () => {
    const s = makeAccountsSession();
    expect(s.execute("echo y | tee /srv/f ok.txt /srv/prive/z")).toMatchObject({
      stdout: "y\n",
      stderr: "tee: /srv/f: Permission denied\ntee: /srv/prive/z: Permission denied",
      exitCode: 1,
    });
    expect(s.execute("cat ok.txt").stdout).toBe("y\n");
    expect(s.execute("echo y | tee notes/").stderr).toBe("tee: notes/: Is a directory");
  });
});

describe("rev, nl, column, seq, paste, comm", () => {
  const s = makeSession();
  it("rev", () => {
    expect(s.execute("echo bonjour | rev").stdout).toBe("ruojnob\n");
    expect(s.execute("rev nope")).toMatchObject({ stderr: "rev: cannot open nope: No such file or directory", exitCode: 1 });
  });
  it("nl", () => {
    put(s, "nl.txt", "a\n\nb\n");
    expect(s.execute("nl nl.txt").stdout).toBe("     1\ta\n       \n     2\tb\n");
    expect(s.execute("nl -ba -nrz -w3 -s': ' nl.txt").stdout).toBe("001: a\n002: \n003: b\n");
  });
  it("column -t", () => {
    put(s, "col.txt", "nom uid shell\nroot 0 /bin/bash\n\nwww-data   33 /usr/sbin/nologin\n");
    expect(s.execute("column -t col.txt").stdout).toBe("nom       uid  shell\nroot      0    /bin/bash\nwww-data  33   /usr/sbin/nologin\n");
    expect(s.execute("cut -d: -f1,3 /etc/passwd | head -2 | column -t -s:").stdout).toBe("root    0\ndaemon  1\n");
    expect(s.execute("column col.txt").stderr).toContain("(CyberLab)");
  });
  it("seq", () => {
    expect(s.execute("seq 3").stdout).toBe("1\n2\n3\n");
    expect(s.execute("seq 0 5 12").stdout).toBe("0\n5\n10\n");
    expect(s.execute("seq -w 8 10").stdout).toBe("08\n09\n10\n");
    expect(s.execute("seq -s, 3").stdout).toBe("1,2,3\n");
    expect(s.execute("seq 1 0.5 2").stdout).toBe("1.0\n1.5\n2.0\n");
    expect(s.execute("seq 3 -1 1").stdout).toBe("3\n2\n1\n");
    expect(s.execute("seq -2 0").stdout).toBe("-2\n-1\n0\n");
    expect(s.execute("seq 5 1").stdout).toBe("");
    expect(s.execute("seq a").stderr).toBe("seq: invalid floating point argument: 'a'\nTry 'seq --help' for more information.");
    expect(s.execute("seq 1 0 3").stderr).toBe("seq: invalid Zero increment value: '0'\nTry 'seq --help' for more information.");
  });
  it("seq : sortie bornée, vite", () => {
    const t = performance.now();
    const r = s.execute("seq 100000000");
    expect(performance.now() - t).toBeLessThan(1000);
    expect(r.stdout.length).toBeLessThanOrEqual(1024 * 1024 + 100);
  });
  it("paste", () => {
    put(s, "p1", "a\nb\nc\n");
    put(s, "p2", "1\n2\n");
    expect(s.execute("paste p1 p2").stdout).toBe("a\t1\nb\t2\nc\t\n");
    expect(s.execute("paste -d, p1 p2").stdout).toBe("a,1\nb,2\nc,\n");
    expect(s.execute("paste -sd, p1").stdout).toBe("a,b,c\n");
    expect(s.execute("cat p1 | paste - -").stdout).toBe("a\tb\nc\t\n");
  });
  it("comm", () => {
    put(s, "c1", "a\nb\nd\n");
    put(s, "c2", "b\nc\nd\n");
    expect(s.execute("comm c1 c2").stdout).toBe("a\n\t\tb\n\tc\n\t\td\n");
    expect(s.execute("comm -12 c1 c2").stdout).toBe("b\nd\n");
    expect(s.execute("comm -3 c1 c2").stdout).toBe("a\n\tc\n");
    put(s, "c3", "b\na\n");
    expect(s.execute("comm c3 c2")).toMatchObject({ stderr: "comm: file 1 is not in sorted order\ncomm: input is not in sorted order", exitCode: 1 });
  });
});

describe("strings, xxd, split", () => {
  const s = makeSession();
  put(s, "bin", "\u0000\u0001ELF\u0002mot_de_passe=Ch0uquette\u0000ab\u0000\u0007secret\tok\n");
  it("strings (-n)", () => {
    expect(s.execute("strings bin").stdout).toBe("mot_de_passe=Ch0uquette\nsecret\tok\n");
    expect(s.execute("strings -n 2 bin").stdout).toBe("ELF\nmot_de_passe=Ch0uquette\nab\nsecret\tok\n");
    expect(s.execute("strings nope")).toMatchObject({ stderr: "strings: 'nope': No such file", exitCode: 1 });
  });
  it("xxd -l, -p, -s, -c, -u, -r non simulé", () => {
    expect(s.execute("echo -n abcdef | xxd -l 3").stdout).toBe("00000000: 6162 63                                  abc\n");
    expect(s.execute("echo -n abcdef | xxd -p").stdout).toBe("616263646566\n");
    expect(s.execute("echo -n abcdef | xxd -s 2 -c 2 -u").stdout).toBe("00000002: 6364  cd\n00000004: 6566  ef\n");
    expect(s.execute("echo -n é | xxd").stdout).toBe("00000000: c3a9                                     ..\n");
    expect(s.execute("xxd -r dump").stderr).toContain("(CyberLab)");
    expect(s.execute("xxd nope")).toMatchObject({ stderr: "xxd: nope: No such file or directory", exitCode: 2 });
  });
  it("split non simulé", () => expect(s.execute("split mission.txt")).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("(CyberLab)") }));
});

describe("md5sum / sha1sum / sha256sum", () => {
  it("vrais condensés, plusieurs fichiers, erreurs", () => {
    const s = makeSession();
    expect(s.execute("sha256sum mission.txt nope notes")).toMatchObject({
      stdout: `${digest("sha256", "Bienvenue")}  mission.txt\n`,
      stderr: "sha256sum: nope: No such file or directory\nsha256sum: notes: Is a directory",
      exitCode: 1,
    });
    expect(s.execute("echo -n été | md5sum").stdout).toBe(`${digest("md5", "été")}  -\n`);
  });
  it("-c : OK, FAILED, fichier illisible, avertissements de GNU", () => {
    const s = makeSession();
    put(s, "a", "alpha\n");
    put(s, "b", "beta\n");
    put(s, "c", "gamma\n");
    expect(s.execute("sha256sum a b c > sums.txt").exitCode).toBe(0);
    expect(s.execute("sha256sum -c sums.txt")).toMatchObject({ stdout: "a: OK\nb: OK\nc: OK\n", stderr: "", exitCode: 0 });
    s.execute("echo modifié >> b");
    s.execute("rm c");
    s.execute("echo 'ligne mal formée' >> sums.txt");
    expect(s.execute("sha256sum -c sums.txt")).toMatchObject({
      stdout: "a: OK\nb: FAILED\nc: FAILED open or read\n",
      stderr: [
        "sha256sum: c: No such file or directory",
        "sha256sum: WARNING: 1 line is improperly formatted",
        "sha256sum: WARNING: 1 listed file could not be read",
        "sha256sum: WARNING: 1 computed checksum did NOT match",
      ].join("\n"),
      exitCode: 1,
    });
    expect(s.execute("sha256sum -c --quiet sums.txt").stdout).toBe("b: FAILED\nc: FAILED open or read\n");
    expect(s.execute("sha256sum -c mission.txt")).toMatchObject({ stderr: "sha256sum: mission.txt: no properly formatted SHA256 checksum lines found", exitCode: 1 });
    expect(s.execute("md5sum a | md5sum -c")).toMatchObject({ stdout: "a: OK\n", exitCode: 0 });
  });
});

describe("date (horloge du monde)", () => {
  it("format par défaut, +FORMAT, -u, -I, -R", () => {
    const s = makeSession();
    expect(s.execute("date").stdout).toBe("Tue Dec  8 13:32:00 UTC 2026\n");
    expect(s.execute("date +%s").stdout).toBe(`${Date.UTC(2026, 11, 8, 13, 32) / 1000}\n`);
    expect(s.execute("date '+%Y-%m-%d %H:%M:%S %Z %z %j %A %B %-d %e|%k|%I %p %V %u %%'").stdout).toBe("2026-12-08 13:32:00 UTC +0000 342 Tuesday December 8  8|13|01 PM 50 2 %\n");
    expect(s.execute("date -u +%T").stdout).toBe("13:32:00\n");
    expect(s.execute("date -I").stdout).toBe("2026-12-08\n");
    expect(s.execute("date -Iseconds").stdout).toBe("2026-12-08T13:32:00+00:00\n");
    expect(s.execute("date -R").stdout).toBe("Tue, 08 Dec 2026 13:32:00 +0000\n");
  });
  it("-d : formes simples ; date invalide", () => {
    const s = makeSession();
    expect(s.execute("date -d @0 -u").stdout).toBe("Thu Jan  1 00:00:00 UTC 1970\n");
    expect(s.execute("date -d 2026-01-01 +%F_%T").stdout).toBe("2026-01-01_00:00:00\n");
    expect(s.execute("date -d '2026-07-14 08:30' '+%a %H:%M'").stdout).toBe("Tue 08:30\n");
    expect(s.execute("date -d '2 days ago' +%F").stdout).toBe("2026-12-06\n");
    expect(s.execute("date -d tomorrow +%A").stdout).toBe("Wednesday\n");
    expect(s.execute("date -d '+1 month' +%F").stdout).toBe("2027-01-08\n");
    expect(s.execute("date -d 'next week' +%F").stdout).toBe("2026-12-15\n");
    expect(s.execute("date -d 'hier'")).toMatchObject({ stderr: "date: invalid date 'hier'", exitCode: 1 });
  });
  it("TZ : UTC et décalages fixes honorés, fuseau nommé refusé clairement", () => {
    const s = makeSession();
    expect(s.execute("TZ=UTC-2 date '+%H:%M %Z %z'").stdout).toBe("15:32 UTC +0200\n");
    expect(s.execute("TZ='<+0530>-5:30' date '+%H:%M %Z %:z'").stdout).toBe("19:02 +0530 +05:30\n");
    expect(s.execute("TZ=GMT date +%Z").stdout).toBe("GMT\n");
    expect(s.execute("TZ=UTC-2 date -u +%H").stdout).toBe("13\n");
    const r = s.execute("TZ=Europe/Paris date");
    expect(r).toMatchObject({ stdout: "", exitCode: 1 });
    expect(r.stderr).toContain("(CyberLab) fuseau horaire TZ='Europe/Paris' non simulé");
    // Non exportée, la variable n'atteint pas date (comme bash).
    expect(s.execute("TZ=Europe/Paris; date +%Z").stdout).toBe("UTC\n");
  });
  it("suit l'horloge du monde (rejeu identique)", () => {
    let now = new Date("2026-12-10T12:00:00Z");
    const s = makeSession(makeTestWorld(() => now));
    expect(s.execute("date +%T").stdout).toBe("12:00:00\n");
    now = new Date("2026-12-10T12:00:07Z");
    expect(s.execute("date +%T").stdout).toBe("12:00:07\n");
    expect(s.execute("touch log-$(date +%s); ls log-*").stdout).toBe(`log-${now.getTime() / 1000}\n`);
  });
});

describe("cat -n / -A, head / tail -c", () => {
  const s = makeSession();
  put(s, "w.txt", "a\tb\r\n\n\n\nfin");
  it("cat -n, -b, -s, -A, -E, -T", () => {
    expect(s.execute("cat -n w.txt").stdout).toBe("     1\ta\tb\r\n     2\t\n     3\t\n     4\t\n     5\tfin");
    expect(s.execute("cat -b w.txt").stdout).toBe("     1\ta\tb\r\n\n\n\n     2\tfin");
    expect(s.execute("cat -s w.txt").stdout).toBe("a\tb\r\n\nfin");
    expect(s.execute("cat -A w.txt").stdout).toBe("a^Ib^M$\n$\n$\n$\nfin");
    expect(s.execute("cat -ET w.txt").stdout).toBe("a^Ib\r$\n$\n$\n$\nfin");
    expect(s.execute("echo -n é | cat -v").stdout).toBe("M-CM-)");
    // La numérotation continue d'un fichier à l'autre (GNU).
    expect(s.execute("cat -n notes/todo.txt - < notes/todo.txt").stdout).toBe("     1\tscanner\n     2\tvisiter\n     3\tscanner\n     4\tvisiter\n");
    expect(s.execute("cat -z w.txt").exitCode).toBe(2);
  });
  it("head -c, head -n -N, tail -c, tail -n +N, en-têtes", () => {
    expect(s.execute("head -c 5 mission.txt").stdout).toBe("Bienv");
    expect(s.execute("head -c -3 mission.txt").stdout).toBe("Bienve");
    expect(s.execute("tail -c 3 mission.txt").stdout).toBe("nue");
    expect(s.execute("tail -c +4 mission.txt").stdout).toBe("nvenue");
    expect(s.execute("seq 5 | tail -n +4").stdout).toBe("4\n5\n");
    expect(s.execute("seq 5 | head -n -3").stdout).toBe("1\n2\n");
    expect(s.execute("seq 5 | tail -2").stdout).toBe("4\n5\n");
    expect(s.execute("head -n1 mission.txt notes/todo.txt").stdout).toBe("==> mission.txt <==\nBienvenue\n==> notes/todo.txt <==\nscanner\n");
    expect(s.execute("echo -n é | head -c 1 | xxd -p").stdout).toBe("efbfbd\n");
    expect(s.execute("head -n x mission.txt")).toMatchObject({ stderr: "head: invalid number of lines: 'x'", exitCode: 1 });
    expect(s.execute("tail -f mission.txt").exitCode).toBe(2);
  });
});

describe("confidentialité (Task 4) : aucun lecteur ne révèle un fichier 0600 d'un autre ni un dossier 0700", () => {
  const SECRET = "/srv/partage/secret.txt";
  const PRIVATE = "/srv/prive/f";
  const readers = [
    "sort",
    "uniq",
    "wc",
    "cut -c1-",
    "strings",
    "xxd",
    "sha256sum",
    "md5sum",
    "sha1sum",
    "paste",
    "rev",
    "nl",
    "column -t",
    "head -c 5",
    "tail -c 5",
    "cat -A",
    "grep -r motif",
    "grep -c motif",
  ];
  for (const tool of readers) {
    it(tool, () => {
      const s = makeAccountsSession();
      for (const target of [SECRET, PRIVATE]) {
        const r = s.execute(`${tool} ${target}`);
        expect(r.stdout).toBe("");
        expect(r.stderr).toContain("Permission denied");
        expect(r.exitCode).not.toBe(0);
      }
      expect(fileReads(s)).toEqual([]);
    });
  }
  it("diff, comm, sha256sum -c, tee (lit seulement son entrée)", () => {
    const s = makeAccountsSession();
    for (const line of [`diff /srv/partage/public.txt ${SECRET}`, `comm /srv/partage/public.txt ${SECRET}`, `diff -u ${PRIVATE} /srv/f`]) {
      const r = s.execute(line);
      expect(r.stdout).toBe("");
      expect(r.stderr).toMatch(/Permission denied$/);
    }
    s.execute(`echo '${digest("sha256", "motif confidentiel\n")}  ${SECRET}' > liste`);
    expect(s.execute("sha256sum -c liste")).toMatchObject({ stdout: `${SECRET}: FAILED open or read\n`, exitCode: 1 });
    expect(s.execute(`tee copie < ${SECRET}`)).toMatchObject({ stderr: `bash: ${SECRET}: Permission denied`, exitCode: 1 });
    expect(s.execute(`cat ${SECRET} | tee copie`).stdout).toBe("");
    expect(s.execute("cat copie").stdout).toBe("");
    expect(fileReads(s).filter((p) => p === SECRET || p.startsWith("/srv/prive"))).toEqual([]);
  });
  it("grep -r motif . : ni les noms d'un dossier 0700, ni le contenu d'un fichier 0600", () => {
    const s = makeAccountsSession();
    const r = s.execute("cd /srv; grep -r motif .");
    expect(r).toMatchObject({
      stdout: "./partage/public.txt:motif public\n",
      stderr: "grep: ./partage/secret.txt: Permission denied\ngrep: ./prive: Permission denied",
      exitCode: 2,
    });
    expect(s.execute("cd /srv; grep -rl . ").stdout).not.toContain("prive/f");
    expect(fileReads(s)).toEqual(["/srv/f", "/srv/partage/public.txt", "/srv/f", "/srv/partage/public.txt"]);
  });
});

describe("travail de la ligne et budget de rejeu", () => {
  /** Fichier de 256 Kio (taille maximale d'un fichier) : lignes « ligne N ». */
  function bigSession() {
    const s = makeSession();
    let text = "";
    for (let i = 0; text.length < 250 * 1024; i++) text += `ligne ${(i * 7919) % 100000}\n`;
    put(s, "big", text);
    return s;
  }
  const timed = (s: ShellSession, line: string) => {
    const t = performance.now();
    const r = s.execute(line);
    return { r, ms: performance.now() - t };
  };

  it("sort | uniq -c | sort -rn sur 1 Mio reste loin du budget (et rapide)", () => {
    const s = bigSession();
    const { r, ms } = timed(s, "cat big big big big | sort | uniq -c | sort -rn | head -2");
    expect(r.stderr).toBe("");
    expect(r.stdout.split("\n")[0]).toMatch(/^ {6}4 ligne \d+$/);
    expect(ms).toBeLessThan(2000);
    const d = timed(s, "cat big big big big | sort -n | diff - big");
    expect(d.r.exitCode).toBe(1);
    expect(d.ms).toBeLessThan(2000);
  });

  it("une boucle qui relit sans fin un gros fichier s'arrête avec un message (en jeu comme au rejeu)", () => {
    for (const tool of ["sort", "uniq", "wc -l", "cut -c1", "sha256sum", "tr a b <", "grep zzz"]) {
      const s = bigSession();
      const { r, ms } = timed(s, `for i in $(seq 1 200); do ${tool} big > /dev/null; done`);
      expect(r.stderr).toContain("(CyberLab) arrêt");
      expect(ms).toBeLessThan(3000);
    }
  });

  it("diff borné : deux fichiers entièrement différents donnent un bloc exact, avec une note, vite", () => {
    const s = makeSession();
    put(s, "x", Array.from({ length: 20000 }, (_, i) => `x${i}\n`).join(""));
    put(s, "y", Array.from({ length: 20000 }, (_, i) => `y${i}\n`).join(""));
    const { r, ms } = timed(s, "diff x y | head -1");
    expect(ms).toBeLessThan(1500);
    expect(r.stdout).toBe("1,20000c1,20000\n");
    expect(r.stderr).toContain("diff: (CyberLab) trop de différences");
  });

  it("shouldStop interrompt sort, uniq, diff, sha256sum, grep -r", () => {
    for (const line of ["sort big", "uniq big", "diff big mission.txt", "sha256sum big", "grep -r zzz .", "wc big", "xxd big", "strings big"]) {
      let stop = false;
      const s = makeSession(undefined, { shouldStop: () => stop });
      put(s, "big", "a\nb\n".repeat(1000));
      stop = true;
      expect(() => s.execute(line), line).toThrow(ReplayBudgetError);
    }
  });

  it("chmod -R et grep -r dépensent le travail de la ligne (Task 5)", () => {
    const s = makeSession();
    const vfs = s.world.attacker.vfs;
    const cred = s.cred;
    for (let d = 0; d < 60; d++) {
      vfs.mkdirp(`${H}/arbre/d${d}`, { cred });
      for (let f = 0; f < 99; f++) vfs.write(`${H}/arbre/d${d}/f${f}`, f === 0 ? "x" : "", { cred });
    }
    const t = performance.now();
    const r = s.execute("for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do chmod -R u+r arbre; done");
    expect(performance.now() - t).toBeLessThan(5000);
    expect(r.stderr).toContain("chmod: (CyberLab) arrêt : plus de 100000 fichiers parcourus");
    const g = s.execute("for i in $(seq 1 30); do grep -r zzz arbre; done");
    expect(g.stderr).toContain("grep: (CyberLab) arrêt");
  });
});
