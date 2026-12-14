import { describe, expect, it } from "vitest";
import type { ShellSession } from "../shell/session";
import { makeAccountsSession, makeSession } from "../testing/fixtures";

const out = (s: ShellSession, line: string) => s.execute(line).stdout;

const be32 = (n: number) => String.fromCharCode((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const PNG = "\x89PNG\r\n\x1a\n" + be32(13) + "IHDR" + be32(16) + be32(32) + "\x08\x06\x00\x00\x00" + "crc!" + "\x00".repeat(8);
const ELF = "\x7fELF\x02\x01\x01\x00" + "\x00".repeat(8) + "\x03\x00\x3e\x00";

describe("file", () => {
  it("détecte le type par le contenu (signatures fixes) ; noms alignés", () => {
    const s = makeAccountsSession();
    const vfs = s.world.attacker.vfs;
    vfs.write("/home/recrue/image.png", PNG);
    vfs.write("/home/recrue/prog", ELF);
    vfs.write("/home/recrue/data.json", '{"user": "admin", "ok": true}\n');
    s.execute("printf '#!/bin/bash\\necho salut\\n' > script.sh; touch vide; ln -s mission.txt lien; ln -s absent casse");
    s.execute("printf '#!/usr/bin/env python3\\nprint(1)\\n' > outil.py; printf 'a\\r\\nb\\r\\n' > dos.txt; echo 'é' > utf8.txt");
    const lines = [
      ["mission.txt", "ASCII text, with no line terminators"],
      ["notes/todo.txt", "ASCII text"],
      ["script.sh", "Bourne-Again shell script, ASCII text executable"],
      ["outil.py", "Python script, ASCII text executable"],
      ["prog", "ELF 64-bit LSB pie executable, x86-64, version 1 (SYSV), dynamically linked, interpreter /lib64/ld-linux-x86-64.so.2, for GNU/Linux 3.2.0, stripped"],
      ["data.json", "JSON text data"],
      ["image.png", "PNG image data, 16 x 32, 8-bit/color RGBA, non-interlaced"],
      ["vide", "empty"],
      ["notes", "directory"],
      ["lien", "symbolic link to mission.txt"],
      ["casse", "broken symbolic link to absent"],
      ["dos.txt", "ASCII text, with CRLF line terminators"],
      ["utf8.txt", "Unicode text, UTF-8 text"],
      ["/dev/null", "character special (1/3)"],
      ["/tmp", "sticky, directory"],
      ["/srv/partage/secret.txt", "regular file, no read permission"],
    ];
    for (const [name, desc] of lines) expect(out(s, `file ${name}`)).toBe(`${name}: ${desc}\n`);
    expect(out(s, "file -b data.json")).toBe("JSON text data\n");
    expect(out(s, "file -L lien")).toBe("lien: ASCII text, with no line terminators\n");
    expect(out(s, "file vide notes/todo.txt")).toBe("vide:           empty\nnotes/todo.txt: ASCII text\n");
    expect(s.execute("file absent")).toMatchObject({ stdout: "absent: cannot open `absent' (No such file or directory)\n", exitCode: 0 });
    expect(s.execute("file").exitCode).toBe(1);
    s.execute("chmod 4755 prog");
    expect(out(s, "file -b prog")).toMatch(/^setuid ELF 64-bit/);
  });
});

describe("du", () => {
  it("blocs de 1 Kio par dossier (post-ordre), -s, -h, -a, -c ; dossier illisible", () => {
    const s = makeAccountsSession();
    expect(out(s, "du")).toBe("8\t./notes\n16\t.\n");
    expect(out(s, "du -s")).toBe("16\t.\n");
    expect(out(s, "du -sh notes")).toBe("8.0K\tnotes\n");
    expect(out(s, "du -h")).toBe("8.0K\t./notes\n16K\t.\n");
    expect(out(s, "du -a")).toBe("4\t./mission.txt\n4\t./notes/todo.txt\n8\t./notes\n16\t.\n");
    expect(out(s, "du -c mission.txt notes")).toBe("4\tmission.txt\n8\tnotes\n12\ttotal\n");
    expect(s.execute("du /srv")).toMatchObject({
      stdout: "12\t/srv/partage\n4\t/srv/prive\n24\t/srv\n",
      stderr: "du: cannot read directory '/srv/prive': Permission denied",
      exitCode: 1,
    });
    expect(s.execute("du absent")).toMatchObject({ stderr: "du: cannot access 'absent': No such file or directory", exitCode: 1 });
    expect(out(s, "du -d 0 /srv/partage")).toBe("12\t/srv/partage\n");
  });
});

describe("df", () => {
  it("-h : disque simulé, colonnes de GNU df", () => {
    const s = makeSession();
    expect(out(s, "df -h")).toBe(
      [
        "Filesystem      Size  Used Avail Use% Mounted on",
        "tmpfs           392M  1.2M  391M   1% /run",
        "/dev/sda1        20G  6.2G   13G  34% /",
        "tmpfs           2.0G     0  2.0G   0% /dev/shm",
        "tmpfs           5.0M     0  5.0M   0% /run/lock",
        "",
      ].join("\n"),
    );
    expect(out(s, "df -h /home")).toBe("Filesystem      Size  Used Avail Use% Mounted on\n/dev/sda1        20G  6.2G   13G  34% /\n");
    const plain = out(s, "df").split("\n");
    expect(plain[0]).toBe("Filesystem     1K-blocks    Used Available Use% Mounted on");
    expect(plain[2]).toMatch(/^\/dev\/sda1       20511312 \d{7}  \d{8}  34% \/$/);
    expect(s.execute("df absent")).toMatchObject({ stderr: "df: absent: No such file or directory", exitCode: 1 });
  });

  it("l'espace utilisé suit les fichiers de la machine", () => {
    const s = makeSession();
    const used = () => Number(out(s, "df /").split("\n")[1].split(/\s+/)[2]);
    const before = used();
    s.execute("echo 1 > a");
    for (let i = 0; i < 3; i++) s.execute("cat a a a a a a a a a a a a a a a a > b; cat b > a");
    expect(used()).toBeGreaterThan(before);
    s.execute("rm a b");
    expect(used()).toBe(before);
  });
});

describe("tree", () => {
  it("arborescence, compteurs, -a, -L, liens, dossiers illisibles", () => {
    const s = makeAccountsSession();
    s.execute("echo x > .cache; ln -s mission.txt lien");
    expect(out(s, "tree")).toBe(".\n├── lien -> mission.txt\n├── mission.txt\n└── notes\n    └── todo.txt\n\n1 directory, 3 files\n");
    expect(out(s, "tree -a -L 1")).toBe(".\n├── .cache\n├── lien -> mission.txt\n├── mission.txt\n└── notes\n\n1 directory, 3 files\n");
    expect(out(s, "tree /srv")).toBe(
      "/srv\n├── f\n├── partage\n│   ├── public.txt\n│   └── secret.txt\n└── prive  [error opening dir]\n\n2 directories, 3 files\n",
    );
    expect(out(s, "tree -d /srv")).toBe("/srv\n├── partage\n└── prive  [error opening dir]\n\n2 directories\n");
    expect(s.execute("tree absent")).toMatchObject({ stdout: "absent  [error opening dir]\n\n0 directories, 0 files\n", exitCode: 2 });
  });
});

describe("realpath, basename, dirname", () => {
  it("realpath résout les liens ; le dernier composant peut manquer", () => {
    const s = makeSession();
    s.execute("ln -s notes n");
    expect(out(s, "realpath notes/../mission.txt n/todo.txt nouveau /")).toBe("/home/recrue/mission.txt\n/home/recrue/notes/todo.txt\n/home/recrue/nouveau\n/\n");
    expect(s.execute("realpath a/b")).toMatchObject({ stderr: "realpath: a/b: No such file or directory", exitCode: 1 });
    expect(s.execute("realpath")).toMatchObject({ stderr: "realpath: missing operand\nTry 'realpath --help' for more information.", exitCode: 1 });
  });

  it("basename et dirname comme GNU", () => {
    const s = makeSession();
    expect(out(s, "basename /a/b/c.txt .txt; basename /a/b/; basename /; basename c.txt c.txt")).toBe("c\nb\n/\nc.txt\n");
    expect(out(s, "basename -a x/y z/w; basename -s .txt a.txt b.txt")).toBe("y\nw\na\nb\n");
    expect(s.execute("basename")).toMatchObject({ stderr: "basename: missing operand\nTry 'basename --help' for more information.", exitCode: 1 });
    expect(s.execute("basename a b c")).toMatchObject({ stderr: "basename: extra operand 'c'\nTry 'basename --help' for more information.", exitCode: 1 });
    expect(out(s, "dirname /a/b/c; dirname c; dirname /; dirname a/b/ x; dirname //a")).toBe("/a/b\n.\n/\na\n.\n/\n");
    expect(s.execute("dirname")).toMatchObject({ stderr: "dirname: missing operand\nTry 'dirname --help' for more information.", exitCode: 1 });
  });
});

describe("less, more", () => {
  it("affichent tout le texte (note CyberLab : pas de pagination), lisent un tube, file_read", () => {
    const s = makeSession();
    const r = s.execute("less mission.txt");
    expect(r.stdout).toBe("Bienvenue");
    expect(r.stderr).toContain("(CyberLab)");
    expect(r.stderr).toContain("pagination");
    expect(s.events.all()).toContainEqual({ type: "file_read", host: "10.10.0.2", path: "/home/recrue/mission.txt" });
    expect(out(s, "cat notes/todo.txt | more")).toBe("scanner\nvisiter\n");
    expect(s.execute("less absent")).toMatchObject({ stderr: "absent: No such file or directory", exitCode: 1 });
    expect(s.execute("more absent")).toMatchObject({ stderr: "more: cannot open absent: No such file or directory", exitCode: 1 });
    expect(s.execute("less -N mission.txt").stderr).toContain("non simulée");
  });
});
