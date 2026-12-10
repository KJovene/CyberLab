import { describe, expect, it } from "vitest";
import { makeAccountsSession, makeSshWorld, makeTestWorld } from "../testing/fixtures";
import { credFor, ensureAccount, entryAllows, groupName, parseSudoers, prepareWorld, runasText, userName } from "./users";

describe("comptes générés", () => {
  it("joueur recrue (uid 1000, groupe sudo) ; /etc/passwd, /etc/group, /etc/shadow, /etc/sudoers et leurs droits", () => {
    const world = makeTestWorld();
    prepareWorld(world);
    const kali = world.attacker;
    expect(credFor(kali, "recrue")).toEqual({ uid: 1000, gid: 1000, groups: [1000, 27], user: "recrue" });
    expect(credFor(kali, "root")).toEqual({ uid: 0, gid: 0, groups: [0], user: "root" });
    expect(credFor(kali, "personne")).toBeNull();
    const passwd = kali.vfs.read("/etc/passwd");
    expect(passwd.split("\n")[0]).toBe("root:x:0:0:root:/root:/bin/bash");
    expect(passwd).toContain("recrue:x:1000:1000:recrue,,,:/home/recrue:/bin/bash\n");
    expect(kali.vfs.read("/etc/group")).toContain("sudo:x:27:recrue\n");
    expect(kali.vfs.read("/etc/shadow")).toMatch(/^recrue:\$y\$j9T\$[./0-9A-Za-z]{22}\$[./0-9A-Za-z]{43}:20432:0:99999:7:::$/m);
    expect(kali.vfs.read("/etc/shadow")).not.toContain(":recrue:");
    expect(kali.vfs.stat("/etc/passwd")).toMatchObject({ owner: 0, group: 0, mode: 0o644 });
    expect(kali.vfs.stat("/etc/shadow")).toMatchObject({ owner: 0, group: 42, mode: 0o640 });
    expect(kali.vfs.stat("/etc/sudoers")).toMatchObject({ owner: 0, group: 0, mode: 0o440 });
    expect(kali.vfs.stat("/root")).toMatchObject({ kind: "dir", mode: 0o700 });
    expect(kali.vfs.stat("/tmp")?.mode).toBe(0o1777);
    expect(userName(kali, 1000)).toBe("recrue");
    expect(groupName(kali, 42)).toBe("shadow");
    expect(userName(kali, 4242)).toBe("4242");
  });

  it("dossiers personnels à leur propriétaire (0750), .ssh 0700, clés 0600 ; le reste à root", () => {
    const world = makeSshWorld("ssh-ed25519 AAAA deploy@ci");
    prepareWorld(world);
    const web01 = world.hosts[1];
    const admin = credFor(web01, "admin")!;
    const deploy = credFor(web01, "deploy")!;
    expect([admin.uid, deploy.uid]).toEqual([1000, 1001]);
    expect(web01.vfs.stat("/home/admin")).toMatchObject({ owner: admin.uid, group: admin.gid, mode: 0o750 });
    expect(web01.vfs.stat("/home/admin/notes.txt")).toMatchObject({ owner: admin.uid, mode: 0o644 });
    expect(web01.vfs.stat("/home/deploy/.ssh")).toMatchObject({ owner: deploy.uid, mode: 0o700 });
    expect(web01.vfs.stat("/home/deploy/.ssh/authorized_keys")).toMatchObject({ owner: deploy.uid, mode: 0o600 });
    expect(web01.vfs.stat("/root/flag.txt")).toMatchObject({ owner: 0, mode: 0o644 });
    expect(web01.vfs.stat("/etc/ssh/sshd_config")).toMatchObject({ owner: 0, group: 0 });
    // Clé privée du joueur.
    expect(world.attacker.vfs.stat("/home/recrue/loot/id_ed25519")).toMatchObject({ owner: 1000, mode: 0o644 });
  });

  it("compte apparu après la préparation : ajouté aux fichiers de comptes à sa première connexion", () => {
    const world = makeTestWorld();
    prepareWorld(world);
    const target = world.hosts[1];
    target.accounts.push({ user: "tardif", password: "x" });
    target.vfs.mkdirp("/home/tardif");
    const cred = ensureAccount(target, "tardif")!;
    expect(cred).toEqual({ uid: 1000, gid: 1000, groups: [1000], user: "tardif" });
    expect(target.vfs.read("/etc/passwd")).toContain("tardif:x:1000:1000:tardif,,,:/home/tardif:/bin/bash\n");
    expect(target.vfs.stat("/home/tardif")).toMatchObject({ owner: 1000, mode: 0o750 });
    expect(ensureAccount(target, "inconnu")).toBeNull();
  });
});

describe("sudoers", () => {
  const rules = parseSudoers(`# commentaire
Defaults	env_reset
Defaults	secure_path="/usr/sbin:/usr/bin"
root	ALL=(ALL:ALL) ALL
%sudo	ALL=(ALL:ALL) ALL
backup ALL=(root) NOPASSWD: /usr/bin/tar, /bin/cat /var/log/*
web ALL = /usr/bin/id, NOPASSWD: /usr/bin/whoami
@includedir /etc/sudoers.d
`);

  it("lit les Defaults et les règles (groupes, runas, NOPASSWD, listes)", () => {
    expect(rules.defaults).toEqual(["env_reset", "secure_path=/usr/sbin\\:/usr/bin"]);
    expect(rules.rules.map((r) => r.who)).toEqual([["root"], ["%sudo"], ["backup"], ["web"]]);
    const backup = rules.rules[2].entries;
    expect(backup.map((e) => [runasText(e), e.nopasswd, e.cmd])).toEqual([
      ["(root)", true, "/usr/bin/tar"],
      ["(root)", true, "/bin/cat /var/log/*"],
    ]);
    expect(runasText(rules.rules[1].entries[0])).toBe("(ALL : ALL)");
    expect(rules.rules[3].entries.map((e) => e.nopasswd)).toEqual([false, true]);
  });

  it("autorise une commande selon son chemin (/bin = /usr/bin), ses arguments et l'utilisateur cible", () => {
    const [cat] = [rules.rules[2].entries[1]];
    expect(entryAllows(cat, ["cat", "/var/log/syslog"], "root")).toBe(true);
    expect(entryAllows(cat, ["cat", "/etc/shadow"], "root")).toBe(false);
    expect(entryAllows(cat, ["cat", "/var/log/syslog"], "admin")).toBe(false);
    expect(entryAllows(rules.rules[2].entries[0], ["tar", "-czf", "x"], "root")).toBe(true);
    expect(entryAllows(rules.rules[1].entries[0], ["anything"], "admin")).toBe(true);
  });
});

describe("sudoers : règles écartées (revue Task 4)", () => {
  it("une règle écartée qui n'accorde que ALL n'est pas restrictive : annoncée, sans bloquer sudo", () => {
    const grantOnly = parseSudoers("ADMINS ALL=(ALL) ALL\n");
    expect(grantOnly.blocked).toEqual([]);
    expect(grantOnly.ignored).toEqual(["/etc/sudoers, ligne 1 : alias « ADMINS »"]);
    const nopasswd = parseSudoers("ADMINS ALL=(ALL:ALL) NOPASSWD: ALL\n");
    expect(nopasswd.blocked).toEqual([]);
    // Un alias de commandes peut cacher une négation : toujours bloquant.
    expect(parseSudoers("ADMINS ALL=(ALL) SHELLS\n").blocked).toHaveLength(1);
    expect(parseSudoers("recrue ALL=(ALL) ALL, !SHELLS\n").blocked).toHaveLength(1);
  });

  it("sudo reste possible quand une telle règle est écartée", () => {
    const s = makeAccountsSession("ADMINS ALL=(ALL) ALL\n%sudo ALL=(ALL:ALL) NOPASSWD: ALL\n");
    const r = s.execute("sudo id -u");
    expect(r.stdout).toBe("0\n");
    expect(r.stderr).toBe("sudo: (CyberLab) règle non simulée, écartée (/etc/sudoers, ligne 1 : alias « ADMINS »)");
  });
});
