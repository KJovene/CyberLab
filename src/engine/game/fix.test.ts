import { describe, expect, it } from "vitest";
import { EventLog } from "../events/eventLog";
import {
  FIX_SECRET,
  FIX_TARGET,
  GOOD_FIX,
  INDEX,
  INDEX_ORIGINAL,
  makeFixMission,
  REFERENCE_FIX,
  SITE_CONF,
  SITE_CONF_ORIGINAL,
} from "../testing/fixMission";
import { checkFix, FIX_REFUSED, fixHttp } from "./fix";
import { MissionRun, ReplayBudgetError } from "./missionRun";
import type { MissionDefinition } from "./missionTypes";
import { MAX_FIX_CONTENT_BYTES, MAX_RUN_FIX_CHARS, type RunAction } from "./runActions";

/** Date de début des parties de test (horloge simulée). */
const AT = { startedAt: new Date("2026-12-08T13:32:00Z") };

const def = makeFixMission();
const conf = (content: string) => ({ host: FIX_TARGET, path: SITE_CONF, content });
const index = (content: string) => ({ host: FIX_TARGET, path: INDEX, content });
const passed = (results: { passed: boolean }[]) => results.map((r) => r.passed);

const cmd = (line: string): RunAction => ({ type: "cmd", line });
const CAPTURE: RunAction[] = [cmd("curl http://10.10.0.10/secret.txt"), cmd(`submit ${FIX_SECRET}`)];

function captured(mission: MissionDefinition = def): MissionRun {
  return MissionRun.restore(mission, CAPTURE, AT);
}

describe("checkFix", () => {
  it("sans modification : refusée, l'attaque passe encore", () => {
    const r = checkFix(def, []);
    expect(r.validated).toBe(false);
    expect(r.attacks).toEqual([{ id: "lecture-secret", label: "Lire /secret.txt", category: "Fichier exposé", passed: false, detail: "HTTP 200" }]);
    expect(passed(r.functional)).toEqual([true]);
    expect(passed(r.hardening)).toEqual([false]);
  });

  it("correction qui vide tout : l'attaque passe et le service est cassé", () => {
    const r = checkFix(def, [conf(""), index("")]);
    expect(r.validated).toBe(false);
    expect(passed(r.attacks)).toEqual([false]);
    expect(passed(r.functional)).toEqual([false]);
  });

  it("un fichier vidé (ou blanc) est supprimé du monde de vérification ; un fichier non vide est écrit", () => {
    const probe: MissionDefinition = {
      ...def,
      correction: {
        ...def.correction!,
        functional: [
          {
            id: "absent",
            label: "index absent",
            category: "Test",
            check: (world) => ({ passed: world.hosts[1].vfs.kind(INDEX) === null, detail: String(world.hosts[1].vfs.kind("/var/www/html")) }),
          },
        ],
      },
    };
    for (const content of ["", "  \n\t\n"]) {
      expect(checkFix(probe, [index(content)]).functional[0], JSON.stringify(content)).toMatchObject({ passed: true, detail: "dir" });
    }
    expect(checkFix(probe, [index(" x ")]).functional[0].passed).toBe(false);
    // Fichier déjà absent du monde de départ et laissé vide : rien à supprimer.
    expect(checkFix(probe, [index(""), index("")]).functional[0].passed).toBe(true);
  });

  it("correction qui bloque tout : l'attaque échoue mais le fonctionnel aussi → refusée", () => {
    const r = checkFix(def, [conf("deny /\n")]);
    expect(passed(r.attacks)).toEqual([true]);
    expect(passed(r.functional)).toEqual([false]);
    expect(r.validated).toBe(false);
  });

  it("bonne correction : validée, sans renforcement", () => {
    const r = checkFix(def, [conf(GOOD_FIX)]);
    expect(r).toMatchObject({ validated: true });
    expect(r.attacks[0]).toMatchObject({ passed: true, detail: "HTTP 403" });
    expect(passed(r.hardening)).toEqual([false]);
  });

  it("correctif de référence : validé, renforcement présent", () => {
    const r = checkFix(def, def.correction!.reference);
    expect(r.validated).toBe(true);
    expect(passed(r.hardening)).toEqual([true]);
  });

  it("un fichier hors de la liste (ou un hôte inconnu) est ignoré ; la dernière version d'un fichier compte", () => {
    const outside = checkFix(def, [
      { host: FIX_TARGET, path: "/var/www/html/secret.txt", content: "" },
      { host: "10.10.0.99", path: SITE_CONF, content: GOOD_FIX },
    ]);
    expect(outside.validated).toBe(false);
    expect(checkFix(def, [conf(GOOD_FIX), conf("")]).validated).toBe(false);
    expect(checkFix(def, [conf(""), conf(GOOD_FIX)]).validated).toBe(true);
  });

  it("monde neuf à chaque appel, résultat déterministe", () => {
    const a = checkFix(def, [conf(REFERENCE_FIX)]);
    expect(checkFix(def, []).validated).toBe(false);
    expect(checkFix(def, [conf(REFERENCE_FIX)])).toEqual(a);
  });

  it("chaque test a son propre monde : les événements d'un test ne se voient pas dans un autre", () => {
    const seen: number[] = [];
    const spy: MissionDefinition = {
      ...def,
      correction: {
        ...def.correction!,
        functional: [0, 1].map((i) => ({
          id: `f${i}`,
          label: "f",
          category: "c",
          check: (world, events) => {
            seen.push(events.all().length);
            fixHttp(world, events, FIX_TARGET, { path: "/" });
            return { passed: true };
          },
        })),
      },
    };
    checkFix(spy, []);
    expect(seen).toEqual([0, 0]);
  });

  it("un test qui lève une erreur échoue sans interrompre la vérification", () => {
    const broken: MissionDefinition = {
      ...def,
      correction: {
        ...def.correction!,
        hardening: [{ id: "x", label: "x", category: "c", check: () => { throw new Error("boum"); } }],
      },
    };
    const r = checkFix(broken, [conf(GOOD_FIX)]);
    expect(r.validated).toBe(true);
    expect(r.hardening[0]).toMatchObject({ passed: false, detail: "Ce test n'a pas pu s'exécuter avec ta correction." });
  });

  it("budget de rejeu : ReplayBudgetError", () => {
    expect(() => checkFix(def, [], { shouldStop: () => true })).toThrow(ReplayBudgetError);
  });

  it("budget de rejeu transmis aux tests : un test long peut l'interrompre de l'intérieur", () => {
    let calls = 0;
    const long: MissionDefinition = {
      ...def,
      correction: {
        ...def.correction!,
        hardening: [
          {
            id: "long",
            label: "long",
            category: "c",
            check: (_w, _e, shouldStop) => {
              if (shouldStop?.()) throw new ReplayBudgetError();
              return { passed: true };
            },
          },
        ],
      },
    };
    // Le budget n'est dépassé qu'au moment du test de renforcement (dernier appel).
    const stop = () => ++calls > def.correction!.attacks.length + def.correction!.functional.length + 1;
    expect(() => checkFix(long, [], { shouldStop: stop })).toThrow(ReplayBudgetError);
    expect(checkFix(long, []).hardening[0].passed).toBe(true);
  });

  it("mission sans correction : erreur", () => {
    expect(() => checkFix({ ...def, correction: undefined }, [])).toThrow();
  });

  it("fixHttp : requête avec paramètres, port fermé → null", () => {
    const world = def.createWorld(() => new Date(0));
    const log = new EventLog();
    expect(fixHttp(world, log, FIX_TARGET, { path: "/?a=1" })?.status).toBe(200);
    expect(log.all()).toContainEqual({ type: "http_request", host: FIX_TARGET, port: 80, method: "GET", path: "/", status: 200 });
    expect(fixHttp(world, log, FIX_TARGET, { path: "/", port: 8080 })).toBeNull();
    expect(fixHttp(world, log, "10.10.0.99", { path: "/" })).toBeNull();
    // Le port 22 ne parle pas HTTP.
    expect(fixHttp(world, log, FIX_TARGET, { path: "/", port: 22 })).toBeNull();
  });
});

describe("MissionRun : phase de correction", () => {
  it("avant la capture : tout est refusé, rien n'est journalisé", () => {
    const run = new MissionRun(def, AT);
    const report = run.checkFix();
    expect(report).toMatchObject({ validated: false, refused: FIX_REFUSED.notCaptured, attacks: [], functional: [], hardening: [] });
    expect(run.editFix(FIX_TARGET, SITE_CONF, GOOD_FIX)).toEqual({ ok: false, message: FIX_REFUSED.notCaptured });
    expect(run.revealFix()).toEqual({ ok: false, message: FIX_REFUSED.notCaptured });
    expect(run.actions()).toEqual([]);
    expect(run.fixState()).toEqual({ validated: false, revealed: false, revealedBeforeValidation: false, hardening: 0, lastReport: null });
  });

  it("mission sans correction : refusé même après la capture", () => {
    const run = captured({ ...def, correction: undefined });
    expect(run.phase()).toBe("captured");
    expect(run.checkFix().refused).toBe(FIX_REFUSED.noCorrection);
    expect(run.editFix(FIX_TARGET, SITE_CONF, GOOD_FIX)).toEqual({ ok: false, message: FIX_REFUSED.noCorrection });
    expect(run.revealFix()).toEqual({ ok: false, message: FIX_REFUSED.noCorrection });
    expect(run.fixFiles()).toEqual([]);
    expect(run.actions()).toEqual(CAPTURE);
  });

  it("fichiers corrigeables : contenu d'origine puis dernière version", () => {
    const run = captured();
    expect(run.fixFiles()).toEqual([
      { host: FIX_TARGET, path: SITE_CONF, label: "Configuration du site", language: "ini", content: SITE_CONF_ORIGINAL, edited: false },
      { host: FIX_TARGET, path: INDEX, label: "Page d'accueil", language: "html", content: INDEX_ORIGINAL, edited: false },
    ]);
    expect(run.editFix(FIX_TARGET, SITE_CONF, "a")).toEqual({ ok: true });
    expect(run.editFix(FIX_TARGET, SITE_CONF, GOOD_FIX)).toEqual({ ok: true });
    expect(run.fixEdits()).toEqual([conf(GOOD_FIX)]);
    expect(run.fixFiles()[0]).toMatchObject({ content: GOOD_FIX, edited: true });
  });

  it("modification refusée : fichier hors liste, trop gros ; contenu inchangé : rien de journalisé", () => {
    const run = captured();
    expect(run.editFix(FIX_TARGET, "/var/www/html/secret.txt", "")).toEqual({ ok: false, message: FIX_REFUSED.notEditable });
    expect(run.editFix("10.10.0.2", SITE_CONF, "")).toEqual({ ok: false, message: FIX_REFUSED.notEditable });
    // 100 000 octets UTF-8 au plus (« é » : 2 octets).
    expect(run.editFix(FIX_TARGET, SITE_CONF, "é".repeat(MAX_FIX_CONTENT_BYTES / 2 + 1))).toEqual({ ok: false, message: FIX_REFUSED.tooLarge });
    expect(run.editFix(FIX_TARGET, SITE_CONF, SITE_CONF_ORIGINAL)).toEqual({ ok: true });
    expect(run.actions()).toEqual(CAPTURE);
    expect(run.editFix(FIX_TARGET, SITE_CONF, "é".repeat(MAX_FIX_CONTENT_BYTES / 2))).toEqual({ ok: true });
    expect(run.actions()).toHaveLength(3);
  });

  it("journal des corrections plein : modification refusée", () => {
    const run = captured();
    const big = "x".repeat(MAX_FIX_CONTENT_BYTES - 10);
    let refused = 0;
    for (let i = 0; i < 20; i++) {
      const r = run.editFix(FIX_TARGET, SITE_CONF, big + i);
      if (!r.ok) {
        expect(r.message).toBe(FIX_REFUSED.logFull);
        refused++;
      }
      // Une vérification après chaque modification : les modifications ne sont pas fusionnées.
      run.checkFix();
    }
    expect(refused).toBeGreaterThan(0);
    const chars = run
      .actions()
      .filter((a) => a.type === "fix-edit")
      .reduce((n, a) => n + JSON.stringify(a).length, 0);
    expect(chars).toBeLessThanOrEqual(MAX_RUN_FIX_CHARS);
  });

  it("modifications successives d'un même fichier sans vérification entre elles : une seule action, à sa place", () => {
    const run = captured();
    const fixEdits = () => run.actions().slice(CAPTURE.length);
    for (let i = 0; i < 3000; i++) expect(run.editFix(FIX_TARGET, SITE_CONF, `brouillon ${i}\n`)).toEqual({ ok: true });
    run.editFix(FIX_TARGET, INDEX, "<h1>Bienvenue chez nous</h1>\n");
    run.editFix(FIX_TARGET, SITE_CONF, GOOD_FIX);
    // Une longue session d'édition ne remplit pas le journal (MAX_ACTIONS).
    expect(fixEdits()).toEqual([conf(GOOD_FIX), index("<h1>Bienvenue chez nous</h1>\n")].map((e) => ({ type: "fix-edit", ...e })));
    expect(run.checkFix().validated).toBe(true);

    // Après une vérification, la modification suivante est une nouvelle action (la vérification l'a rejouée).
    run.editFix(FIX_TARGET, SITE_CONF, "deny /\n");
    run.editFix(FIX_TARGET, SITE_CONF, REFERENCE_FIX);
    run.revealFix();
    run.editFix(FIX_TARGET, SITE_CONF, GOOD_FIX + "# fin\n");
    expect(fixEdits()).toEqual([
      { type: "fix-edit", ...conf(GOOD_FIX) },
      { type: "fix-edit", ...index("<h1>Bienvenue chez nous</h1>\n") },
      { type: "fix-check" },
      { type: "fix-edit", ...conf(GOOD_FIX + "# fin\n") },
      { type: "fix-reveal" },
    ]);

    const restored = MissionRun.restore(def, run.actions(), { ...AT, keepTranscript: false });
    expect(restored.actions()).toEqual(run.actions());
    expect(restored.fixFiles()).toEqual(run.fixFiles());
    expect(restored.fixEdits()).toEqual(run.fixEdits());
    expect(restored.fixState()).toEqual(run.fixState());
  });

  it("fusion qui ramène le fichier à son contenu d'avant : l'action disparaît, l'état reste celui du rejeu", () => {
    const run = captured();
    run.editFix(FIX_TARGET, SITE_CONF, "brouillon\n");
    run.editFix(FIX_TARGET, SITE_CONF, SITE_CONF_ORIGINAL);
    expect(run.actions()).toEqual(CAPTURE);
    expect(run.fixFiles()[0]).toMatchObject({ content: SITE_CONF_ORIGINAL, edited: false });
    expect(run.fixEdits()).toEqual([]);

    // Même chose après une vérification : retour à la version vérifiée.
    run.editFix(FIX_TARGET, SITE_CONF, GOOD_FIX);
    run.checkFix();
    run.editFix(FIX_TARGET, SITE_CONF, "brouillon\n");
    run.editFix(FIX_TARGET, SITE_CONF, GOOD_FIX);
    expect(run.actions().slice(CAPTURE.length)).toEqual([{ type: "fix-edit", ...conf(GOOD_FIX) }, { type: "fix-check" }]);
    const restored = MissionRun.restore(def, run.actions(), { ...AT, keepTranscript: false });
    expect(restored.fixFiles()).toEqual(run.fixFiles());
    expect(restored.fixEdits()).toEqual(run.fixEdits());
  });

  it("fusion : les abonnés sont prévenus (le journal a changé)", () => {
    const run = captured();
    let n = 0;
    run.subscribe(() => n++);
    run.editFix(FIX_TARGET, SITE_CONF, "a\n");
    run.editFix(FIX_TARGET, SITE_CONF, "b\n");
    expect(n).toBe(2);
  });

  it("fusion : la taille du journal des corrections compte la version retenue, pas les brouillons", () => {
    const run = captured();
    const big = "x".repeat(MAX_FIX_CONTENT_BYTES - 10);
    for (let i = 0; i < 20; i++) expect(run.editFix(FIX_TARGET, SITE_CONF, big + i)).toEqual({ ok: true });
    expect(run.actions().filter((a) => a.type === "fix-edit")).toHaveLength(1);
  });

  it("bonne correction : phase « fixed », état et journal", () => {
    const run = captured();
    run.editFix(FIX_TARGET, SITE_CONF, GOOD_FIX);
    const report = run.checkFix();
    expect(report.validated).toBe(true);
    expect(report.refused).toBeUndefined();
    expect(run.phase()).toBe("fixed");
    expect(run.progress().captured).toBe(true);
    expect(run.fixState()).toEqual({ validated: true, revealed: false, revealedBeforeValidation: false, hardening: 0, lastReport: report });
    expect(run.actions().slice(2)).toEqual([{ type: "fix-edit", host: FIX_TARGET, path: SITE_CONF, content: GOOD_FIX }, { type: "fix-check" }]);
  });

  it("correction refusée : reste en phase « captured » ; renforcements comptés au mieux, seulement validés", () => {
    const run = captured();
    run.editFix(FIX_TARGET, SITE_CONF, "header X-Frame-Options: DENY\n");
    expect(run.checkFix().validated).toBe(false);
    expect(run.phase()).toBe("captured");
    // Renforcement présent mais correction refusée : non compté.
    expect(run.fixState().hardening).toBe(0);

    run.editFix(FIX_TARGET, SITE_CONF, REFERENCE_FIX);
    run.checkFix();
    expect(run.fixState()).toMatchObject({ validated: true, hardening: 1 });

    // Une vérification moins bonne ensuite ne retire rien.
    run.editFix(FIX_TARGET, SITE_CONF, "");
    expect(run.checkFix().validated).toBe(false);
    expect(run.fixState()).toMatchObject({ validated: true, hardening: 1 });
    expect(run.phase()).toBe("fixed");
  });

  it("révélation : avant validation → marquée ; une seule action journalisée", () => {
    const run = captured();
    const r = run.revealFix();
    expect(r).toEqual({ ok: true, reference: def.correction!.reference });
    run.revealFix();
    expect(run.actions().filter((a) => a.type === "fix-reveal")).toHaveLength(1);
    run.editFix(FIX_TARGET, SITE_CONF, REFERENCE_FIX);
    run.checkFix();
    expect(run.fixState()).toMatchObject({ validated: true, revealed: true, revealedBeforeValidation: true, hardening: 1 });
  });

  it("révélation après validation : pas de pénalité", () => {
    const run = captured();
    run.editFix(FIX_TARGET, SITE_CONF, GOOD_FIX);
    run.checkFix();
    run.revealFix();
    expect(run.fixState()).toMatchObject({ validated: true, revealed: true, revealedBeforeValidation: false });
  });

  it("refusé pendant un script", () => {
    const run = captured();
    run.beginScript("python", "a.py");
    expect(run.checkFix().refused).toBe(FIX_REFUSED.scriptRunning);
    expect(run.editFix(FIX_TARGET, SITE_CONF, GOOD_FIX)).toEqual({ ok: false, message: FIX_REFUSED.scriptRunning });
    expect(run.revealFix()).toEqual({ ok: false, message: FIX_REFUSED.scriptRunning });
    run.endScript({ stdout: "", stderr: "", exitCode: 0 });
    expect(run.actions().filter((a) => a.type.startsWith("fix-"))).toEqual([]);
  });

  it("les abonnés sont prévenus des actions de correction journalisées", () => {
    const run = captured();
    let n = 0;
    run.subscribe(() => n++);
    run.editFix(FIX_TARGET, SITE_CONF, GOOD_FIX);
    expect(n).toBe(1);
    run.checkFix();
    expect(n).toBe(2);
    run.revealFix();
    expect(n).toBe(3);
    run.revealFix();
    expect(n).toBe(3);
  });

  it("reprise par rejeu : même état, même journal, mêmes rapports (horloges différentes)", () => {
    const played = new MissionRun(def, { clock: () => new Date("2031-07-15T13:47:12Z") });
    for (const a of CAPTURE) if (a.type === "cmd") played.execute(a.line);
    played.editFix(FIX_TARGET, SITE_CONF, "deny /\n");
    played.checkFix();
    played.revealFix();
    played.editFix(FIX_TARGET, SITE_CONF, REFERENCE_FIX);
    played.editFix(FIX_TARGET, INDEX, "<h1>Bienvenue chez nous</h1>\n");
    played.checkFix();
    played.checkFix();

    const restored = MissionRun.restore(def, played.actions(), { clock: () => new Date("2026-01-01T00:00:00Z"), keepTranscript: false });
    expect(restored.actions()).toEqual(played.actions());
    expect(restored.fixState()).toEqual(played.fixState());
    expect(restored.phase()).toBe("fixed");
    expect(restored.fixEdits()).toEqual(played.fixEdits());
    expect(played.fixState()).toMatchObject({ validated: true, revealedBeforeValidation: true, hardening: 1 });
  });

  it("rejeu : une action de correction impossible (avant capture) est écartée", () => {
    const actions: RunAction[] = [
      { type: "fix-check" },
      { type: "fix-edit", host: FIX_TARGET, path: SITE_CONF, content: GOOD_FIX },
      ...CAPTURE,
      { type: "fix-check" },
    ];
    const run = MissionRun.restore(def, actions, AT);
    expect(run.actions()).toEqual([...CAPTURE, { type: "fix-check" }]);
    expect(run.fixState().validated).toBe(false);
  });
});
