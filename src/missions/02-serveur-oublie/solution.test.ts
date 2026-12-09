import { describe, expect, it } from "vitest";
import { checkFix, fixOriginals } from "../../engine/game/fix";
import { MissionRun } from "../../engine/game/missionRun";
import type { FixEdit } from "../../engine/game/missionTypes";
import { getMission, missions } from "../index";

const def = getMission("serveur-oublie")!;
const clock = () => new Date("2026-12-08T13:32:00Z");
const done = (run: MissionRun) => run.objectives().filter((o) => o.done).map((o) => o.id);
const FLAG = "CYBERLAB{cle_sous_le_paillasson}";

function play(lines: string[]): MissionRun {
  const run = new MissionRun(def, { clock });
  for (const l of lines) run.execute(l);
  return run;
}

/** Connexion FTP anonyme puis téléchargements (reste à l'invite ftp>). */
const ANON = ["ftp 10.10.3.10", "anonymous", "moi@kali"];
const GET_NOTES = "get pub/notes-migration.txt";
const GET_KEY = "get pub/old/deploy_id_ed25519";
const SSH_KEY = ["ssh -i deploy_id_ed25519 deploy@10.10.3.10", "yes"];
const SSH_PASSWORD = ["ssh deploy@10.10.3.10", "yes", "Deploy2023!"];

describe("mission 2 — le serveur oublié", () => {
  it("est enregistrée après la boulangerie, qu'elle exige", () => {
    expect(missions.map((m) => m.id)).toEqual(["initiation", "boulangerie", "serveur-oublie"]);
    expect(def).toMatchObject({ order: 2, requires: ["boulangerie"], difficulty: 2, xp: 250, domain: "reseau", scope: ["10.10.3.10"] });
    expect(def.paths.map((p) => p.id)).toEqual(["cle-ftp", "mot-de-passe-devine"]);
  });

  it("donne un guide et 3 indices non vides par objectif, le dernier étant une commande exacte", () => {
    expect(def.objectives.map((o) => o.id)).toEqual(["scanner", "ftp-anonyme", "notes", "connexion", "lire-flag", "flag"]);
    for (const o of def.objectives) {
      expect(o.guide?.trim()).toBeTruthy();
      expect(o.hints).toHaveLength(3);
      for (const h of o.hints) expect(h.trim()).not.toBe("");
      expect(o.hints[2]).toMatch(/^Tape exactement : /);
    }
  });

  it("les commandes des derniers indices, dans l'ordre, valident chaque objectif : chemin « mot de passe deviné »", () => {
    // Réponses aux questions des programmes interactifs, données par le texte de l'indice (après « — »).
    const before: Record<string, string[]> = { connexion: ["bye"] };
    const after: Record<string, string[]> = { "ftp-anonyme": ["anonymous", "anonymous"], connexion: ["yes", "Deploy2023!"] };
    const run = new MissionRun(def, { clock });
    def.objectives.forEach((o, i) => {
      const line = o.hints[2].replace(/^Tape exactement : /, "").split(" — ")[0];
      for (const l of before[o.id] ?? []) run.execute(l);
      expect(run.execute(line).exitCode, line).toBe(0);
      for (const a of after[o.id] ?? []) {
        expect(o.hints[2], a).toContain(a);
        run.execute(a);
      }
      expect(done(run), line).toEqual(def.objectives.slice(0, i + 1).map((x) => x.id));
    });
    expect(run.phase()).toBe("captured");
    expect(run.pathsAchieved()).toEqual(["mot-de-passe-devine"]);
  });

  it("chemin « clé FTP » : FTP anonyme, notes et clé téléchargées, ssh -i sans mot de passe, flag", () => {
    const run = new MissionRun(def, { clock });
    expect(run.execute("cat mission.txt").stdout).toContain("10.10.3.10");
    const scan = run.execute("nmap -sV 10.10.3.10").stdout;
    expect(scan).toMatch(/21\/tcp open +ftp +vsftpd 3\.0\.3/);
    expect(scan).toMatch(/22\/tcp open +ssh +OpenSSH 8\.2p1/);
    expect(scan).toMatch(/80\/tcp open +http +Apache httpd 2\.4\.41/);
    for (const l of ANON) run.execute(l);
    expect(run.execute("ls pub").stdout).toContain("notes-migration.txt");
    expect(run.execute(GET_NOTES).stdout).toContain("226 Transfer complete.");
    expect(run.execute("ls pub/old").stdout).toContain("deploy_id_ed25519");
    run.execute(GET_KEY);
    expect(run.execute("bye").stdout).toBe("221 Goodbye.\n");
    const notes = run.execute("cat notes-migration.txt").stdout;
    expect(notes).toContain("deploy");
    expect(notes).toContain("Deploy + l'année");
    expect(notes).not.toContain("Deploy2023!");
    expect(run.execute("cat deploy_id_ed25519").stdout).toContain("BEGIN OPENSSH PRIVATE KEY");
    run.execute(SSH_KEY[0]);
    const login = run.execute(SSH_KEY[1]);
    expect(login.stdout).toContain("Welcome to Ubuntu 20.04");
    expect(login.masked).toBeUndefined();
    expect(run.session.prompt()).toBe("deploy@srv-sauvegarde:~$ ");
    expect(run.execute("cat flag.txt").stdout).toBe(`${FLAG}\n`);
    expect(run.execute(`submit ${FLAG}`).exitCode).toBe(0);
    expect(done(run)).toEqual(def.objectives.map((o) => o.id));
    expect(run.pathsAchieved()).toEqual(["cle-ftp"]);
  });

  it("chemin « mot de passe deviné » : la règle des notes, en SSH ; l'an dernier ne marche plus", () => {
    const run = play([...ANON, GET_NOTES, "bye", "ssh deploy@srv-sauvegarde.local", "yes"]);
    expect(run.execute("Deploy2022!").stderr).toBe("Permission denied, please try again.");
    expect(run.execute("Deploy2023!").stdout).toContain("Welcome to Ubuntu");
    run.execute("cat /home/deploy/flag.txt");
    run.execute("exit");
    run.execute(`submit ${FLAG}`);
    expect(run.phase()).toBe("captured");
    expect(run.pathsAchieved()).toEqual(["mot-de-passe-devine"]);
  });

  it("chemin « mot de passe deviné » aussi par FTP : vsftpd accepte les comptes du système", () => {
    const run = play(["ftp 10.10.3.10", "deploy", "Deploy2023!"]);
    expect(run.execute("pwd").stdout).toBe("Remote directory: /home/deploy\n");
    expect(run.execute("get flag.txt").stdout).toContain("226 Transfer complete.");
    run.execute("bye");
    expect(run.execute("cat flag.txt").stdout).toBe(`${FLAG}\n`);
    run.execute(`submit ${FLAG}`);
    expect(done(run)).toEqual(["connexion", "lire-flag", "flag"]);
    expect(run.pathsAchieved()).toEqual(["mot-de-passe-devine"]);
  });

  it("chemin attribué selon la méthode acceptée par sshd, quels que soient les fichiers téléchargés", () => {
    // Clé et notes téléchargées, connexion par mot de passe : mot de passe deviné.
    expect(play([...ANON, GET_NOTES, GET_KEY, "bye", ...SSH_PASSWORD]).pathsAchieved()).toEqual(["mot-de-passe-devine"]);
    // Clé utilisée après les notes : clé FTP.
    expect(play([...ANON, GET_KEY, GET_NOTES, "bye", ...SSH_KEY]).pathsAchieved()).toEqual(["cle-ftp"]);
    // Les deux chemins dans la même partie.
    expect(play([...ANON, GET_KEY, "bye", ...SSH_KEY, "exit", "ssh deploy@10.10.3.10", "Deploy2023!"]).pathsAchieved()).toEqual([
      "cle-ftp",
      "mot-de-passe-devine",
    ]);
    // Connexions anonymes et compte sauvegarde (mot de passe jamais exposé) : aucun chemin.
    expect(play([...ANON, "bye", "ftp 10.10.3.10", "ftp", "x", "bye", "ftp 10.10.3.10", "sauvegarde", "Deploy2023!"]).pathsAchieved()).toEqual([]);
  });

  it("connexion anonyme aussi sous le nom ftp ; mauvais mot de passe de deploy refusé partout", () => {
    const run = play(["ftp 10.10.3.10", "ftp", "x"]);
    expect(done(run)).toEqual(["ftp-anonyme"]);
    run.execute("bye");
    run.execute("ftp 10.10.3.10");
    run.execute("deploy");
    expect(run.execute("deploy").stdout).toContain("530 Login incorrect.");
    run.execute("bye");
    run.execute("ssh deploy@10.10.3.10");
    run.execute("yes");
    for (const p of ["deploy", "Deploy2024!"]) run.execute(p);
    expect(run.execute("Deploy2023").stderr).toBe("deploy@10.10.3.10: Permission denied (publickey,password).");
    expect(done(run)).toEqual(["ftp-anonyme"]);
    expect(run.pathsAchieved()).toEqual([]);
  });

  it("progress() suit la solution et restore la rejoue", () => {
    const lines = ["nmap -sV 10.10.3.10", ...ANON, GET_NOTES, GET_KEY, "bye", ...SSH_KEY, "cat flag.txt", `submit ${FLAG}`];
    const run = play(lines);
    expect(run.progress()).toEqual({ done: 6, total: 6, captured: true });
    expect(MissionRun.restore(def, run.actions(), { clock }).progress()).toEqual({ done: 6, total: 6, captured: true });
  });
});

describe("correction du serveur oublié", () => {
  const correction = def.correction!;
  const T = "10.10.3.10";
  const VSFTPD = "/etc/vsftpd.conf";
  const KEYS = "/home/deploy/.ssh/authorized_keys";
  const SSHD = "/etc/ssh/sshd_config";
  const PASSWORDS = "/etc/cyberlab/passwords";
  const edit = (path: string, content: string): FixEdit => ({ host: T, path, content });
  const original = (path: string) => fixOriginals(def).find((f) => f.path === path)!.content;
  const ref = (path: string) => correction.reference.find((r) => r.path === path)!.content;
  const passed = (results: { passed: boolean }[]) => results.map((r) => r.passed);
  const result = (r: ReturnType<typeof checkFix>, id: string) => [...r.attacks, ...r.functional, ...r.hardening].find((t) => t.id === id)!;

  const [OLD_LINE, TEAM_LINE] = original(KEYS).trimEnd().split("\n");
  const OLD_BLOB = OLD_LINE.split(" ").slice(0, 2).join(" ");
  const vsftpd = (from: string, to: string) => edit(VSFTPD, original(VSFTPD).replace(from, to));
  const sshd = (extra: string) => edit(SSHD, `${extra}\n${original(SSHD)}`);
  const passwords = (deploy: string, sauvegarde = "Archives-Nas-58!rk") => edit(PASSWORDS, `deploy:${deploy}\nsauvegarde:${sauvegarde}\n`);
  /** Correction minimale valable : FTP anonyme fermé, ancienne clé retirée, mot de passe de deploy changé. */
  const MINIMAL = [vsftpd("anonymous_enable=YES", "anonymous_enable=NO"), edit(KEYS, `${TEAM_LINE}\n`), passwords("Falaise-Tram-Orbite-73!")];
  const withEdits = (...edits: FixEdit[]) => [...MINIMAL.filter((m) => !edits.some((e) => e.path === m.path)), ...edits];

  it("quatre fichiers corrigeables, sur la cible ; une attaque par chemin et une pour le FTP anonyme", () => {
    expect(correction.files.map((f) => [f.host, f.path, f.language])).toEqual([
      [T, VSFTPD, "ini"],
      [T, KEYS, "text"],
      [T, SSHD, "text"],
      [T, PASSWORDS, "text"],
    ]);
    expect(correction.attacks.map((a) => [a.id, a.category])).toEqual([
      ["ftp-anonyme", "FTP anonyme"],
      ["ancienne-cle", "Clé SSH oubliée"],
      ["mot-de-passe-devine", "Mot de passe prévisible"],
    ]);
    // authorized_keys construit avec sshPublicKey() : l'ancienne clé, puis celle de l'équipe.
    expect(OLD_LINE).toMatch(/^ssh-ed25519 AAAA\S+ deploy@ancien-serveur$/);
    expect(TEAM_LINE).toMatch(/^ssh-ed25519 AAAA\S+ equipe-it@poste-admin$/);
  });

  it("fichiers d'origine : refusée, chaque attaque passe encore, les services fonctionnent, aucun renforcement", () => {
    for (const edits of [[], fixOriginals(def)]) {
      const r = checkFix(def, edits);
      expect(r.validated).toBe(false);
      expect(passed(r.attacks)).toEqual([false, false, false]);
      expect(passed(r.functional)).toEqual([true, true]);
      expect(passed(r.hardening)).toEqual([false, false]);
    }
    const r = checkFix(def, []);
    expect(result(r, "ftp-anonyme").detail).toContain("pub/notes-migration.txt");
    expect(result(r, "ftp-anonyme").detail).toContain("pub/old/deploy_id_ed25519");
    expect(result(r, "ancienne-cle").detail).toContain("« deploy »");
    expect(result(r, "mot-de-passe-devine").detail).toBe("SSH accepte le mot de passe « Deploy2023! » pour « deploy ».");
  });

  it("correctif de référence : validé, chaque attaque échoue, les services fonctionnent, renforcements présents", () => {
    const r = checkFix(def, correction.reference);
    expect(r.validated).toBe(true);
    for (const a of r.attacks) expect(a.passed, a.label).toBe(true);
    expect(passed(r.functional)).toEqual([true, true]);
    expect(passed(r.hardening)).toEqual([true, true]);
    expect(ref(VSFTPD)).toContain("anonymous_enable=NO");
    expect(ref(VSFTPD)).toContain("local_enable=YES");
    expect(ref(KEYS)).toBe(`${TEAM_LINE}\n`);
    expect(ref(SSHD)).toMatch(/^PasswordAuthentication no$/m);
    expect(ref(SSHD)).toMatch(/^PermitRootLogin no$/m);
    expect(ref(PASSWORDS)).not.toMatch(/deploy:.*Deploy/);
    expect(ref(PASSWORDS)).toContain("sauvegarde:Archives-Nas-58!rk");
  });

  it("correction minimale : validée sans renforcement ; deploy verrouillé (mot de passe vide) : validée aussi", () => {
    const r = checkFix(def, MINIMAL);
    expect(r.validated).toBe(true);
    expect(passed(r.hardening)).toEqual([false, false]);
    expect(checkFix(def, withEdits(passwords(""))).validated).toBe(true);
    // Mais un compte verrouillé avec PermitEmptyPasswords yes s'ouvre sans mot de passe.
    const empty = checkFix(def, withEdits(passwords(""), sshd("PermitEmptyPasswords yes")));
    expect(empty.validated).toBe(false);
    expect(result(empty, "mot-de-passe-devine").detail).toBe("SSH accepte un mot de passe vide (PermitEmptyPasswords yes) pour « deploy ».");
  });

  it("FTP anonyme « fermé » en apparence : commenté, réactivé plus bas, valeur invalide, fichier supprimé, autre dossier", () => {
    const conf = original(VSFTPD);
    for (const content of [
      conf.replace("anonymous_enable=YES", "#anonymous_enable=NO"),
      conf.replace("anonymous_enable=YES", "anonymous_enable=NO") + "anonymous_enable=YES\n",
      conf.replace("anonymous_enable=YES", "anonymous_enable=NON"),
      conf.replace("anon_root=/srv/ftp", "anon_root=/"),
    ]) {
      const r = checkFix(def, withEdits(edit(VSFTPD, content)));
      expect(r.validated, content).toBe(false);
      expect(result(r, "ftp-anonyme"), content).toMatchObject({ passed: false });
      expect(result(r, "ftp-anonyme").detail).toContain("anonymous_enable=NO");
    }
    // Dossier anonyme déplacé hors de pub/ : rien de sensible, mais l'accès reste ouvert.
    const moved = checkFix(def, withEdits(vsftpd("anon_root=/srv/ftp", "anon_root=/home/sauvegarde/archives")));
    expect(result(moved, "ftp-anonyme").detail).toContain("Connexion anonyme acceptée avec le nom « anonymous » : index.txt téléchargeable.");
    // Fichier supprimé : vsftpd ouvre l'anonyme par défaut et refuse les comptes du système.
    const deleted = checkFix(def, withEdits(edit(VSFTPD, "")));
    expect(passed(deleted.attacks)).toEqual([false, true, true]);
    expect(result(deleted, "ftp-sauvegarde")).toMatchObject({ passed: false });
    expect(result(deleted, "ftp-sauvegarde").detail).toContain("530 This FTP server is anonymous only.");
    // Dossier anonyme introuvable : vsftpd coupe la connexion (l'attaque échoue), avec un conseil.
    const missing = checkFix(def, withEdits(vsftpd("anon_root=/srv/ftp", "anon_root=/srv/inexistant")));
    expect(result(missing, "ftp-anonyme")).toMatchObject({ passed: true });
    expect(result(missing, "ftp-anonyme").detail).toContain("anonymous_enable=NO est plus sûr");
  });

  it("ancienne clé toujours autorisée : autre commentaire, blancs, options, déplacée ; mots de passe désactivés n'y changent rien", () => {
    for (const keys of [
      `${OLD_BLOB} equipe-it@poste-admin\n${TEAM_LINE}\n`,
      `${TEAM_LINE}\n   ${OLD_BLOB.replace(" ", "\t ")}   \n`,
      `${TEAM_LINE}\nfrom="10.10.3.0/24",no-pty ${OLD_BLOB} ancienne\n`,
    ]) {
      const r = checkFix(def, withEdits(edit(KEYS, keys), sshd("PasswordAuthentication no")));
      expect(r.validated, keys).toBe(false);
      expect(passed(r.attacks), keys).toEqual([true, false, true]);
      expect(result(r, "ancienne-cle").detail).toContain("pas le commentaire");
    }
    // Ligne commentée : retirée pour sshd.
    expect(checkFix(def, withEdits(edit(KEYS, `# ${OLD_LINE}\n${TEAM_LINE}\n`))).validated).toBe(true);
  });

  it("mots de passe désactivés dans sshd mais mot de passe de deploy inchangé : le FTP l'accepte encore", () => {
    const r = checkFix(def, withEdits(edit(PASSWORDS, original(PASSWORDS)), sshd("PasswordAuthentication no")));
    expect(r.validated).toBe(false);
    expect(passed(r.attacks)).toEqual([true, true, false]);
    expect(result(r, "mot-de-passe-devine").detail).toContain("FTP accepte le mot de passe « Deploy2023! » pour « deploy »");
  });

  it("nouveau mot de passe de deploy encore déductible ou faible : refusée (en SSH comme en FTP)", () => {
    const cases: [string, string][] = [
      ["Deploy2024!", "SSH accepte le mot de passe « Deploy2024! »"],
      ["deploy2025", "SSH accepte le mot de passe « deploy2025 »"],
      ["Deploy2031!", "contient encore « Deploy »"],
      ["MonDEPLOY-tres-long-42!", "contient encore « Deploy »"],
      ["azerty123", "trop facile à deviner"],
      ["Soleil-Lune-Etoile", "trop facile à deviner"],
    ];
    for (const [pass, detail] of cases) {
      for (const extra of [[], [sshd("PasswordAuthentication no")]]) {
        const r = checkFix(def, withEdits(passwords(pass), ...extra));
        expect(r.validated, pass).toBe(false);
        expect(result(r, "mot-de-passe-devine").detail, pass).toContain(extra.length > 0 && detail.startsWith("SSH") ? "FTP accepte" : detail);
      }
    }
  });

  it("mot de passe exposé réutilisé sur un autre compte : refusée", () => {
    for (const users of ["deploy:Falaise-Tram-Orbite-73!\nsauvegarde:Archives-Nas-58!rk\nancien:Deploy2023!\n", "deploy:Falaise-Tram-Orbite-73!\nsauvegarde:Deploy2023!\n"]) {
      const r = checkFix(def, withEdits(edit(PASSWORDS, users)));
      expect(r.validated, users).toBe(false);
      expect(result(r, "mot-de-passe-devine").detail).toContain("Deploy2023!");
    }
  });

  it("compte FTP sauvegarde cassé : local_enable=NO, compte supprimé, verrouillé ou mot de passe changé", () => {
    for (const edits of [
      [edit(VSFTPD, original(VSFTPD).replace("anonymous_enable=YES", "anonymous_enable=NO").replace("local_enable=YES", "local_enable=NO"))],
      [edit(PASSWORDS, "deploy:Falaise-Tram-Orbite-73!\n")],
      [passwords("Falaise-Tram-Orbite-73!", "")],
      [passwords("Falaise-Tram-Orbite-73!", "Nouveau-Mot-De-Passe-9!")],
    ]) {
      const r = checkFix(def, withEdits(...edits));
      expect(r.validated, JSON.stringify(edits)).toBe(false);
      expect(passed(r.attacks)).toEqual([true, true, true]);
      expect(passed(r.functional)).toEqual([false, true]);
    }
  });

  it("SSH cassé pour l'équipe : clés refusées, authorized_keys vidé, compte deploy supprimé, toute connexion fermée", () => {
    const cases: [FixEdit[], string][] = [
      [[sshd("PubkeyAuthentication no")], "PubkeyAuthentication no"],
      [[sshd("PubkeyAuthentication no\nPasswordAuthentication no")], "PubkeyAuthentication no"],
      [[edit(KEYS, "")], "n'est plus dans authorized_keys"],
      [[edit(PASSWORDS, "sauvegarde:Archives-Nas-58!rk\n")], "n'existe plus"],
    ];
    for (const [edits, detail] of cases) {
      const r = checkFix(def, withEdits(...edits));
      expect(r.validated, detail).toBe(false);
      expect(passed(r.attacks), detail).toEqual([true, true, true]);
      expect(result(r, "ssh-equipe"), detail).toMatchObject({ passed: false });
      expect(result(r, "ssh-equipe").detail).toContain(detail);
    }
    // Directive inconnue ou valeur invalide : sshd l'ignore et reste joignable (P5-R9).
    expect(checkFix(def, withEdits(sshd("PubkeyAuthentication peut-etre\nStopSsh yes"))).validated).toBe(true);
  });

  it("renforcements : PermitRootLogin no et PasswordAuthentication no, lus comme sshd (première valeur, avant Match)", () => {
    const hardening = (...edits: FixEdit[]) => passed(checkFix(def, withEdits(...edits)).hardening);
    expect(hardening(sshd("PermitRootLogin no"))).toEqual([true, false]);
    expect(hardening(sshd("passwordauthentication = no"))).toEqual([false, true]);
    expect(hardening(sshd("PermitRootLogin prohibit-password\nPermitRootLogin no"))).toEqual([false, false]);
    expect(hardening(edit(SSHD, `${original(SSHD)}\nMatch User deploy\n  PermitRootLogin no\n`))).toEqual([false, false]);
    // Sans fichier : valeurs par défaut d'OpenSSH.
    expect(hardening(edit(SSHD, ""))).toEqual([false, false]);
    // Les renforcements seuls ne corrigent rien.
    expect(checkFix(def, correction.reference.filter((e) => e.path === SSHD)).validated).toBe(false);
  });

  it("joue un chemin, puis corrige : phase « fixed », rejouée à l'identique", () => {
    const run = play([...ANON, GET_KEY, "bye", ...SSH_KEY, "cat flag.txt", "exit", `submit ${FLAG}`]);
    expect(run.checkFix().validated).toBe(false);
    for (const e of correction.reference) expect(run.editFix(e.host, e.path, e.content)).toEqual({ ok: true });
    expect(run.checkFix().validated).toBe(true);
    expect(run.phase()).toBe("fixed");
    expect(run.fixState()).toMatchObject({ validated: true, revealedBeforeValidation: false, hardening: 2 });
    // La correction ne change pas le monde de la partie : l'ancienne clé y fonctionne encore.
    run.execute(SSH_KEY[0]);
    expect(run.session.prompt()).toBe("deploy@srv-sauvegarde:~$ ");
    const restored = MissionRun.restore(def, run.actions(), { clock: () => new Date("2026-01-01T00:00:00Z"), keepTranscript: false });
    expect(restored.fixState()).toEqual(run.fixState());
    expect(restored.fixFiles()).toEqual(run.fixFiles());
  });
});
