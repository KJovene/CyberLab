import { describe, expect, it } from "vitest";
import { FTP_NOTES, makeFtpWorld, makeSession } from "../../testing/fixtures";
import { MAX_TOTAL_SIZE } from "../../world/vfs";

const session = (conf: string | null = "anonymous_enable=YES\n") => makeSession(makeFtpWorld(conf));

/** Connexion anonyme complète. */
function anon(s = session()) {
  s.execute("ftp 10.10.0.40");
  s.execute("anonymous");
  s.execute("moi@kali");
  return s;
}

describe("ftp : connexion", () => {
  it("connexion anonyme : bannière, nom, mot de passe masqué, 230, invite ftp>", () => {
    const s = session();
    const r1 = s.execute("ftp 10.10.0.40");
    expect(r1).toMatchObject({ stdout: "Connected to 10.10.0.40.\n220 (vsFTPd 3.0.5)\n", exitCode: 0 });
    expect(r1.masked).toBeUndefined();
    expect(s.prompt()).toBe("Name (10.10.0.40:recrue): ");
    const r2 = s.execute("anonymous");
    expect(r2).toMatchObject({ stdout: "331 Please specify the password.\n", masked: true });
    expect(s.prompt()).toBe("Password: ");
    expect(s.inputMasked()).toBe(true);
    const r3 = s.execute("moi@kali");
    expect(r3.stdout).toBe("230 Login successful.\nRemote system type is UNIX.\nUsing binary mode to transfer files.\n");
    expect(r3.masked).toBeUndefined();
    expect(s.prompt()).toBe("ftp> ");
    expect(s.events.all()).toContainEqual({ type: "login_success", host: "10.10.0.40", service: "ftp", user: "anonymous" });
    expect(s.history).toEqual(["ftp 10.10.0.40"]);
  });

  it("Entrée au nom : utilisateur courant (recrue, compte local inexistant)", () => {
    const s = session();
    s.execute("ftp 10.10.0.40");
    expect(s.execute("").stdout).toBe("530 This FTP server is anonymous only.\nftp: Login failed\n");
    const t = session("anonymous_enable=NO\nlocal_enable=YES\n");
    t.execute("ftp 10.10.0.40");
    expect(t.execute("").stdout).toBe("331 Please specify the password.\n");
    expect(t.execute("pw").stdout).toBe("530 Login incorrect.\nftp: Login failed\n");
  });

  it("par nom d'hôte, le nom tapé est repris", () => {
    const s = session();
    expect(s.execute("ftp ftp01.test.local").stdout).toContain("Connected to ftp01.test.local.");
    expect(s.prompt()).toBe("Name (ftp01.test.local:recrue): ");
  });

  it("anonymous_enable=NO : refus immédiat, pas de mot de passe demandé", () => {
    const s = session("anonymous_enable=NO\n");
    s.execute("ftp 10.10.0.40");
    const r = s.execute("anonymous");
    expect(r.stdout).toBe("530 Permission denied.\nftp: Login failed\n");
    expect(s.prompt()).toBe("ftp> ");
    expect(s.events.some((e) => e.type === "login_success")).toBe(false);
    expect(s.execute("ls").stdout).toBe("530 Please login with USER and PASS.\n");
    expect(s.execute("get notes.txt").stdout).toBe("530 Please login with USER and PASS.\n");
  });

  it("compte local : refusé sans local_enable, accepté avec ; mauvais mot de passe : 530 Login incorrect.", () => {
    const off = session("anonymous_enable=NO\nlocal_enable=NO\n");
    off.execute("ftp 10.10.0.40");
    off.execute("admin");
    expect(off.execute("S3cret!").stdout).toBe("530 Login incorrect.\nftp: Login failed\n");

    const on = session("anonymous_enable=NO\nlocal_enable=YES\n");
    on.execute("ftp 10.10.0.40");
    on.execute("admin");
    expect(on.execute("faux").stdout).toBe("530 Login incorrect.\nftp: Login failed\n");
    // Nouvel essai avec `user`.
    expect(on.execute("user admin").stdout).toBe("331 Please specify the password.\n");
    expect(on.inputMasked()).toBe(true);
    expect(on.execute("S3cret!").stdout).toContain("230 Login successful.");
    expect(on.events.all()).toContainEqual({ type: "login_success", host: "10.10.0.40", service: "ftp", user: "admin" });
    expect(on.execute("pwd").stdout).toBe("Remote directory: /home/admin\n");
    // Un compte local voit tout le système de fichiers.
    expect(on.execute("cd /etc").stdout).toBe("250 Directory successfully changed.\n");
    expect(on.execute("get secret.conf").stdout).toContain("226 Transfer complete.");
  });

  it("anonymes permis mais pas de comptes locaux : « anonymous only » ; root toujours refusé", () => {
    const s = session("anonymous_enable=YES\nlocal_enable=NO\n");
    s.execute("ftp 10.10.0.40");
    expect(s.execute("admin").stdout).toBe("530 This FTP server is anonymous only.\nftp: Login failed\n");
    const r = session("local_enable=YES\n");
    r.execute("ftp 10.10.0.40");
    r.execute("root");
    expect(r.execute("toor").stdout).toBe("530 Login incorrect.\nftp: Login failed\n");
  });

  it("configuration invalide : ignorée, défauts de vsftpd (anonymes permis)", () => {
    const s = session("anonymous_enable=peut-etre\nn'importe quoi\n");
    s.execute("ftp 10.10.0.40");
    s.execute("anonymous");
    expect(s.execute("x").stdout).toContain("230 Login successful.");
  });

  it("anon_root inexistant : 500 OOPS, connexion fermée", () => {
    const s = session("anon_root=/nulle/part\n");
    s.execute("ftp 10.10.0.40");
    s.execute("ftp");
    expect(s.execute("x").stdout).toBe("500 OOPS: cannot change directory:/nulle/part\nLogin failed.\n421 Service not available, remote server has closed connection\n");
    expect(s.execute("ls").stdout).toBe("Not connected.\n");
    expect(s.execute("bye")).toMatchObject({ stdout: "" });
    expect(s.inMode()).toBe(false);
  });

  it("erreurs de connexion", () => {
    const s = session();
    expect(s.execute("ftp 10.10.0.10")).toMatchObject({ exitCode: 1, stderr: "ftp: connect: Connection refused" });
    expect(s.execute("ftp 10.10.0.10 22").stderr).toContain("(CyberLab) ce service ne répond pas comme un serveur FTP");
    expect(s.execute("ftp 10.10.0.99").stderr).toBe("ftp: connect: No route to host");
    expect(s.execute("ftp nom.inconnu").stderr).toBe("ftp: nom.inconnu: Name or service not known");
    expect(s.execute("ftp 10.10.0.40 2121").stderr).toBe("ftp: connect: Connection refused");
    expect(s.execute("ftp").stderr).toContain("usage: ftp");
    expect(s.execute("ftp -z 10.10.0.40").stderr).toContain("option '-z' non simulée");
    expect(s.execute("echo x | ftp 10.10.0.40").stderr).toContain("(CyberLab) tape « ftp » seule sur sa ligne");
    expect(s.inMode()).toBe(false);
  });
});

describe("ftp : commandes", () => {
  it("ls et dir : format vsftpd, cachés avec -a, dossier, chemin inexistant", () => {
    const s = anon();
    const out = s.execute("ls").stdout;
    expect(out).toMatch(
      /^200 PORT command successful\. Consider using PASV\.\n150 Here comes the directory listing\.\n-rw-r--r--    1 ftp      ftp           412 Dec 08 13:32 notes\.txt\ndrwxr-xr-x    2 ftp      ftp          4096 Dec 08 13:32 pub\n226 Directory send OK\.\n$/,
    );
    expect(s.execute("dir").stdout).toBe(out);
    expect(s.execute("ls -a").stdout).toContain(" .cache\n");
    expect(s.execute("ls pub").stdout).toContain("readme.txt");
    expect(s.execute("ls nope").stdout).toBe("200 PORT command successful. Consider using PASV.\n550 Failed to open file.\n");
    expect(s.execute("ls -z").stdout).toContain("option '-z' non simulée");
  });

  it("cd, pwd, et pas de sortie de anon_root", () => {
    const s = anon();
    expect(s.execute("pwd").stdout).toBe("Remote directory: /\n");
    expect(s.execute("cd pub").stdout).toBe("250 Directory successfully changed.\n");
    expect(s.execute("pwd").stdout).toBe("Remote directory: /pub\n");
    expect(s.execute("cd ../..").stdout).toBe("250 Directory successfully changed.\n");
    expect(s.execute("pwd").stdout).toBe("Remote directory: /\n");
    expect(s.execute("cd /etc").stdout).toBe("550 Failed to change directory.\n");
    expect(s.execute("cd notes.txt").stdout).toBe("550 Failed to change directory.\n");
    expect(s.execute("cd").stdout).toBe("usage: cd remote-directory\n");
    expect(s.execute("get ../../etc/secret.conf").stdout).toContain("550 Failed to open file.");
    expect(s.world.attacker.vfs.stat("/home/recrue/secret.conf")).toBeNull();
  });

  it("get : copie dans le dossier local courant, octets déterministes, file_read côté cible", () => {
    const s = session();
    s.execute("cd notes");
    anon(s);
    const r = s.execute("get notes.txt");
    expect(r.stdout).toBe(
      [
        "local: notes.txt remote: notes.txt",
        "200 PORT command successful. Consider using PASV.",
        "150 Opening BINARY mode data connection for notes.txt (412 bytes).",
        "226 Transfer complete.",
        "412 bytes received in 0.00 secs (402.3438 kB/s)",
        "",
      ].join("\n"),
    );
    expect(s.world.attacker.vfs.read("/home/recrue/notes/notes.txt")).toBe(FTP_NOTES);
    expect(s.events.all()).toContainEqual({ type: "file_read", host: "10.10.0.40", path: "/srv/ftp/notes.txt" });
    expect(s.execute("get pub/readme.txt copie.txt").stdout).toContain("local: copie.txt remote: pub/readme.txt");
    expect(s.world.attacker.vfs.read("/home/recrue/notes/copie.txt")).toBe("Bienvenue\n");
    expect(s.execute("quit").stdout).toBe("221 Goodbye.\n");
    // De retour au shell : le fichier est lisible depuis kali.
    expect(s.execute("cat notes.txt").stdout).toBe(FTP_NOTES);
  });

  it("get : écrase un fichier local existant", () => {
    const s = anon();
    s.world.attacker.vfs.write("/home/recrue/notes.txt", "ancien contenu");
    expect(s.execute("get notes.txt").stdout).toContain("226 Transfer complete.");
    expect(s.world.attacker.vfs.read("/home/recrue/notes.txt")).toBe(FTP_NOTES);
  });

  it("ls : listing tronqué à MAX_OUTPUT, ls -a montre . et ..", () => {
    const s = anon();
    expect(s.execute("ls -a").stdout).toMatch(/drwxr-xr-x    2 ftp      ftp          4096 Dec 08 13:32 \.\n.*\.\.\n/);
    const big = s.world.hosts[2].vfs;
    big.mkdirp("/srv/ftp/gros");
    // Beaucoup d'entrées (fichiers vides, noms longs : un hôte a au plus MAX_NODES nœuds).
    for (let i = 0; i < 9900; i++) big.write(`/srv/ftp/gros/${"f".repeat(120)}${String(i).padStart(6, "0")}`, "");
    const out = s.execute("ls gros").stdout;
    expect(out.length).toBeLessThan(1024 * 1024 + 4096);
    expect(out.split("\n").length).toBeGreaterThan(5000);
    expect(out).toContain("sortie tronquée");
  });

  it("get : fichier inexistant, dossier, sans argument", () => {
    const s = anon();
    expect(s.execute("get nope").stdout).toBe("local: nope remote: nope\n200 PORT command successful. Consider using PASV.\n550 Failed to open file.\n");
    expect(s.execute("get pub").stdout).toContain("550 Failed to open file.");
    expect(s.execute("get").stdout).toBe("usage: get remote-file [ local-file ]\n");
    expect(s.events.some((e) => e.type === "file_read")).toBe(false);
  });

  it("get : disque local plein → erreur « No space left on device », pas de 226", () => {
    const s = anon();
    const vfs = s.world.attacker.vfs;
    // Remplit jusqu'au dernier octet : blocs de 256 Kio, puis de 1 Kio, puis d'un octet.
    for (const size of [256 * 1024, 1024, 1]) {
      for (let i = 0; i < MAX_TOTAL_SIZE; i++) {
        try {
          vfs.write(`/tmp/plein${size}-${i}`, "x".repeat(size));
        } catch {
          break;
        }
      }
    }
    const r = s.execute("get notes.txt");
    expect(r.stdout).toContain("local: notes.txt: No space left on device\n");
    expect(r.stdout).not.toContain("226");
    expect(vfs.stat("/home/recrue/notes.txt")).toBeNull();
  });

  it("get : destination locale invalide", () => {
    const s = anon();
    expect(s.execute("get notes.txt /nulle/part/x").stdout).toContain("local: /nulle/part/x: No such file or directory");
    expect(s.execute("get notes.txt /home/recrue/notes").stdout).toContain("local: /home/recrue/notes: Is a directory");
  });

  it("put refusé", () => {
    const s = anon();
    expect(s.execute("put mission.txt").stdout).toBe(
      "local: mission.txt remote: mission.txt\n200 PORT command successful. Consider using PASV.\n550 Permission denied.\n",
    );
    expect(s.execute("put absent.txt").stdout).toBe("local: absent.txt: No such file or directory\n");
    expect(s.execute("put").stdout).toBe("usage: put local-file [ remote-file ]\n");
  });

  it("help, commandes inconnues et non simulées, binary", () => {
    const s = anon();
    expect(s.execute("help").stdout).toContain("Commands may be abbreviated.");
    expect(s.execute("help").stdout).toContain("(CyberLab) commandes simulées");
    expect(s.execute("blabla").stdout).toBe("?Invalid command\n");
    expect(s.execute("mkdir x").stdout).toContain("n'est pas simulée");
    expect(s.execute("binary").stdout).toBe("200 Switching to Binary mode.\n");
    expect(s.execute("").stdout).toBe("");
    expect(s.prompt()).toBe("ftp> ");
  });

  it.each(["bye", "quit", "exit"])("%s : 221 Goodbye. et retour au shell", (word) => {
    const s = anon();
    expect(s.execute(word)).toMatchObject({ stdout: "221 Goodbye.\n", exitCode: 0 });
    expect(s.inMode()).toBe(false);
    expect(s.prompt()).toBe("recrue@kali:~$ ");
  });

  it("quitter avant connexion réussie : pas de Goodbye", () => {
    const s = session("anonymous_enable=NO\n");
    s.execute("ftp 10.10.0.40");
    s.execute("anonymous");
    expect(s.execute("bye")).toMatchObject({ stdout: "" });
    expect(s.inMode()).toBe(false);
  });
});

describe("ftp : Ctrl+C", () => {
  it("pendant la connexion lancée par `ftp <hôte>` : ftp se termine", () => {
    for (const stepsBefore of [[], ["anonymous"]]) {
      const s = session();
      s.execute("ftp 10.10.0.40");
      for (const l of stepsBefore) s.execute(l);
      const r = s.interrupt();
      expect(r.masked).toBeUndefined();
      expect(s.inMode()).toBe(false);
      expect(s.prompt()).toBe("recrue@kali:~$ ");
      expect(s.events.some((e) => e.type === "login_success")).toBe(false);
    }
  });

  it("pendant une connexion lancée par `user` : retour à ftp> ; au prompt ftp> : rien", () => {
    const s = session("anonymous_enable=NO\n");
    s.execute("ftp 10.10.0.40");
    s.execute("anonymous");
    expect(s.prompt()).toBe("ftp> ");
    s.execute("user anonymous");
    s.execute("user bob");
    s.interrupt();
    expect(s.prompt()).toBe("ftp> ");
    s.execute("user admin");
    expect(s.inputMasked()).toBe(true);
    const r = s.interrupt();
    expect(r.masked).toBeUndefined();
    expect(s.prompt()).toBe("ftp> ");
    s.interrupt();
    expect(s.inMode()).toBe(true);
    s.execute("bye");
    expect(s.prompt()).toBe("recrue@kali:~$ ");
  });
});

describe("ftp : depuis une session ssh", () => {
  it("le fichier est écrit sur la machine qui lance ftp, dans son dossier courant", () => {
    const s = session();
    s.world.hosts[1].accounts.push({ user: "admin", password: "S3cret!" });
    s.world.hosts[1].vfs.mkdirp("/home/admin");
    s.execute("ssh admin@10.10.0.10");
    s.execute("yes");
    s.execute("S3cret!");
    expect(s.prompt()).toBe("admin@web01:~$ ");
    s.execute("ftp 10.10.0.40");
    expect(s.prompt()).toBe("Name (10.10.0.40:admin): ");
    s.execute("anonymous");
    s.execute("x");
    s.execute("get notes.txt");
    s.execute("bye");
    expect(s.world.hosts[1].vfs.read("/home/admin/notes.txt")).toBe(FTP_NOTES);
    expect(s.world.attacker.vfs.stat("/home/recrue/notes.txt")).toBeNull();
  });
});

describe("ftp : bannière vue par nc", () => {
  it("nc -nv sur le port 21 affiche la bannière vsftpd", () => {
    const r = session().execute("nc -nv 10.10.0.40 21");
    expect(r.stdout).toBe("220 (vsFTPd 3.0.5)\n");
    expect(r.stderr).toBe("(UNKNOWN) [10.10.0.40] 21 (ftp) open");
  });
});
