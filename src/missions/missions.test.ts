import { describe, expect, it } from "vitest";
import { checkFix, fixOriginals } from "../engine/game/fix";
import { getMission, missions, nextMission } from "./index";

describe("registre des missions", () => {
  it.each(missions.map((m) => [m.id, m] as const))("%s a un périmètre non vide", (_id, m) => {
    expect(m.scope.length).toBeGreaterThan(0);
    for (const addr of m.scope) expect(addr.trim()).not.toBe("");
  });

  // Toute mission livrée hors du domaine « linux » a une phase de correction (le type la garde facultative :
  // missions de tests, missions Linux sans faille à corriger).
  const withCorrection = missions.filter((m) => m.domain !== "linux");
  it("toute mission dont le domaine n'est pas « linux » a une correction", () => {
    for (const m of withCorrection) expect(m.correction, m.id).toBeDefined();
  });

  it.each(withCorrection.map((m) => [m.id, m] as const))("%s a une phase de correction complète", (_id, m) => {
    const c = m.correction;
    expect(c).toBeDefined();
    expect(c!.files.length).toBeGreaterThan(0);
    expect(c!.attacks.length).toBeGreaterThan(0);
    expect(c!.functional.length).toBeGreaterThan(0);
    expect(c!.explanation.trim()).not.toBe("");
    expect(c!.reference.length).toBeGreaterThan(0);
    // Le correctif de référence ne touche que des fichiers corrigeables.
    for (const r of c!.reference) expect(c!.files.some((f) => f.host === r.host && f.path === r.path)).toBe(true);
    // Chaque chemin vers le flag est rejoué par au moins une attaque de sa catégorie.
    for (const p of m.paths) expect(c!.attacks.some((a) => a.category === p.category), p.id).toBe(true);
    const ids = [...c!.attacks, ...c!.functional, ...c!.hardening].map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(missions.map((m) => [m.id, m] as const))("%s : aucune mission exigée (toutes les missions sont ouvertes)", (_id, m) => {
    expect(m).not.toHaveProperty("requires");
    expect(getMission(m.id)).toBe(m);
  });

  it.each(withCorrection.map((m) => [m.id, m] as const))("%s : le correctif de référence passe chaque attaque, test fonctionnel et renforcement", (_id, m) => {
    const r = checkFix(m, m.correction!.reference);
    expect(r.validated).toBe(true);
    for (const t of [...r.attacks, ...r.functional, ...r.hardening]) expect(t.passed, `${t.id} : ${t.detail ?? ""}`).toBe(true);
  });

  it.each(withCorrection.map((m) => [m.id, m] as const))("%s : avec les fichiers d'origine, chaque attaque passe encore", (_id, m) => {
    for (const edits of [[], fixOriginals(m)]) {
      const r = checkFix(m, edits);
      expect(r.validated).toBe(false);
      for (const a of r.attacks) expect(a.passed, a.id).toBe(false);
    }
  });

  it("nextMission : la suivante dans l'ordre pas encore réussie (sans aucun verrou), une fois la mission courante réussie", () => {
    expect(nextMission("initiation", [])?.id).toBe("boulangerie");
    expect(nextMission("boulangerie", ["initiation"])?.id).toBe("serveur-oublie");
    // Compte neuf : une mission réussie directement propose la suivante, sans exiger les précédentes.
    expect(nextMission("boulangerie", [])?.id).toBe("serveur-oublie");
    // Dernière mission : on repart du début, vers la première pas encore réussie.
    expect(nextMission("serveur-oublie", [])?.id).toBe("initiation");
    expect(nextMission("serveur-oublie", ["initiation"])?.id).toBe("boulangerie");
    // Toutes réussies : rien à proposer.
    expect(nextMission("serveur-oublie", ["initiation", "boulangerie"])).toBeUndefined();
    // Mission rejouée : la suivante non réussie, même plus loin.
    expect(nextMission("initiation", ["initiation", "boulangerie"])?.id).toBe("serveur-oublie");
    expect(nextMission("initiation", ["initiation", "boulangerie", "serveur-oublie"])).toBeUndefined();
  });
});
