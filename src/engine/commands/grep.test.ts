import { describe, expect, it } from "vitest";
import { makeAccountsSession, makeSession } from "../testing/fixtures";
import type { ShellSession } from "../shell/session";
import { breToRe2, ereToRe2 } from "./regex";

const H = "/home/recrue";

function put(s: ShellSession, path: string, content: string) {
  const abs = path.startsWith("/") ? path : `${H}/${path}`;
  s.world.attacker.vfs.mkdirp(abs.slice(0, abs.lastIndexOf("/")) || "/");
  s.world.attacker.vfs.write(abs, content);
}

describe("grep : expressions BRE (défaut), ERE (-E), fixes (-F)", () => {
  const s = makeSession();
  put(s, "r.txt", "a+b\naab\n(x)\nx\n2024-01-05\nfoo|bar\nfoo\nab{2}\nabb\n*star\nend$\n");
  it("BRE : + ? | ( ) { } sont des caractères, \\+ \\| \\( \\{ des opérateurs", () => {
    expect(s.execute("grep 'a+b' r.txt").stdout).toBe("a+b\n");
    expect(s.execute("grep 'a\\+b' r.txt").stdout).toBe("aab\nab{2}\nabb\n");
    expect(s.execute("grep '(x)' r.txt").stdout).toBe("(x)\n");
    expect(s.execute("grep 'foo|bar' r.txt").stdout).toBe("foo|bar\n");
    expect(s.execute("grep 'foo\\|abb' r.txt").stdout).toBe("foo|bar\nfoo\nabb\n");
    expect(s.execute("grep 'ab{2}' r.txt").stdout).toBe("ab{2}\n");
    expect(s.execute("grep 'ab\\{2\\}' r.txt").stdout).toBe("abb\n");
    expect(s.execute("grep '^\\(a\\)\\1' r.txt")).toMatchObject({ exitCode: 2, stderr: expect.stringContaining("(CyberLab) les références arrière") });
    expect(s.execute("grep '*star' r.txt").stdout).toBe("*star\n");
    expect(s.execute("grep 'd\\$' r.txt").stdout).toBe("end$\n");
    expect(s.execute("grep '[0-9]\\{4\\}-[0-9][0-9]' r.txt").stdout).toBe("2024-01-05\n");
  });
  it("ERE et -F", () => {
    expect(s.execute("grep -E 'a+b' r.txt").stdout).toBe("aab\nab{2}\nabb\n");
    expect(s.execute("grep -E '^(foo|x)$' r.txt").stdout).toBe("x\nfoo\n");
    expect(s.execute("grep -E 'ab{2}$' r.txt").stdout).toBe("abb\n");
    expect(s.execute("grep -F 'a+b' r.txt").stdout).toBe("a+b\n");
    expect(s.execute("grep -F '(x)' r.txt").stdout).toBe("(x)\n");
    expect(s.execute("egrep x r.txt").exitCode).toBe(127);
  });
  it("erreurs d'expression de GNU", () => {
    expect(s.execute("grep -E '(a' r.txt")).toMatchObject({ stderr: "grep: Unmatched ( or \\(", exitCode: 2 });
    expect(s.execute("grep '[a' r.txt")).toMatchObject({ stderr: "grep: Unmatched [, [^, [:, [., or [=", exitCode: 2 });
    expect(s.execute("grep '[:space:]' r.txt")).toMatchObject({ stderr: "grep: character class syntax is [[:space:]], not [:space:]", exitCode: 2 });
    expect(s.execute("grep 'a\\' r.txt")).toMatchObject({ stderr: "grep: Trailing backslash", exitCode: 2 });
  });
  it("traduction vers RE2", () => {
    expect(breToRe2("^a.*\\(b\\|c\\)\\{1,3\\}$")).toBe("^a.*(b|c){1,3}$");
    expect(breToRe2("a^b$c")).toBe("a\\^b\\$c");
    expect(breToRe2("[]a\\]")).toBe("[\\]a\\\\]");
    expect(ereToRe2("*a{,2}b{x")).toBe("\\*a{0,2}b\\{x");
    expect(ereToRe2("\\<mot\\>")).toBe("\\bmot\\b");
  });
});

describe("grep : options de sélection et de sortie", () => {
  const s = makeSession();
  put(s, "log", "INFO start\nERROR disk full\nINFO retry\nWARN slow\nERROR disk full again\nINFO done\nerror minor\n");
  put(s, "mots", "chat\nchaton\nle chat dort\nachat\n");
  it("-w, -x, -i, -v, -c, -n, -m", () => {
    expect(s.execute("grep -w chat mots").stdout).toBe("chat\nle chat dort\n");
    expect(s.execute("grep -x chat mots").stdout).toBe("chat\n");
    expect(s.execute("grep -ic error log").stdout).toBe("3\n");
    expect(s.execute("grep -vc INFO log").stdout).toBe("4\n");
    expect(s.execute("grep -n -m1 ERROR log").stdout).toBe("2:ERROR disk full\n");
  });
  it("-o (correspondance la plus longue, chaque occurrence)", () => {
    expect(s.execute("echo 'ip 10.0.0.1 et 192.168.1.20' | grep -oE '[0-9]+(\\.[0-9]+){3}'").stdout).toBe("10.0.0.1\n192.168.1.20\n");
    expect(s.execute("echo 'chat chat achat' | grep -ow chat").stdout).toBe("chat\nchat\n");
    expect(s.execute("echo abcabc | grep -o -n b").stdout).toBe("1:b\n1:b\n");
    expect(s.execute("echo xyz | grep -o 'y*'").stdout).toBe("y\n");
  });
  it("contexte -A, -B, -C avec séparateurs --", () => {
    expect(s.execute("grep -A1 ERROR log").stdout).toBe("ERROR disk full\nINFO retry\n--\nERROR disk full again\nINFO done\n");
    expect(s.execute("grep -nB1 WARN log").stdout).toBe("3-INFO retry\n4:WARN slow\n");
    expect(s.execute("grep -C1 retry log").stdout).toBe("ERROR disk full\nINFO retry\nWARN slow\n");
    expect(s.execute("grep -1 start log").stdout).toBe("INFO start\nERROR disk full\n");
  });
  it("-l, -L, -q, -h, -H, -e, -f", () => {
    expect(s.execute("grep -l chat log mots").stdout).toBe("mots\n");
    expect(s.execute("grep -L chat log mots")).toMatchObject({ stdout: "log\n", exitCode: 0 });
    expect(s.execute("grep -q WARN log")).toMatchObject({ stdout: "", exitCode: 0 });
    expect(s.execute("grep -q nope log nope-file")).toMatchObject({ exitCode: 2 });
    expect(s.execute("grep -q WARN nope-file log")).toMatchObject({ exitCode: 0 });
    expect(s.execute("grep -H start log").stdout).toBe("log:INFO start\n");
    expect(s.execute("grep -h dort log mots").stdout).toBe("le chat dort\n");
    expect(s.execute("grep -e WARN -e start log").stdout).toBe("INFO start\nWARN slow\n");
    expect(s.execute("grep -e -x mots").exitCode).toBe(1);
    put(s, "motifs", "WARN\ndone\n");
    expect(s.execute("grep -f motifs log").stdout).toBe("WARN slow\nINFO done\n");
    expect(s.execute("grep start log -n").stdout).toBe("1:INFO start\n");
  });
  it("couleurs non simulées, options inconnues", () => {
    expect(s.execute("grep --color=always x log")).toMatchObject({ exitCode: 2, stderr: expect.stringContaining("non simulée") });
    expect(s.execute("grep --color=never start log").stdout).toBe("INFO start\n");
    expect(s.execute("grep -P x log").exitCode).toBe(2);
    expect(s.execute("grep")).toMatchObject({ stderr: "Usage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.", exitCode: 2 });
  });
  it("fichier binaire : message de grep 3.x", () => {
    put(s, "bin", "\u0000\u0001secret=42\n");
    expect(s.execute("grep secret bin")).toMatchObject({ stdout: "", stderr: "grep: bin: binary file matches", exitCode: 0 });
    expect(s.execute("grep -c secret bin").stdout).toBe("1\n");
  });
});

describe("grep -r / -R", () => {
  function tree() {
    const s = makeSession();
    put(s, "proj/a.conf", "port=80\n");
    put(s, "proj/b.txt", "port=81\n");
    put(s, "proj/sub/c.conf", "port=82\n");
    put(s, "proj/.git/config", "port=83\n");
    s.execute("ln -s ../mission.txt proj/lien; ln -s .. proj/sub/boucle");
    return s;
  }
  it("parcours trié, liens ignorés avec -r, suivis avec -R (boucle signalée)", () => {
    const s = tree();
    expect(s.execute("grep -r port proj").stdout).toBe("proj/.git/config:port=83\nproj/a.conf:port=80\nproj/b.txt:port=81\nproj/sub/c.conf:port=82\n");
    expect(s.execute("grep -rl Bienvenue proj").stdout).toBe("");
    const R = s.execute("grep -Rl Bienvenue proj");
    expect(R.stdout).toBe("proj/lien\n");
    expect(R.stderr).toBe("grep: warning: proj/sub/boucle: recursive directory loop");
  });
  it("sans fichier : le dossier courant, noms sans ./ ; --include, --exclude, --exclude-dir", () => {
    const s = tree();
    s.execute("cd proj");
    expect(s.execute("grep -r --include='*.conf' port").stdout).toBe("a.conf:port=80\nsub/c.conf:port=82\n");
    expect(s.execute("grep -r --exclude='*.conf' --exclude-dir=.git port .").stdout).toBe("./b.txt:port=81\n");
    expect(s.execute("grep -rc port sub").stdout).toBe("sub/c.conf:1\n");
    expect(s.execute("grep -r port a.conf").stdout).toBe("port=80\n");
  });
  it("dossier sans -r : « Is a directory », code 2", () => {
    expect(tree().execute("grep port proj")).toMatchObject({ stdout: "", stderr: "grep: proj: Is a directory", exitCode: 2 });
  });
  it("dossier lisible mais non traversable : chaque entrée est refusée, sans contenu", () => {
    const s = makeAccountsSession();
    s.execute("mkdir d; echo motif > d/f; chmod 644 d");
    expect(s.execute("grep -r motif d")).toMatchObject({ stdout: "", stderr: "grep: d/f: Permission denied", exitCode: 2 });
    expect(s.execute("grep -rs motif d")).toMatchObject({ stderr: "", exitCode: 2 });
  });
  it("chaque fichier lu émet file_read ; les fichiers écartés ne sont pas lus", () => {
    const s = tree();
    s.execute("grep -r --include='*.conf' port proj");
    const reads = s.events.all().filter((e) => e.type === "file_read").map((e) => (e as { path: string }).path);
    expect(reads).toEqual([`${H}/proj/a.conf`, `${H}/proj/sub/c.conf`]);
  });
});
