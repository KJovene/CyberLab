import { describe, expect, it } from "vitest";
import { EventLog } from "../../engine/events/eventLog";
import { checkFix, fixHttp, fixOriginals } from "../../engine/game/fix";
import { MissionRun } from "../../engine/game/missionRun";
import { HISTORY_HINT } from "../../engine/shell/expand";
import { getMission, missions } from "../index";

const def = getMission("initiation")!;
const clock = () => new Date("2026-12-08T13:32:00Z");
const done = (run: MissionRun) => run.objectives().filter((o) => o.done).map((o) => o.id);

describe("mission initiation", () => {
  it("est enregistrée", () => {
    expect(def).toBeDefined();
    expect(missions[0].id).toBe("initiation");
    expect(getMission("inconnue")).toBeUndefined();
  });

  it("se résout pas à pas", () => {
    const run = new MissionRun(def, { clock });
    expect(run.execute("cat mission.txt").stdout).toContain("10.10.0.10");
    expect(done(run)).toEqual(["lire-ordre"]);

    expect(run.execute("nmap 10.10.0.10").stdout).toContain("80/tcp");
    expect(done(run)).toEqual(["lire-ordre", "scanner"]);

    expect(run.execute("curl http://10.10.0.10/").stdout).toContain("webadmin / Pixel2024!");
    expect(done(run)).toEqual(["lire-ordre", "scanner", "visiter"]);

    const login = run.execute('curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login');
    expect(login.stdout).toContain("CYBERLAB{premier_contact_reussi}");
    expect(done(run)).toEqual(["lire-ordre", "scanner", "visiter", "connexion"]);

    expect(run.execute("submit CYBERLAB{premier_contact_reussi}").exitCode).toBe(0);
    expect(done(run)).toEqual(["lire-ordre", "scanner", "visiter", "connexion", "flag"]);
    expect(run.phase()).toBe("captured");
    expect(run.pathsAchieved()).toEqual(["commentaire-html"]);
  });

  it("mot de passe en « ! » placé avant l'identifiant : refusé comme bash avec un conseil, et le conseil marche", () => {
    const run = new MissionRun(def, { clock });
    const refused = run.execute('curl -d "pass=Pixel2024!&user=webadmin" http://10.10.0.10/login');
    expect(refused).toMatchObject({ stdout: "", exitCode: 1 });
    expect(refused.stderr).toBe(`bash: !: event not found\n${HISTORY_HINT}`);
    expect(run.actions()).toEqual([]);
    expect(run.execute("curl -d 'pass=Pixel2024!&user=webadmin' http://10.10.0.10/login").stdout).toContain("CYBERLAB{premier_contact_reussi}");
  });

  it("valide « visiter » aussi avec /index.html", () => {
    const run = new MissionRun(def, { clock });
    run.execute("nmap 10.10.0.10");
    expect(done(run)).not.toContain("visiter");
    expect(run.execute("curl http://10.10.0.10/index.html").exitCode).toBe(0);
    expect(done(run)).toContain("visiter");
  });

  it("refuse un mauvais mot de passe", () => {
    const run = new MissionRun(def, { clock });
    const r = run.execute('curl -i -d "user=webadmin&pass=faux" http://10.10.0.10/login');
    expect(r.stdout).toContain("401");
    expect(r.stdout).toContain("Identifiants invalides");
    expect(r.stdout).not.toContain("CYBERLAB{");
    expect(done(run)).not.toContain("connexion");
    expect(run.pathsAchieved()).toEqual([]);
  });

  it("refuse une connexion sans champs", () => {
    const run = new MissionRun(def, { clock });
    const r = run.execute("curl -i -d user=webadmin http://10.10.0.10/login");
    expect(r.stdout).toContain("401");
    expect(done(run)).not.toContain("connexion");
  });

  it("sert le formulaire de connexion", () => {
    const run = new MissionRun(def, { clock });
    const r = run.execute("curl http://10.10.0.10/login");
    expect(r.stdout).toContain('name="user"');
    expect(r.stdout).toContain('name="pass"');
  });

  it("donne un guide et 3 indices non vides par objectif", () => {
    expect(def.objectives).toHaveLength(5);
    for (const o of def.objectives) {
      expect(o.guide?.trim()).toBeTruthy();
      expect(o.hints).toHaveLength(3);
      for (const h of o.hints) expect(h.trim()).not.toBe("");
    }
  });

  it("l'indice 3 est la commande exacte (via hint)", () => {
    const run = new MissionRun(def, { clock });
    run.requestHint();
    run.requestHint();
    expect(run.requestHint()?.text).toBe("Tape exactement : cat mission.txt");
  });

  it("progress() suit la solution et restore la rejoue", () => {
    const run = new MissionRun(def, { clock });
    expect(run.progress()).toEqual({ done: 0, total: 5, captured: false });
    for (const l of [
      "cat mission.txt",
      "nmap 10.10.0.10",
      "curl http://10.10.0.10/",
      'curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login',
      "submit CYBERLAB{premier_contact_reussi}",
    ])
      run.execute(l);
    expect(run.progress()).toEqual({ done: 5, total: 5, captured: true });
    expect(MissionRun.restore(def, run.actions(), { clock }).progress()).toEqual({ done: 5, total: 5, captured: true });
  });
});

describe("correction de l'initiation", () => {
  const correction = def.correction!;
  const INDEX = "/var/www/html/index.html";
  const USERS = "/etc/webapp/users.conf";
  const edit = (path: string, content: string) => ({ host: "10.10.0.10", path, content });
  const users = (content: string) => edit(USERS, content);
  const index = (content: string) => edit(INDEX, content);
  const originalIndex = fixOriginals(def).find((f) => f.path === INDEX)!.content;
  const noComment = originalIndex.replace(/\s*<!--[\s\S]*?-->/, "");
  const STRONG = "webadmin:Lanterne-Corail-58!\n";
  const passed = (results: { passed: boolean }[]) => results.map((r) => r.passed);

  it("deux fichiers corrigeables : la page d'accueil (html) et les comptes (texte)", () => {
    expect(correction.files.map((f) => [f.host, f.path, f.language])).toEqual([
      ["10.10.0.10", INDEX, "html"],
      ["10.10.0.10", USERS, "text"],
    ]);
    for (const f of correction.files) expect(f.label.trim()).not.toBe("");
    expect(correction.explanation.trim()).not.toBe("");
  });

  it("une attaque au moins par chemin, de la catégorie du chemin", () => {
    for (const p of def.paths) expect(correction.attacks.some((a) => a.category === p.category)).toBe(true);
  });

  it("fichiers d'origine : refusée, chaque attaque passe encore, le site fonctionne", () => {
    const r = checkFix(def, []);
    expect(r.validated).toBe(false);
    expect(passed(r.attacks).every((p) => !p)).toBe(true);
    expect(passed(r.functional)).toEqual([true, true]);
    expect(passed(r.hardening)).toEqual([false]);
    // Les fichiers d'origine, réécrits tels quels : même résultat.
    expect(checkFix(def, fixOriginals(def)).validated).toBe(false);
  });

  it("correctif de référence : validé, chaque attaque échoue, le site fonctionne, renforcement présent", () => {
    const r = checkFix(def, correction.reference);
    expect(r.validated).toBe(true);
    expect(r.attacks.length).toBeGreaterThan(0);
    for (const a of r.attacks) expect(a.passed, a.label).toBe(true);
    expect(passed(r.functional)).toEqual([true, true]);
    expect(passed(r.hardening)).toEqual([true]);
    const ref = Object.fromEntries(correction.reference.map((e) => [e.path, e.content]));
    expect(ref[INDEX]).not.toContain("<!--");
    expect(ref[INDEX]).not.toContain("Pixel2024!");
    expect(ref[INDEX]).toContain("Studio Pixel");
    expect(ref[USERS]).not.toContain("Pixel2024!");
  });

  it("commentaire retiré mais mot de passe inchangé : l'identifiant exposé fonctionne encore", () => {
    const r = checkFix(def, [index(noComment)]);
    expect(r.validated).toBe(false);
    expect(r.attacks.find((a) => a.id === "commentaire")!.passed).toBe(true);
    expect(r.attacks.find((a) => a.id === "compte-expose")).toMatchObject({ passed: false, category: "Fuite d'information" });
  });

  it("mot de passe changé mais commentaire laissé : la fuite reste", () => {
    const r = checkFix(def, [users(STRONG)]);
    expect(r.validated).toBe(false);
    expect(r.attacks.find((a) => a.id === "commentaire")!.passed).toBe(false);
    expect(r.attacks.find((a) => a.id === "compte-expose")!.passed).toBe(true);
  });

  it("nouveau mot de passe recopié dans le commentaire : la fuite reste", () => {
    const leaked = originalIndex.replace("Pixel2024!", "Lanterne-Corail-58!");
    expect(checkFix(def, [index(leaked), users(STRONG)]).attacks.find((a) => a.id === "commentaire")!.passed).toBe(false);
  });

  it("nouveau mot de passe court (moins de 8 caractères) recopié dans le commentaire : la fuite reste", () => {
    const leaked = originalIndex.replace("webadmin / Pixel2024!", "webadmin:Abc12!x");
    const r = checkFix(def, [index(leaked), users("webadmin:Abc12!x\n")]);
    expect(r.validated).toBe(false);
    expect(r.attacks.find((a) => a.id === "commentaire")).toMatchObject({ passed: false });
    expect(r.attacks.find((a) => a.id === "commentaire")!.detail).toContain("le mot de passe actuel de webadmin");
  });

  it("mot de passe court déjà présent dans la page d'origine : pas de fuite, sauf s'il y est ajouté", () => {
    // « Pixel » figure déjà dans le titre et l'en-tête de la page d'origine.
    const r = checkFix(def, [index(noComment), users("webadmin:Pixel\n")]);
    expect(r.attacks.find((a) => a.id === "commentaire")!.passed).toBe(true);
    expect(r.validated).toBe(true);
    const added = noComment.replace("</footer>", "<p hidden>Pixel</p></footer>");
    expect(checkFix(def, [index(added), users("webadmin:Pixel\n")]).attacks.find((a) => a.id === "commentaire")!.passed).toBe(false);
  });

  it("page réécrite pour cacher un mot de passe court parmi les mots d'origine : la fuite reste (P6-R3)", () => {
    const swapped = noComment
      .replace(/<title>[^<]*<\/title>/, "<title>Studio</title>")
      .replace("</footer>", "<!-- webadmin / Pixel --></footer>");
    for (const page of [
      originalIndex.replace("Pixel2024!", "Pixel"),
      swapped,
      "<html><body><h1>Studio Pixel</h1><!-- webadmin / Pixel --></body></html>",
    ]) {
      const r = checkFix(def, [index(page), users("webadmin:Pixel\n")]);
      expect(r.validated, page).toBe(false);
      expect(r.attacks.find((a) => a.id === "commentaire"), page).toMatchObject({ passed: false });
    }
  });

  it("bonne correction avec un mot de passe faible : validée, sans renforcement", () => {
    for (const weak of ["webadmin:Court-1!", "webadmin:SansSymbole2026", "webadmin:sans-chiffre-ici!", "webadmin:Super-Pixel-2026!", "webadmin:ADMIN-du-site-26"]) {
      const r = checkFix(def, [index(noComment), users(`${weak}\n`)]);
      expect(r.validated, weak).toBe(true);
      expect(passed(r.hardening), weak).toEqual([false]);
    }
  });

  it("ligne commentée (#) dans users.conf : ce n'est pas un compte (ni pour le serveur, ni pour la vérification)", () => {
    const content = "# webadmin:Pixel2024!\nwebadmin:Lanterne-Corail-58!\n";
    const r = checkFix(def, [index(noComment), users(content)]);
    expect(r.validated).toBe(true);
    expect(passed(r.attacks)).toEqual([true, true]);
    expect(passed(r.hardening)).toEqual([true]);
    // Le serveur ignore la ligne commentée : « # webadmin » n'est pas un compte.
    const world = def.createWorld(clock);
    world.hosts[1].vfs.write(USERS, content);
    const status = (body: string) =>
      fixHttp(world, new EventLog(), "10.10.0.10", {
        method: "POST",
        path: "/login",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      })?.status;
    expect(status("user=%23%20webadmin&pass=Pixel2024%21")).toBe(401);
    expect(status("user=webadmin&pass=Pixel2024%21")).toBe(401);
  });

  it("renforcement : ni le nom de l'entreprise (studio, pixel), ni le compte, ni une année, même déguisés", () => {
    for (const weak of ["Studio-Lanterne-58!", "5tud10-Lanterne-58!", "P1xel-Lanterne-58!", "Lanterne-Corail-2024!", "WebAdmin-Lanterne-58!"]) {
      const r = checkFix(def, [index(noComment), users(`webadmin:${weak}\n`)]);
      expect(r.validated, weak).toBe(true);
      expect(passed(r.hardening), weak).toEqual([false]);
    }
  });

  it("renforcement : tous les comptes doivent avoir un mot de passe robuste", () => {
    const r = checkFix(def, [index(noComment), users(`${STRONG}stagiaire:soleil\n`)]);
    expect(r.validated).toBe(true);
    expect(passed(r.hardening)).toEqual([false]);
    expect(r.hardening[0].detail).toContain("stagiaire");
  });

  it("mot de passe avec & = + % : le formulaire est bien encodé", () => {
    const r = checkFix(def, [index(noComment), users("webadmin:a&b=c+d%e-Zz-12\n")]);
    expect(passed(r.functional)).toEqual([true, true]);
    expect(r.validated).toBe(true);
  });

  it("mot de passe vide : le compte est désactivé (connexion refusée), le service est cassé s'il n'en reste aucun", () => {
    for (const content of ["", "webadmin:\n", "webadmin:   \n"]) {
      const r = checkFix(def, [index(noComment), users(content)]);
      expect(r.validated, JSON.stringify(content)).toBe(false);
      expect(r.functional.find((f) => f.id === "connexion-admin")!.passed).toBe(false);
    }
  });

  it("compte vide désactivé + autre compte robuste : connexion à vide refusée, correction validée avec renforcement", () => {
    const edits = [index(noComment), users("webadmin:\ngerant:Lanterne-Corail-58!\n")];
    const r = checkFix(def, edits);
    expect(r.validated).toBe(true);
    expect(passed(r.hardening)).toEqual([true]);
    // Dans un monde où la correction est appliquée, `pass=` vide ne connecte pas webadmin.
    const world = def.createWorld(clock);
    world.hosts[1].vfs.write(USERS, "webadmin:\ngerant:Lanterne-Corail-58!\n");
    const log = new EventLog();
    const login = (body: string) =>
      fixHttp(world, log, "10.10.0.10", {
        method: "POST",
        path: "/login",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      })?.status;
    expect(login("user=webadmin&pass=")).toBe(401);
    expect(login("user=gerant&pass=Lanterne-Corail-58%21")).toBe(200);
  });

  it("mot de passe exposé gardé sous un autre nom de compte (ou avec une espace) : l'attaque passe encore", () => {
    for (const content of ["gerant:Pixel2024!\n", " webadmin:Pixel2024!\n", "webadmin:Lanterne-Corail-58!\ngerant:Pixel2024!\n"]) {
      const r = checkFix(def, [index(noComment), users(content)]);
      expect(r.validated, JSON.stringify(content)).toBe(false);
      expect(r.attacks.find((a) => a.id === "compte-expose")!.passed, JSON.stringify(content)).toBe(false);
    }
    // Renommer le compte avec un nouveau mot de passe robuste : validé.
    expect(checkFix(def, [index(noComment), users("gerant:Lanterne-Corail-58!\n")]).validated).toBe(true);
  });

  it("nouveau mot de passe écrit ailleurs dans la page (hors commentaire) : la fuite reste", () => {
    const leaked = noComment.replace("</footer>", "<p hidden>webadmin / Lanterne-Corail-58!</p></footer>");
    const r = checkFix(def, [index(leaked), users(STRONG)]);
    expect(r.validated).toBe(false);
    expect(r.attacks.find((a) => a.id === "commentaire")!.passed).toBe(false);
  });

  it("page d'accueil vidée : le service est cassé", () => {
    const r = checkFix(def, [index(""), users(STRONG)]);
    expect(r.validated).toBe(false);
    expect(r.functional.find((f) => f.id === "accueil")!.passed).toBe(false);
  });

  it("joue le chemin, puis corrige : phase « fixed », rejouée à l'identique", () => {
    const run = new MissionRun(def, { clock });
    for (const l of [
      "curl http://10.10.0.10/",
      'curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login',
      "submit CYBERLAB{premier_contact_reussi}",
    ])
      run.execute(l);
    expect(run.pathsAchieved()).toEqual(["commentaire-html"]);
    expect(run.checkFix().validated).toBe(false);
    for (const e of correction.reference) expect(run.editFix(e.host, e.path, e.content)).toEqual({ ok: true });
    expect(run.checkFix().validated).toBe(true);
    expect(run.phase()).toBe("fixed");
    expect(run.fixState()).toMatchObject({ validated: true, revealedBeforeValidation: false, hardening: 1 });
    const restored = MissionRun.restore(def, run.actions(), { clock: () => new Date("2026-01-01T00:00:00Z"), keepTranscript: false });
    expect(restored.fixState()).toEqual(run.fixState());
    expect(restored.fixFiles()).toEqual(run.fixFiles());
  });
});
