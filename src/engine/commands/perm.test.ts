import { describe, expect, it } from "vitest";
import type { ShellSession } from "../shell/session";
import { makeAccountsSession } from "../testing/fixtures";

const session = makeAccountsSession;

const out = (s: ShellSession, line: string) => s.execute(line).stdout;

describe("id, groups, whoami", () => {
  it("identité du joueur et d'un autre compte", () => {
    const s = session();
    expect(out(s, "id")).toBe("uid=1000(recrue) gid=1000(recrue) groups=1000(recrue),27(sudo)\n");
    expect(out(s, "id -u; id -un; id -G; id -Gn")).toBe("1000\nrecrue\n1000 27\nrecrue sudo\n");
    expect(out(s, "id admin")).toBe("uid=1001(admin) gid=1001(admin) groups=1001(admin)\n");
    expect(s.execute("id personne")).toMatchObject({ stderr: "id: 'personne': no such user", exitCode: 1 });
    expect(out(s, "groups")).toBe("recrue sudo\n");
    expect(out(s, "groups admin")).toBe("admin : admin\n");
  });
});

describe("chmod", () => {
  it("octal, symbolique, liste de clauses ; événement perm_changed", () => {
    const s = session();
    s.execute("echo x > f");
    expect(s.execute("chmod 640 f").exitCode).toBe(0);
    expect(out(s, "stat -c %a f")).toBe("640\n");
    s.execute("chmod u+x,g-w f");
    expect(out(s, "stat -c '%a %A' f")).toBe("740 -rwxr-----\n");
    s.execute("chmod a=r,u+w f");
    expect(out(s, "stat -c %A f")).toBe("-rw-r--r--\n");
    s.execute("chmod +x f");
    expect(out(s, "stat -c %a f")).toBe("755\n");
    s.execute("chmod -x f");
    expect(out(s, "stat -c %a f")).toBe("644\n");
    s.execute("chmod 4755 f");
    expect(out(s, "ls -l f")).toBe("-rwsr-xr-x 1 recrue recrue 2 Dec 10 12:00 f\n");
    expect(s.events.all()).toContainEqual({ type: "perm_changed", host: "10.10.0.2", path: "/home/recrue/f", mode: 0o4755, owner: "recrue", group: "recrue" });
  });

  it("-R, -v ; erreurs de GNU chmod", () => {
    const s = session();
    s.execute("echo a > notes/b");
    expect(s.execute("chmod -R go-rwx notes").exitCode).toBe(0);
    expect(out(s, "stat -c '%a %n' notes notes/todo.txt notes/b")).toBe("700 notes\n600 notes/todo.txt\n600 notes/b\n");
    expect(out(s, "chmod -v 640 mission.txt")).toBe("mode of 'mission.txt' changed from 0644 (rw-r--r--) to 0640 (rw-r-----)\n");
    expect(s.execute("chmod 640 /etc/passwd")).toMatchObject({ stderr: "chmod: changing permissions of '/etc/passwd': Operation not permitted", exitCode: 1 });
    expect(s.execute("chmod 640 absent")).toMatchObject({ stderr: "chmod: cannot access 'absent': No such file or directory", exitCode: 1 });
    expect(s.execute("chmod zz f")).toMatchObject({ stderr: "chmod: invalid mode: 'zz'\nTry 'chmod --help' for more information.", exitCode: 1 });
    expect(s.execute("chmod 640")).toMatchObject({ stderr: "chmod: missing operand after '640'\nTry 'chmod --help' for more information.", exitCode: 1 });
    expect(s.execute("chmod")).toMatchObject({ stderr: "chmod: missing operand\nTry 'chmod --help' for more information.", exitCode: 1 });
  });
});

describe("chown, chgrp, umask", () => {
  it("chown : réservé à root ; chgrp vers un de ses groupes", () => {
    const s = session();
    expect(s.execute("chown recrue:recrue /etc/passwd")).toMatchObject({ stderr: "chown: changing ownership of '/etc/passwd': Operation not permitted", exitCode: 1 });
    expect(s.execute("chown admin mission.txt")).toMatchObject({ stderr: "chown: changing ownership of 'mission.txt': Operation not permitted", exitCode: 1 });
    expect(s.execute("chown personne mission.txt")).toMatchObject({ stderr: "chown: invalid user: 'personne'", exitCode: 1 });
    expect(s.execute("chown recrue:zz mission.txt")).toMatchObject({ stderr: "chown: invalid group: 'recrue:zz'", exitCode: 1 });
    expect(s.execute("chgrp sudo mission.txt").exitCode).toBe(0);
    expect(out(s, "stat -c '%U:%G' mission.txt")).toBe("recrue:sudo\n");
    expect(s.execute("chgrp admin mission.txt")).toMatchObject({ stderr: "chgrp: changing group of 'mission.txt': Operation not permitted", exitCode: 1 });
    expect(s.execute("chgrp zz mission.txt")).toMatchObject({ stderr: "chgrp: invalid group: 'zz'", exitCode: 1 });
  });

  it("umask : affichage, changement, effet sur les fichiers créés", () => {
    const s = session();
    expect(out(s, "umask; umask -S")).toBe("0022\nu=rwx,g=rx,o=rx\n");
    s.execute("umask 077");
    s.execute("echo x > prive.txt");
    expect(out(s, "stat -c %a prive.txt")).toBe("600\n");
    expect(s.execute("umask 999")).toMatchObject({ stderr: "bash: umask: 999: octal number out of range", exitCode: 1 });
    s.execute("umask u=rwx,g=rx,o=");
    expect(out(s, "umask")).toBe("0027\n");
  });
});

describe("stat", () => {
  it("sortie de GNU stat", () => {
    const s = session();
    const ino = s.currentHost.vfs.stat("/srv/f")!.ino;
    expect(out(s, "stat /srv/f")).toBe(
      [
        "  File: /srv/f",
        "  Size: 1234      \tBlocks: 8          IO Block: 4096   regular file",
        `Device: 8,1\tInode: ${String(ino).padEnd(11)} Links: 1`,
        "Access: (0644/-rw-r--r--)  Uid: (    0/    root)   Gid: (    0/    root)",
        "Access: 2026-12-10 12:00:00.000000000 +0000",
        "Modify: 2026-12-10 12:00:00.000000000 +0000",
        "Change: 2026-12-10 12:00:00.000000000 +0000",
        " Birth: -",
        "",
      ].join("\n"),
    );
    expect(out(s, "stat /dev/null")).toContain("Links: 1     Device type: 1,3\n");
    expect(out(s, "stat /dev/null")).toContain("character special file");
    expect(s.execute("stat absent")).toMatchObject({ stderr: "stat: cannot statx 'absent': No such file or directory", exitCode: 1 });
    expect(s.execute("stat /srv/prive/f")).toMatchObject({ stderr: "stat: cannot statx '/srv/prive/f': Permission denied", exitCode: 1 });
  });
});

describe("su", () => {
  it("mot de passe correct : nouvel utilisateur, exit revient ; mot de passe faux : Authentication failure", () => {
    const s = session();
    expect(s.execute("su admin").stdout).toBe("");
    expect(s.prompt()).toBe("Password: ");
    expect(s.inputMasked()).toBe(true);
    expect(s.execute("mauvais")).toMatchObject({ stderr: "su: Authentication failure", exitCode: 1 });
    expect(s.prompt()).toBe("recrue@kali:~$ ");
    s.execute("su admin");
    expect(s.execute("Adm1n-pw").exitCode).toBe(0);
    expect(out(s, "whoami")).toBe("admin\n");
    expect(out(s, "pwd")).toBe("/home/recrue\n");
    expect(out(s, "cat /srv/partage/secret.txt")).toBe("motif confidentiel\n");
    expect(s.events.all()).toContainEqual({ type: "user_switched", host: "10.10.0.2", from: "recrue", to: "admin", via: "su" });
    expect(s.execute("exit").stdout).toBe("exit\n");
    expect(out(s, "whoami")).toBe("recrue\n");
  });

  it("su - : shell de connexion ; utilisateur inconnu ; root verrouillé ; ligne composée refusée", () => {
    const s = session();
    s.execute("su - admin");
    s.execute("Adm1n-pw");
    expect(s.prompt()).toBe("admin@kali:~$ ");
    expect(out(s, "pwd; echo $HOME $USER")).toBe("/home/admin\n/home/admin admin\n");
    s.execute("exit");
    expect(s.execute("su personne")).toMatchObject({
      stderr: "su: user personne does not exist or the user entry does not contain all the required fields",
      exitCode: 1,
    });
    s.execute("su");
    expect(s.execute("recrue")).toMatchObject({ stderr: "su: Authentication failure" });
    expect(s.execute("echo a; su admin").stderr).toContain("(CyberLab) tape « su » seule sur sa ligne");
    expect(s.inMode()).toBe(false);
  });
});

describe("sudo", () => {
  it("sudo -l : règles de /etc/sudoers, comme sudo", () => {
    const s = session();
    expect(s.execute("sudo -l").stdout).toBe("");
    expect(s.prompt()).toBe("[sudo] password for recrue: ");
    expect(s.execute("recrue").stdout).toBe(
      [
        "Matching Defaults entries for recrue on kali:",
        "    env_reset, mail_badpass, secure_path=/usr/local/sbin\\:/usr/local/bin\\:/usr/sbin\\:/usr/bin\\:/sbin\\:/bin, use_pty",
        "",
        "User recrue may run the following commands on kali:",
        "    (ALL : ALL) ALL",
        "",
      ].join("\n"),
    );
  });

  it("sudo cat /etc/shadow : mot de passe demandé, puis retenu ; 3 échecs", () => {
    const s = session();
    expect(s.execute("cat /etc/shadow")).toMatchObject({ stderr: "cat: /etc/shadow: Permission denied", exitCode: 1 });
    s.execute("sudo cat /etc/shadow");
    expect(s.execute("faux")).toMatchObject({ stderr: "Sorry, try again." });
    const r = s.execute("recrue");
    expect(r.stdout).toMatch(/^root:\*:/);
    expect(r.exitCode).toBe(0);
    expect(s.events.all()).toContainEqual({ type: "user_switched", host: "10.10.0.2", from: "recrue", to: "root", via: "sudo" });
    expect(s.events.all()).toContainEqual({ type: "file_read", host: "10.10.0.2", path: "/etc/shadow" });
    // Authentification retenue : sudo marche alors dans une ligne composée.
    expect(out(s, "sudo whoami && sudo id -u")).toBe("root\n0\n");
    expect(out(s, "whoami")).toBe("recrue\n");
    s.execute("sudo -k");
    expect(s.execute("sudo whoami; echo fin").stderr).toContain("(CyberLab) tape « sudo » seule sur sa ligne");
    s.execute("sudo whoami");
    s.execute("a");
    s.execute("b");
    expect(s.execute("c")).toMatchObject({ stderr: "sudo: 3 incorrect password attempts", exitCode: 1 });
    expect(s.inMode()).toBe(false);
  });

  it("hors de sudoers, commande interdite, commande inconnue, -u", () => {
    const s = session();
    s.execute("su admin");
    s.execute("Adm1n-pw");
    s.execute("sudo id");
    expect(s.execute("Adm1n-pw")).toMatchObject({ stderr: "admin is not in the sudoers file.", exitCode: 1 });
    s.execute("sudo -l");
    expect(s.execute("Adm1n-pw").stderr).toBe("Sorry, user admin may not run sudo on kali.");
    s.execute("exit");
    s.execute("sudo cd /root");
    expect(s.execute("recrue").stderr).toBe("sudo: cd: command not found");
    expect(out(s, "sudo -u admin whoami")).toBe("admin\n");
    expect(s.execute("sudo -u personne id").stderr).toBe("sudo: unknown user personne");
  });

  it("règle NOPASSWD : sans mot de passe, partout (liste, boucle, tube) ; sudo -l la montre", () => {
    const s = session("recrue ALL=(root) NOPASSWD: /usr/bin/cat, /bin/head\n");
    expect(out(s, "sudo cat /etc/shadow | head -n 1")).toMatch(/^root:\*:/);
    expect(out(s, "for f in /srv/partage/secret.txt; do sudo head -n 1 $f; done; echo ok")).toBe("motif confidentiel\nok\n");
    expect(out(s, "sudo -l")).toBe("User recrue may run the following commands on kali:\n    (root) NOPASSWD: /usr/bin/cat, /bin/head\n");
    expect(s.execute("sudo id; echo fin").stderr).toContain("(CyberLab) tape « sudo » seule sur sa ligne");
    s.execute("sudo id");
    expect(s.execute("recrue").stderr).toBe("Sorry, user recrue is not allowed to execute '/usr/bin/id' as root on kali.");
  });

  it("sudo -i : shell root, exit revient", () => {
    const s = session();
    s.execute("sudo -i");
    s.execute("recrue");
    expect(s.prompt()).toBe("root@kali:~# ");
    expect(out(s, "pwd; id -u")).toBe("/root\n0\n");
    s.execute("exit");
    expect(s.prompt()).toBe("recrue@kali:~$ ");
  });
});

describe("umask dans un sous-shell", () => {
  it("un umask changé dans un maillon de tube ne sort pas du sous-shell", () => {
    const s = session();
    s.execute("umask 077 | cat");
    expect(out(s, "umask")).toBe("0022\n");
  });
});

describe("revue, tour 1", () => {
  it("chown/chgrp par un non-propriétaire : EPERM même sans changement, aucun événement, setuid gardé", () => {
    const s = session();
    s.currentHost.vfs.mkdirp("/usr/bin");
    s.currentHost.vfs.write("/usr/bin/passwd", "elf");
    s.currentHost.vfs.chmod("/usr/bin/passwd", 0o4755);
    expect(s.execute("chown root /etc/passwd")).toMatchObject({ stderr: "chown: changing ownership of '/etc/passwd': Operation not permitted", exitCode: 1 });
    expect(s.execute("chgrp root /etc/passwd")).toMatchObject({ stderr: "chgrp: changing group of '/etc/passwd': Operation not permitted", exitCode: 1 });
    expect(s.execute("chown root:shadow /etc/shadow")).toMatchObject({ stderr: "chown: changing ownership of '/etc/shadow': Operation not permitted", exitCode: 1 });
    expect(s.execute("chown root /usr/bin/passwd").exitCode).toBe(1);
    expect(s.currentHost.vfs.stat("/usr/bin/passwd")?.mode).toBe(0o4755);
    expect(s.events.all().some((e) => e.type === "perm_changed")).toBe(false);
    // Le propriétaire peut, lui, rappeler son propre nom.
    expect(s.execute("chown recrue mission.txt").exitCode).toBe(0);
  });

  it("horodatage de sudo propre à chaque utilisateur : sudo imbriqué sous admin redemande le mot de passe d'admin", () => {
    const s = session("recrue ALL=(admin) ALL\nadmin ALL=(ALL:ALL) ALL\n");
    s.execute("sudo -u admin id");
    expect(s.execute("recrue").stdout).toBe("uid=1001(admin) gid=1001(admin) groups=1001(admin)\n");
    expect(s.execute("sudo -u admin sudo cat /etc/shadow").stdout).toBe("");
    expect(s.prompt()).toBe("[sudo] password for admin: ");
    expect(s.execute("recrue").stderr).toBe("Sorry, try again.");
    expect(s.execute("Adm1n-pw").stdout).toMatch(/^root:\*:/);
  });

  it("chmod : copie des droits d'une classe (g=u, u+g, o=g)", () => {
    const s = session();
    s.execute("echo x > f; chmod 640 f; chmod g=u f");
    expect(out(s, "stat -c %a f")).toBe("660\n");
    s.execute("chmod 604 f; chmod u+o,o=g f");
    expect(out(s, "stat -c %a f")).toBe("600\n");
  });

  it("umask -S avec un masque l'affiche ; exit d'un shell de connexion affiche logout", () => {
    const s = session();
    expect(out(s, "umask -S 027")).toBe("u=rwx,g=rx,o=\n");
    expect(out(s, "umask")).toBe("0027\n");
    s.execute("su - admin");
    s.execute("Adm1n-pw");
    expect(out(s, "exit")).toBe("logout\n");
    s.execute("su admin");
    s.execute("Adm1n-pw");
    expect(out(s, "exit")).toBe("exit\n");
    s.execute("sudo -i");
    s.execute("recrue");
    expect(out(s, "exit")).toBe("logout\n");
    s.execute("sudo -s");
    expect(out(s, "exit")).toBe("exit\n");
  });

  it("sudoers : @includedir, négation, listes avec espaces ; règle non simulée écartée et annoncée", () => {
    const sudoers = [
      "Defaults env_reset",
      "Defaults:recrue !lecture",
      "recrue ALL=(ALL) NOPASSWD: su",
      "recrue , admin ALL = (root) NOPASSWD: /usr/bin/id, /usr/bin/cat, !/usr/bin/cat /etc/shadow",
      "@includedir /etc/sudoers.d",
      "",
    ].join("\n");
    const s = session(sudoers);
    const vfs = s.currentHost.vfs;
    vfs.mkdirp("/etc/sudoers.d");
    vfs.write("/etc/sudoers.d/recrue", "recrue ALL=(root) NOPASSWD: /usr/bin/head\n");
    vfs.write("/etc/sudoers.d/ignore.me", "recrue ALL=(root) NOPASSWD: ALL\n");
    vfs.write("/etc/sudoers.d/vieux~", "recrue ALL=(root) NOPASSWD: ALL\n");
    const warning = [
      "sudo: (CyberLab) règle non simulée, écartée (/etc/sudoers, ligne 2 : « Defaults:recrue » non simulé)",
      "sudo: (CyberLab) règle non simulée, écartée (/etc/sudoers, ligne 3 : commande « su » (alias ou chemin relatif))",
    ].join("\n");
    expect(s.execute("sudo id")).toMatchObject({ stdout: "uid=0(root) gid=0(root) groups=0(root)\n", stderr: warning });
    expect(s.execute("sudo cat /etc/hosts 2>/dev/null; sudo cat /etc/shadow").stderr).toContain(
      "(CyberLab) tape « sudo » seule sur sa ligne",
    );
    expect(out(s, "sudo head -n 1 /etc/shadow 2>/dev/null")).toMatch(/^root:\*:/);
    expect(out(s, "sudo -l 2>/dev/null")).toBe(
      [
        "Matching Defaults entries for recrue on kali:",
        "    env_reset",
        "",
        "User recrue may run the following commands on kali:",
        "    (root) NOPASSWD: /usr/bin/id, /usr/bin/cat, !/usr/bin/cat /etc/shadow",
        "    (root) NOPASSWD: /usr/bin/head",
        "",
      ].join("\n"),
    );
  });

  it("P7-R5 : une restriction non simulée sur une autre ligne refuse sudo (jamais d'autorisation élargie)", () => {
    const refused = (line: number, reason: string) =>
      `sudo: (CyberLab) règle non simulée (/etc/sudoers, ligne ${line} : ${reason}) : sudo refusé par prudence`;
    // Alias de commandes nié.
    const alias = session("Cmnd_Alias SHELLS = /bin/bash\nrecrue ALL=(ALL) NOPASSWD: ALL\nrecrue ALL=(ALL) NOPASSWD: !SHELLS\n");
    expect(alias.execute("sudo su")).toMatchObject({ stdout: "", stderr: refused(3, "commande « !SHELLS » (alias ou chemin relatif)"), exitCode: 1 });
    expect(alias.execute("sudo -l").stderr).toBe(refused(3, "commande « !SHELLS » (alias ou chemin relatif)"));
    expect(alias.prompt()).toBe("recrue@kali:~$ ");
    // Commande relative niée.
    const relative = session("recrue ALL=(ALL) NOPASSWD: ALL\nrecrue ALL=(ALL) NOPASSWD: !su\n");
    expect(relative.execute("sudo su")).toMatchObject({ stderr: refused(2, "commande « !su » (alias ou chemin relatif)"), exitCode: 1 });
    expect(relative.execute("sudo id").exitCode).toBe(1);
    // La restriction ne vise que recrue : admin garde sa règle.
    const other = session("recrue ALL=(ALL) NOPASSWD: !su\nadmin ALL=(ALL) NOPASSWD: /usr/bin/id\n");
    other.execute("su admin");
    other.execute("Adm1n-pw");
    expect(other.execute("sudo id").stdout).toBe("uid=0(root) gid=0(root) groups=0(root)\n");
    // Règle pour un uid (#1000) avec une négation : refus pour cet uid seulement ; ligne illisible : refus pour tous.
    const uid = session("#1000 ALL=(ALL) NOPASSWD: ALL, !/usr/bin/su\nrecrue ALL=(ALL) NOPASSWD: ALL\n");
    expect(uid.execute("sudo id").stderr).toBe(refused(1, "nom « #1000 »"));
    const garbled = session("%sudo ALL=(ALL:ALL) ALL\nn'importe quoi\n");
    expect(garbled.execute("sudo id").stderr).toBe(refused(2, "syntaxe non reconnue"));
  });
});

describe("sudo : changement d'identité seulement quand la commande démarre", () => {
  const switches = (s: ShellSession) => s.events.all().filter((e) => e.type === "user_switched");
  const NOPASSWD = "recrue ALL=(ALL:ALL) NOPASSWD: ALL\n";

  it("un shell refusé hors d'une ligne seule (sudo su; …, sudo -u admin sudo -i) ne journalise aucun changement", () => {
    const s = session(NOPASSWD);
    expect(s.execute("sudo su; whoami")).toMatchObject({ stdout: "recrue\n", stderr: expect.stringContaining("(CyberLab) tape « su » seule sur sa ligne") });
    expect(s.execute("echo a; sudo -u admin sudo -i").stderr).toContain("(CyberLab) tape « sudo » seule sur sa ligne");
    expect(s.execute("true && sudo ssh admin@10.10.0.10").stderr).toContain("(CyberLab) tape « ssh » seule sur sa ligne");
    expect(switches(s)).toEqual([]);
    expect(s.prompt()).toBe("recrue@kali:~$ ");
    // Une commande qui démarre vraiment sous root, elle, change d'identité.
    expect(out(s, "sudo whoami; echo fin")).toBe("root\nfin\n");
    expect(switches(s)).toEqual([{ type: "user_switched", host: "10.10.0.2", from: "recrue", to: "root", via: "sudo" }]);
  });

  it("sudo sudo -i (même seul sur sa ligne) : refus « seul sur sa ligne », pas « not allowed to execute /bin/bash »", () => {
    const s = session(NOPASSWD);
    const r = s.execute("sudo sudo -i");
    expect(r.exitCode).toBe(1);
    expect(r.stderr).toBe("(CyberLab) tape « sudo » seule sur sa ligne, sans ;, &&, ||, | ni > : par exemple « sudo -i ».");
    expect(s.execute("sudo -u admin sudo -s").stderr).toContain("par exemple « sudo -s »");
    expect(switches(s)).toEqual([]);
    expect(s.prompt()).toBe("recrue@kali:~$ ");
    // Un script de la bibliothèque ne démarre jamais dans le moteur, même seul sur sa ligne.
    expect(s.execute("sudo python x.py").stderr).toContain("python");
    expect(s.execute("sudo node x.js").exitCode).not.toBe(0);
    expect(switches(s)).toEqual([]);
    // sudo su seul sur sa ligne reste possible : root, journalisé.
    s.execute("sudo su");
    expect(s.prompt()).toBe("root@kali:/home/recrue# ");
    expect(switches(s)[0]).toEqual({ type: "user_switched", host: "10.10.0.2", from: "recrue", to: "root", via: "sudo" });
  });
});
