import { describe, expect, it } from "vitest";
import { MissionRun } from "../../engine/game/missionRun";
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
