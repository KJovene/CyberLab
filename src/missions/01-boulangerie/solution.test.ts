import { describe, expect, it } from "vitest";
import { checkFix, fixOriginals } from "../../engine/game/fix";
import { MissionRun } from "../../engine/game/missionRun";
import type { FixEdit } from "../../engine/game/missionTypes";
import { getMission, missions } from "../index";

const def = getMission("boulangerie")!;
const clock = () => new Date("2026-12-08T13:32:00Z");
const done = (run: MissionRun) => run.objectives().filter((o) => o.done).map((o) => o.id);
const FLAG = "CYBERLAB{fournil_grand_ouvert}";
const LOGIN = "http://10.10.1.10/gestion/connexion.php";
const login = (user: string, pass: string) => `curl -d "identifiant=${user}&motdepasse=${pass}" ${LOGIN}`;

function play(lines: string[]): MissionRun {
  const run = new MissionRun(def, { clock });
  for (const l of lines) run.execute(l);
  return run;
}

describe("mission 1 — la boulangerie en ligne", () => {
  it("est enregistrée après l'initiation, sans l'exiger (toutes les missions sont ouvertes)", () => {
    expect(missions.map((m) => m.id).slice(0, 2)).toEqual(["initiation", "boulangerie"]);
    expect(def).not.toHaveProperty("requires");
    expect(def).toMatchObject({ order: 1, difficulty: 1, xp: 150, domain: "web", scope: ["10.10.1.10"] });
  });

  it("donne un guide et 3 indices non vides par objectif, le dernier étant une commande exacte", () => {
    expect(def.objectives.map((o) => o.id)).toEqual(["scanner", "visiter", "gestion", "identifiants", "connexion", "flag"]);
    for (const o of def.objectives) {
      expect(o.guide?.trim()).toBeTruthy();
      expect(o.hints).toHaveLength(3);
      for (const h of o.hints) expect(h.trim()).not.toBe("");
      expect(o.hints[2]).toMatch(/^Tape exactement : /);
    }
  });

  it("les commandes des derniers indices, dans l'ordre, valident chaque objectif : chemin « identifiants par défaut »", () => {
    const run = new MissionRun(def, { clock });
    def.objectives.forEach((o, i) => {
      const line = o.hints[2].replace(/^Tape exactement : /, "");
      expect(run.execute(line).exitCode, line).toBe(0);
      expect(done(run), line).toEqual(def.objectives.slice(0, i + 1).map((x) => x.id));
    });
    expect(run.phase()).toBe("captured");
    expect(run.pathsAchieved()).toEqual(["identifiants-par-defaut"]);
  });

  it("chemin « identifiants par défaut » : robots.txt, formulaire, LISEZMOI.txt, admin / admin123", () => {
    const run = new MissionRun(def, { clock });
    expect(run.execute("cat mission.txt").stdout).toContain("10.10.1.10");
    expect(run.execute("nmap -sV 10.10.1.10").stdout).toContain("Apache httpd 2.4.52");
    expect(run.execute("curl http://www.boulangerie-martin.local/robots.txt").stdout).toContain("Disallow: /gestion/");
    const form = run.execute("curl http://10.10.1.10/gestion/").stdout;
    expect(form).toContain('name="motdepasse"');
    expect(form).toContain("LISEZMOI.txt");
    expect(run.execute("curl http://10.10.1.10/gestion/LISEZMOI.txt").stdout).toContain("admin / admin123");
    expect(run.execute(login("admin", "admin123")).stdout).toContain(FLAG);
    expect(run.execute(`submit ${FLAG}`).exitCode).toBe(0);
    expect(run.pathsAchieved()).toEqual(["identifiants-par-defaut"]);
  });

  it("chemin « sauvegarde exposée » : commentaire, liste Apache, site-config.bak, martin", () => {
    const run = new MissionRun(def, { clock });
    expect(run.execute("curl http://10.10.1.10/").stdout).toContain("/sauvegardes/");
    const index = run.execute("curl -i http://10.10.1.10/sauvegardes/").stdout;
    expect(index).toContain("<title>Index of /sauvegardes</title>");
    expect(index).toContain('<a href="site-config.bak">site-config.bak</a>');
    expect(run.execute("curl http://10.10.1.10/sauvegardes/site-config.bak").stdout).toContain("martin:Chouquette1987");
    expect(done(run)).toEqual(["visiter", "identifiants"]);
    expect(run.execute(login("martin", "Chouquette1987")).stdout).toContain(FLAG);
    run.execute(`submit ${FLAG}`);
    expect(run.pathsAchieved()).toEqual(["sauvegarde-exposee"]);
  });

  it("chemin attribué au dernier fichier lu qui donne le mot de passe du compte utilisé", () => {
    const backup = "curl http://10.10.1.10/sauvegardes/site-config.bak";
    const readme = "curl http://10.10.1.10/gestion/LISEZMOI.txt";
    // admin après la sauvegarde seule : la sauvegarde donnait aussi ce mot de passe.
    expect(play([backup, login("admin", "admin123")]).pathsAchieved()).toEqual(["sauvegarde-exposee"]);
    // Les deux lus, LISEZMOI en dernier : admin → identifiants par défaut ; martin → sauvegarde (seule source).
    expect(play([backup, readme, login("admin", "admin123")]).pathsAchieved()).toEqual(["identifiants-par-defaut"]);
    expect(play([backup, readme, login("martin", "Chouquette1987")]).pathsAchieved()).toEqual(["sauvegarde-exposee"]);
    expect(play([readme, backup, login("admin", "admin123")]).pathsAchieved()).toEqual(["sauvegarde-exposee"]);
    // Les deux chemins dans la même partie.
    expect(play([readme, login("admin", "admin123"), backup, login("martin", "Chouquette1987")]).pathsAchieved()).toEqual([
      "identifiants-par-defaut",
      "sauvegarde-exposee",
    ]);
    // Identifiants par défaut devinés sans rien lire ; une requête HEAD ne lit pas le fichier.
    expect(play([login("admin", "admin123")]).pathsAchieved()).toEqual(["identifiants-par-defaut"]);
    expect(play(["curl -I http://10.10.1.10/sauvegardes/site-config.bak", login("admin", "admin123")]).pathsAchieved()).toEqual([
      "identifiants-par-defaut",
    ]);
  });

  it("refuse un mauvais mot de passe ou des champs mal nommés ; /gestion sans « / » redirige", () => {
    const run = new MissionRun(def, { clock });
    const bad = run.execute(`curl -i -d "identifiant=admin&motdepasse=faux" ${LOGIN}`).stdout;
    expect(bad).toContain("401");
    expect(bad).toContain("Identifiant ou mot de passe incorrect.");
    expect(run.execute(`curl -i -d "user=admin&pass=admin123" ${LOGIN}`).stdout).toContain("401");
    expect(run.execute("curl -i http://10.10.1.10/gestion").stdout).toContain("301 Moved Permanently");
    expect(done(run)).toEqual([]);
    expect(run.pathsAchieved()).toEqual([]);
  });

  it("progress() suit la solution et restore la rejoue", () => {
    const lines = def.objectives.map((o) => o.hints[2].replace(/^Tape exactement : /, ""));
    const run = play(lines);
    expect(run.progress()).toEqual({ done: 6, total: 6, captured: true });
    expect(MissionRun.restore(def, run.actions(), { clock }).progress()).toEqual({ done: 6, total: 6, captured: true });
  });
});

describe("correction de la boulangerie", () => {
  const correction = def.correction!;
  const T = "10.10.1.10";
  const USERS = "/etc/webapp/users.conf";
  const README = "/var/www/html/gestion/LISEZMOI.txt";
  const SITE = "/etc/apache2/sites-enabled/000-default.conf";
  const BACKUP = "/var/www/html/sauvegardes/site-config.bak";
  const ROBOTS = "/var/www/html/robots.txt";
  const edit = (path: string, content: string): FixEdit => ({ host: T, path, content });
  const original = (path: string) => fixOriginals(def).find((f) => f.path === path)!.content;
  const ref = (path: string) => correction.reference.find((r) => r.path === path)!.content;
  const passed = (results: { passed: boolean }[]) => results.map((r) => r.passed);
  const result = (r: ReturnType<typeof checkFix>, id: string) =>
    [...r.attacks, ...r.functional, ...r.hardening].find((t) => t.id === id)!;

  const NEW_USERS = "martin:Velo-Lagune-Orage-29!\n";
  const NO_INDEXES = "<VirtualHost *:80>\n\tDocumentRoot /var/www/html\n\t<Directory /var/www/html/sauvegardes>\n\t\tOptions -Indexes\n\t</Directory>\n</VirtualHost>\n";
  /** Correction minimale valable : comptes, LISEZMOI et sauvegarde supprimés, liste désactivée. */
  const MINIMAL = [edit(USERS, NEW_USERS), edit(README, ""), edit(BACKUP, ""), edit(SITE, NO_INDEXES)];
  const withEdits = (...edits: FixEdit[]) => [...MINIMAL.filter((m) => !edits.some((e) => e.path === m.path)), ...edits];

  it("cinq fichiers corrigeables, sur la cible", () => {
    expect(correction.files.map((f) => [f.host, f.path, f.language])).toEqual([
      [T, USERS, "text"],
      [T, README, "text"],
      [T, SITE, "text"],
      [T, BACKUP, "ini"],
      [T, ROBOTS, "text"],
    ]);
    expect(correction.attacks.map((a) => [a.id, a.category])).toEqual([
      ["lisezmoi", "Identifiants par défaut"],
      ["mot-de-passe-installation", "Identifiants par défaut"],
      ["liste-sauvegardes", "Sauvegarde exposée"],
      ["sauvegarde", "Sauvegarde exposée"],
      ["mot-de-passe-sauvegarde", "Sauvegarde exposée"],
    ]);
  });

  it("fichiers d'origine : refusée, chaque attaque passe encore, le site fonctionne, aucun renforcement", () => {
    for (const edits of [[], fixOriginals(def)]) {
      const r = checkFix(def, edits);
      expect(r.validated).toBe(false);
      expect(passed(r.attacks)).toEqual([false, false, false, false, false]);
      expect(passed(r.functional)).toEqual([true, true]);
      expect(passed(r.hardening)).toEqual([false, false, false]);
    }
  });

  it("correctif de référence : validé, chaque attaque échoue, le site fonctionne, renforcements présents", () => {
    const r = checkFix(def, correction.reference);
    expect(r.validated).toBe(true);
    for (const a of r.attacks) expect(a.passed, a.label).toBe(true);
    expect(passed(r.functional)).toEqual([true, true]);
    expect(passed(r.hardening)).toEqual([true, true, true]);
    expect(ref(README)).toBe("");
    expect(ref(BACKUP)).toBe("");
    expect(ref(USERS)).not.toMatch(/admin123|Chouquette1987/);
    expect(ref(SITE)).toContain("Options -Indexes");
    expect(ref(ROBOTS)).not.toContain("/gestion");
  });

  it("correction minimale : validée, seul le renforcement des mots de passe (nouveau mot de passe robuste)", () => {
    const r = checkFix(def, MINIMAL);
    expect(r.validated).toBe(true);
    expect(passed(r.hardening)).toEqual([false, false, true]);
  });

  it("renforcement « mots de passe robustes » : ni la boulangerie, ni le patron, ni le compte, ni une année, même déguisés", () => {
    for (const users of [
      "martin:martin\n",
      "martin:1234\n",
      "martin:Chouquette1988\n",
      "martin:Ch0uqu3tte-Velo-Lagune!\n",
      "martin:M4rt1n-Velo-Lagune-29!\n",
      "martin:Velo-Lagune-Orage-2025!\n",
      "martin:Gestion-Velo-Lagune-29!\n",
      "martin:Boulangerie-Velo-29!\n",
      "martin:Velo-Lagune-Orage-29!\nadmin:admin-Velo-Lagune-29!\n",
    ]) {
      const r = checkFix(def, withEdits(edit(USERS, users)));
      expect(r.validated, users).toBe(true);
      expect(result(r, "mots-de-passe-robustes"), users).toMatchObject({ passed: false, category: "Mots de passe" });
    }
    expect(result(checkFix(def, withEdits(edit(USERS, "martin:1234\n"))), "mots-de-passe-robustes").detail).toBe(
      "Mot de passe de martin : moins de 12 caractères.",
    );
    // Compte désactivé (mot de passe vide) : ignoré.
    expect(result(checkFix(def, withEdits(edit(USERS, "admin:\nmartin:Velo-Lagune-Orage-29!\n"))), "mots-de-passe-robustes").passed).toBe(true);
  });

  it("mots de passe changés seulement : les fichiers exposés et la liste restent", () => {
    const r = checkFix(def, [edit(USERS, NEW_USERS)]);
    expect(r.validated).toBe(false);
    expect(passed(r.attacks)).toEqual([false, true, false, false, true]);
    expect(result(r, "lisezmoi").detail).toContain("admin123");
  });

  it("fichiers supprimés et liste désactivée, mots de passe inchangés : les identifiants exposés marchent encore", () => {
    const r = checkFix(def, withEdits(edit(USERS, original(USERS))));
    expect(r.validated).toBe(false);
    expect(passed(r.attacks)).toEqual([true, false, true, true, false]);
  });

  it("liste toujours active (section retirée : apache2.conf d'Ubuntu l'active), même sans fichier dedans", () => {
    for (const site of [original(SITE), "<VirtualHost *:80>\n\tDocumentRoot /var/www/html\n</VirtualHost>\n", ""]) {
      const r = checkFix(def, withEdits(edit(SITE, site)));
      expect(r.validated, site).toBe(false);
      expect(result(r, "liste-sauvegardes"), site).toMatchObject({ passed: false });
      expect(result(r, "liste-sauvegardes").detail).toContain("Options -Indexes");
      expect(result(r, "sauvegarde").passed).toBe(true);
    }
  });

  it("liste désactivée mais sauvegarde encore téléchargeable directement : refusée", () => {
    const r = checkFix(def, withEdits(edit(BACKUP, original(BACKUP))));
    expect(r.validated).toBe(false);
    expect(result(r, "liste-sauvegardes").passed).toBe(true);
    expect(result(r, "sauvegarde")).toMatchObject({ passed: false });
    expect(result(r, "sauvegarde").detail).toContain("/sauvegardes/site-config.bak (HTTP 200)");
  });

  it("sauvegarde gardée avec le nouveau mot de passe (ou des blancs autour) : refusée", () => {
    const leaky = "[gestion]\ncompte = martin:Velo-Lagune-Orage-29!\n";
    const r = checkFix(def, withEdits(edit(BACKUP, leaky)));
    expect(r.validated).toBe(false);
    expect(result(r, "sauvegarde").detail).toContain("le mot de passe actuel de martin");
    // Sauvegarde vidée de ses mots de passe mais conservée : plus de fuite.
    expect(checkFix(def, withEdits(edit(BACKUP, "[site]\nnom = Boulangerie Martin\n"))).validated).toBe(true);
  });

  it("secret déplacé dans un autre fichier public (robots.txt, LISEZMOI.txt) : refusée", () => {
    for (const leak of [
      edit(ROBOTS, "User-agent: *\n# martin:Velo-Lagune-Orage-29!\n"),
      edit(ROBOTS, original(BACKUP)),
      edit(README, "Nouveau mot de passe : Velo-Lagune-Orage-29!\n"),
      edit(README, original(README).replace("admin / admin123", "admin / (changé)")),
    ]) {
      const r = checkFix(def, withEdits(leak));
      const expected = leak.content.includes("changé") ? true : false;
      expect(result(r, "lisezmoi").passed, leak.content).toBe(expected);
    }
    // Un fichier de notes sans mot de passe peut rester en ligne.
    expect(checkFix(def, withEdits(edit(README, "Installation faite par Julien.\n"))).validated).toBe(true);
  });

  it("nouveau mot de passe court (moins de 8 caractères) écrit dans LISEZMOI.txt ou robots.txt : refusée", () => {
    const users = edit(USERS, "martin:Pain7!x\n");
    expect(checkFix(def, withEdits(users)).validated).toBe(true);
    for (const leak of [edit(README, "Nouveau mot de passe : Pain7!x\n"), edit(ROBOTS, `${original(ROBOTS)}# martin:Pain7!x\n`)]) {
      const r = checkFix(def, withEdits(users, leak));
      expect(r.validated, leak.content).toBe(false);
      expect(result(r, "lisezmoi"), leak.content).toMatchObject({ passed: false });
      expect(result(r, "lisezmoi").detail).toContain("le mot de passe actuel de martin");
    }
  });

  it("mot de passe court déjà présent dans le fichier d'origine : pas de fuite, sauf s'il y est ajouté", () => {
    // « Julien » figure déjà dans LISEZMOI.txt d'origine (gardé, mots de passe retirés).
    const users = edit(USERS, "martin:Julien\n");
    const kept = edit(README, original(README).replace("admin / admin123", "(changés)"));
    expect(result(checkFix(def, withEdits(users, kept)), "lisezmoi").passed).toBe(true);
    const added = edit(README, `${kept.content}Nouveau mot de passe de martin : Julien\n`);
    expect(result(checkFix(def, withEdits(users, added)), "lisezmoi").passed).toBe(false);
    // Ligne d'origine réécrite pour retirer « Julien », note du mot de passe ajoutée (P6-R3) : refusée.
    const swapped = edit(
      README,
      kept.content.replace(/Installation faite par Julien[^\n]*/, "Installation faite le 02/03/2025.") + "Mot de passe de martin : Julien\n",
    );
    const r = checkFix(def, withEdits(users, swapped));
    expect(r.validated).toBe(false);
    expect(result(r, "lisezmoi")).toMatchObject({ passed: false });
  });

  it("mots de passe exposés réutilisés sous un autre nom de compte : refusée", () => {
    for (const users of ["patron:Chouquette1987\n", "gerant:admin123\n", " martin : Chouquette1987 \n", "martin:Velo-Lagune-Orage-29!\nadmin:admin123\n"]) {
      const r = checkFix(def, withEdits(edit(USERS, users)));
      expect(r.validated, users).toBe(false);
      expect(passed(r.attacks).filter((p) => !p), users).toHaveLength(1);
    }
  });

  it("mots de passe vidés : comptes désactivés ; refusée s'il ne reste aucun compte actif", () => {
    for (const users of ["", "admin:\nmartin:\n", "# plus de comptes\n", "martin:   \n"]) {
      const r = checkFix(def, withEdits(edit(USERS, users)));
      expect(r.validated, JSON.stringify(users)).toBe(false);
      expect(result(r, "connexion-gestion"), JSON.stringify(users)).toMatchObject({ passed: false });
      for (const a of r.attacks) expect(a.passed, `${a.id} ${JSON.stringify(users)}`).toBe(true);
    }
    // admin désactivé, martin actif avec un nouveau mot de passe : validée.
    const ok = checkFix(def, withEdits(edit(USERS, "admin:\nmartin:Velo-Lagune-Orage-29!\n")));
    expect(ok.validated).toBe(true);
  });

  it("espace de gestion fermé au lieu d'être protégé : le service est cassé", () => {
    for (const block of [
      "<Directory /var/www/html/gestion>\n\tRequire all denied\n</Directory>",
      "<Location /gestion>\n\tRequire all denied\n</Location>",
    ]) {
      const r = checkFix(def, withEdits(edit(SITE, NO_INDEXES.replace("</VirtualHost>", `${block}\n</VirtualHost>`))));
      expect(r.validated, block).toBe(false);
      expect(result(r, "connexion-gestion")).toMatchObject({ passed: false });
      expect(result(r, "connexion-gestion").detail).toContain("HTTP 403");
    }
    // Site entier fermé : la page d'accueil aussi.
    const all = checkFix(def, withEdits(edit(SITE, "<Directory /var/www/html>\nRequire all denied\n</Directory>\n")));
    expect(passed(all.functional)).toEqual([false, false]);
  });

  it("alternative valable : accès au dossier des sauvegardes interdit par Apache (Require all denied)", () => {
    const deny = "<Directory /var/www/html/sauvegardes>\n\tRequire all denied\n</Directory>\n";
    const r = checkFix(def, [edit(USERS, NEW_USERS), edit(README, ""), edit(SITE, deny)]);
    expect(r.validated).toBe(true);
    expect(result(r, "sauvegarde").detail).toContain("HTTP 403");
  });

  it("renforcements : robots.txt discret, en-tête anti-clickjacking valable sur l'accueil et sur /gestion/", () => {
    const hardening = (...edits: FixEdit[]) => passed(checkFix(def, withEdits(...edits)).hardening);
    expect(hardening(edit(ROBOTS, ""))).toEqual([true, false, true]);
    expect(hardening(edit(ROBOTS, "User-agent: *\nDisallow: /GESTION/\n"))).toEqual([false, false, true]);
    const site = (extra: string) => edit(SITE, NO_INDEXES.replace("</VirtualHost>", `${extra}\n</VirtualHost>`));
    expect(hardening(site('Header set X-Frame-Options "DENY"'))).toEqual([false, true, true]);
    expect(hardening(site("Header always set x-frame-options sameorigin"))).toEqual([false, true, true]);
    expect(hardening(site("Header set Content-Security-Policy \"default-src 'self'; frame-ancestors 'none'\""))).toEqual([false, true, true]);
    expect(hardening(site('Header set Content-Security-Policy "frame-ancestors *"'))).toEqual([false, false, true]);
    expect(hardening(site('Header set X-Frame-Options "ALLOWALL"'))).toEqual([false, false, true]);
    // Seulement sur /gestion/ : l'accueil reste affichable dans un cadre.
    expect(hardening(site('<Directory /var/www/html/gestion>\nHeader set X-Frame-Options DENY\n</Directory>'))).toEqual([false, false, true]);
  });

  it("joue un chemin, puis corrige : phase « fixed », rejouée à l'identique", () => {
    const run = play([
      "curl http://10.10.1.10/gestion/LISEZMOI.txt",
      login("admin", "admin123"),
      `submit ${FLAG}`,
    ]);
    expect(run.checkFix().validated).toBe(false);
    for (const e of correction.reference) expect(run.editFix(e.host, e.path, e.content)).toEqual({ ok: true });
    expect(run.checkFix().validated).toBe(true);
    expect(run.phase()).toBe("fixed");
    expect(run.fixState()).toMatchObject({ validated: true, revealedBeforeValidation: false, hardening: 3 });
    // La correction ne change pas le monde de la partie : l'ancien identifiant y fonctionne encore.
    expect(run.execute(login("admin", "admin123")).stdout).toContain(FLAG);
    const restored = MissionRun.restore(def, run.actions(), { clock: () => new Date("2026-01-01T00:00:00Z"), keepTranscript: false });
    expect(restored.fixState()).toEqual(run.fixState());
    expect(restored.fixFiles()).toEqual(run.fixFiles());
  });
});
