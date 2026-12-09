import { describe, expect, it } from "vitest";
import { sshPublicKey } from "../../services/ssh";
import { makeSession, makeSshWorld, TEST_PRIVATE_KEY } from "../../testing/fixtures";

const world = () => makeSshWorld(sshPublicKey(TEST_PRIVATE_KEY)!);
const session = () => makeSession(world());

/** Connexion complète à web01 en admin (première fois). */
function loginWeb01(s = session()) {
  s.execute("ssh admin@10.10.0.10");
  s.execute("yes");
  s.execute("S3cret!");
  return s;
}

describe("ssh : connexion par mot de passe", () => {
  it("première connexion : empreinte, mot de passe masqué, MOTD, invite distante, événement", () => {
    const s = session();
    const r1 = s.execute("ssh admin@10.10.0.10");
    expect(r1.stdout).toMatch(
      /^The authenticity of host '10\.10\.0\.10 \(10\.10\.0\.10\)' can't be established\.\nED25519 key fingerprint is SHA256:[A-Za-z0-9+/]{43}\.\nThis key is not known by any other names\.\n$/,
    );
    expect(r1.masked).toBeUndefined();
    expect(s.inMode()).toBe(true);
    expect(s.prompt()).toBe("Are you sure you want to continue connecting (yes/no/[fingerprint])? ");

    const r2 = s.execute("yes");
    expect(r2.stderr).toBe("Warning: Permanently added '10.10.0.10' (ED25519) to the list of known hosts.");
    expect(r2.masked).toBe(true);
    expect(s.inputMasked()).toBe(true);
    expect(s.prompt()).toBe("admin@10.10.0.10's password: ");

    const r3 = s.execute("S3cret!");
    expect(r3).toMatchObject({ exitCode: 0, stderr: "" });
    expect(r3.masked).toBeUndefined();
    expect(r3.stdout).toContain("Welcome to Ubuntu 22.04.4 LTS (GNU/Linux 5.15.0-91-generic x86_64)");
    expect(s.inMode()).toBe(false);
    expect(s.prompt()).toBe("admin@web01:~$ ");
    expect(s.currentHost.ip).toBe("10.10.0.10");
    expect(s.events.all()).toContainEqual({ type: "login_success", host: "10.10.0.10", service: "ssh", user: "admin", method: "password" });
    // Ni la réponse ni le mot de passe ne vont dans l'historique.
    expect(s.history).toEqual(["ssh admin@10.10.0.10"]);
    // known_hosts écrit chez recrue sur kali.
    expect(s.world.attacker.vfs.read("/home/recrue/.ssh/known_hosts")).toMatch(/^10\.10\.0\.10 ssh-ed25519 AAAA/);
  });

  it("hôte déjà connu : directement le mot de passe ; utilisateur courant par défaut ; -l", () => {
    const s = loginWeb01();
    s.execute("exit");
    expect(s.execute("ssh 10.10.0.10")).toMatchObject({ stdout: "", masked: true });
    expect(s.prompt()).toBe("recrue@10.10.0.10's password: ");
    s.interrupt();
    s.execute("ssh -l admin 10.10.0.10");
    expect(s.prompt()).toBe("admin@10.10.0.10's password: ");
  });

  it("par nom d'hôte : empreinte annoncée avec le nom et l'adresse", () => {
    const s = session();
    expect(s.execute("ssh admin@web01.test.local").stdout).toContain(
      "The authenticity of host 'web01.test.local (10.10.0.10)' can't be established.",
    );
    s.execute("yes");
    expect(s.prompt()).toBe("admin@web01.test.local's password: ");
  });

  it("trois échecs", () => {
    const s = session();
    s.execute("ssh admin@10.10.0.10");
    s.execute("yes");
    expect(s.execute("mauvais")).toMatchObject({ stderr: "Permission denied, please try again.", masked: true });
    expect(s.execute("")).toMatchObject({ stderr: "Permission denied, please try again.", masked: true });
    const last = s.execute("encore");
    expect(last).toMatchObject({ stderr: "admin@10.10.0.10: Permission denied (publickey,password).", exitCode: 255 });
    expect(last.masked).toBeUndefined();
    expect(s.inMode()).toBe(false);
    expect(s.prompt()).toBe("recrue@kali:~$ ");
    expect(s.events.some((e) => e.type === "login_success")).toBe(false);
  });

  it("root refusé par mot de passe avec la configuration par défaut", () => {
    const s = session();
    s.execute("ssh root@10.10.0.10");
    s.execute("yes");
    s.execute("toor");
    s.execute("toor");
    expect(s.execute("toor").stderr).toBe("root@10.10.0.10: Permission denied (publickey,password).");
  });

  it("PasswordAuthentication no : refus direct", () => {
    const s = session();
    s.execute("ssh admin@10.10.0.30");
    const r = s.execute("yes");
    expect(r.stderr).toBe(
      "Warning: Permanently added '10.10.0.30' (ED25519) to the list of known hosts.\nadmin@10.10.0.30: Permission denied (publickey).",
    );
    expect(r.exitCode).toBe(255);
    expect(s.inMode()).toBe(false);
  });

  it("refus de l'empreinte, réponse invalide puis empreinte tapée", () => {
    const s = session();
    s.execute("ssh admin@10.10.0.10");
    expect(s.execute("no")).toMatchObject({ stderr: "Host key verification failed.", exitCode: 255 });
    expect(s.inMode()).toBe(false);
    const fp = /SHA256:[A-Za-z0-9+/]{43}/.exec(s.execute("ssh admin@10.10.0.10").stdout)![0];
    expect(s.execute("peut-être").stdout).toBe("");
    expect(s.prompt()).toBe("Please type 'yes', 'no' or the fingerprint: ");
    expect(s.execute(fp).stderr).toContain("Permanently added");
    expect(s.prompt()).toBe("admin@10.10.0.10's password: ");
  });

  it("Ctrl+C pendant password: retour à recrue@kali", () => {
    const s = session();
    s.execute("ssh admin@10.10.0.10");
    s.execute("yes");
    const r = s.interrupt();
    expect(r).toMatchObject({ stdout: "", stderr: "", exitCode: 130 });
    expect(r.masked).toBeUndefined();
    expect(s.inMode()).toBe(false);
    expect(s.prompt()).toBe("recrue@kali:~$ ");
    expect(s.execute("whoami").stdout).toBe("recrue\n");
  });
});

describe("ssh : shell distant", () => {
  it("whoami, pwd, ls, cat s'exécutent sur la cible (VFS et événements de la cible)", () => {
    const s = loginWeb01();
    expect(s.execute("whoami").stdout).toBe("admin\n");
    expect(s.execute("pwd").stdout).toBe("/home/admin\n");
    expect(s.execute("ls").stdout).toBe("notes.txt\n");
    expect(s.execute("cat notes.txt").stdout).toBe("mot de passe de db01 : Db01-pass\n");
    expect(s.events.all()).toContainEqual({ type: "file_read", host: "10.10.0.10", path: "/home/admin/notes.txt" });
    expect(s.execute("cat /home/recrue/mission.txt").stderr).toBe("cat: /home/recrue/mission.txt: No such file or directory");
    s.execute("cd /etc");
    expect(s.prompt()).toBe("admin@web01:/etc$ ");
    s.execute("cat /home/admin/notes.txt > /tmp/copie");
    expect(s.world.hosts[1].vfs.read("/tmp/copie")).toContain("Db01-pass");
    expect(s.world.attacker.vfs.stat("/tmp/copie")).toBeNull();
  });

  it("exit revient sur kali avec le dossier courant d'avant ; exit sur kali ne ferme rien", () => {
    const s = session();
    s.execute("cd notes");
    loginWeb01(s);
    expect(s.execute("exit")).toMatchObject({ stdout: "logout\nConnection to 10.10.0.10 closed.\n", exitCode: 0 });
    expect(s.prompt()).toBe("recrue@kali:/home/recrue/notes$ ");
    expect(s.currentHost).toBe(s.world.attacker);
    expect(s.execute("exit")).toMatchObject({ stdout: "logout\n(CyberLab) Tu es déjà sur ta machine.\n", exitCode: 0 });
    expect(s.prompt()).toBe("recrue@kali:/home/recrue/notes$ ");
  });

  it("ssh imbriqué depuis la cible vers une autre machine, puis deux exit", () => {
    const s = loginWeb01();
    s.execute("ssh dba@10.10.0.20");
    s.execute("yes");
    // known_hosts de admin, sur web01.
    expect(s.world.hosts[1].vfs.read("/home/admin/.ssh/known_hosts")).toMatch(/^10\.10\.0\.20 /);
    expect(s.prompt()).toBe("dba@10.10.0.20's password: ");
    expect(s.execute("Db01-pass").stdout).toContain("Welcome to Ubuntu 20.04.6 LTS");
    expect(s.prompt()).toBe("dba@db01:~$ ");
    expect(s.execute("ls").stdout).toBe("backup.sql\n");
    expect(s.execute("exit").stdout).toBe("logout\nConnection to 10.10.0.20 closed.\n");
    expect(s.prompt()).toBe("admin@web01:~$ ");
    s.execute("exit");
    expect(s.prompt()).toBe("recrue@kali:~$ ");
  });

  it("Ctrl+C dans un ssh imbriqué : retour sur la cible", () => {
    const s = loginWeb01();
    s.execute("ssh dba@10.10.0.20");
    s.interrupt();
    expect(s.prompt()).toBe("admin@web01:~$ ");
    // Sans mode actif, Ctrl+C ne ferme pas la session distante.
    expect(s.interrupt()).toEqual({ stdout: "", stderr: "", exitCode: 0, clear: false });
    expect(s.prompt()).toBe("admin@web01:~$ ");
  });
});

describe("ssh -i", () => {
  it("clé présente chez l'attaquant et autorisée sur la cible : connexion sans mot de passe", () => {
    const s = session();
    s.execute("ssh -i loot/id_ed25519 deploy@10.10.0.10");
    const r = s.execute("yes");
    expect(r.stdout).toContain("Welcome to Ubuntu");
    expect(s.prompt()).toBe("deploy@web01:~$ ");
    expect(s.events.all()).toContainEqual({ type: "login_success", host: "10.10.0.10", service: "ssh", user: "deploy", method: "publickey" });
  });

  it("clé connue de l'hôte : connexion immédiate", () => {
    const s = session();
    s.execute("ssh admin@10.10.0.10");
    s.execute("yes");
    s.interrupt();
    expect(s.execute("ssh -i /home/recrue/loot/id_ed25519 deploy@10.10.0.10").stdout).toContain("Welcome to Ubuntu");
    expect(s.prompt()).toBe("deploy@web01:~$ ");
  });

  it("clé absente ou invalide : avertissement puis mot de passe", () => {
    const s = session();
    s.execute("ssh admin@10.10.0.10");
    s.execute("yes");
    s.interrupt();
    expect(s.execute("ssh -i absente admin@10.10.0.10")).toMatchObject({
      stderr: "Warning: Identity file absente not accessible: No such file or directory.",
      masked: true,
    });
    s.interrupt();
    expect(s.execute("ssh -i mission.txt admin@10.10.0.10")).toMatchObject({ stderr: 'Load key "mission.txt": invalid format', masked: true });
    s.interrupt();
    // Clé valide mais non autorisée pour admin : mot de passe demandé.
    expect(s.execute("ssh -i loot/id_ed25519 admin@10.10.0.10")).toMatchObject({ stdout: "", masked: true });
  });

  it("clé par défaut (~/.ssh/id_ed25519) essayée automatiquement", () => {
    const s = session();
    s.world.attacker.vfs.mkdirp("/home/recrue/.ssh");
    s.world.attacker.vfs.write("/home/recrue/.ssh/id_ed25519", TEST_PRIVATE_KEY);
    s.execute("ssh deploy@10.10.0.10");
    expect(s.execute("yes").stdout).toContain("Welcome");
  });
});

describe("ssh : erreurs", () => {
  it("connexion impossible", () => {
    const s = session();
    expect(s.execute("ssh admin@inconnu")).toMatchObject({
      stderr: "ssh: Could not resolve hostname inconnu: Name or service not known",
      exitCode: 255,
    });
    expect(s.execute("ssh admin@10.10.0.99").stderr).toBe("ssh: connect to host 10.10.0.99 port 22: No route to host");
    expect(s.execute("ssh -p 2222 admin@10.10.0.10").stderr).toBe("ssh: connect to host 10.10.0.10 port 2222: Connection refused");
    expect(s.execute("ssh -p 80 admin@10.10.0.10").stderr).toBe(
      "kex_exchange_identification: Connection closed by remote host\nConnection closed by 10.10.0.10 port 80",
    );
    expect(s.execute("ssh -p 99999 admin@10.10.0.10").stderr).toBe("Bad port '99999'");
    expect(s.inMode()).toBe(false);
  });

  it("sshd_config invalide : la directive est ignorée, sshd reste joignable (valeurs par défaut)", () => {
    const s = session();
    s.world.hosts[1].vfs.write("/etc/ssh/sshd_config", "PasswordAuthentication oui\nPermitRootLogin parfois\n");
    expect(s.execute("ssh admin@10.10.0.10").stdout).toContain("The authenticity of host");
    s.execute("yes");
    expect(s.prompt()).toBe("admin@10.10.0.10's password: ");
    s.execute("S3cret!");
    expect(s.prompt()).toBe("admin@web01:~$ ");
    // Cohérent avec nc : le port répond avec la bannière OpenSSH.
    s.execute("exit");
    expect(s.execute("nc -nv 10.10.0.10 22").stderr).toBe("(UNKNOWN) [10.10.0.10] 22 (ssh) open");
  });

  it("usage, option non simulée, commande distante, tube", () => {
    const s = session();
    expect(s.execute("ssh")).toMatchObject({ exitCode: 255 });
    expect(s.execute("ssh").stderr).toMatch(/^usage: ssh /);
    expect(s.execute("ssh -o StrictHostKeyChecking=no admin@10.10.0.10").stderr).toContain("option '-o' non simulée");
    expect(s.execute("ssh -i").stderr).toMatch(/^ssh: option requires an argument -- i\nusage: ssh /);
    expect(s.execute("ssh admin@10.10.0.10 whoami").stderr).toContain("(CyberLab)");
    expect(s.execute("ssh admin@10.10.0.10 | cat").stderr).toContain("(CyberLab)");
    expect(s.inMode()).toBe(false);
  });
});
