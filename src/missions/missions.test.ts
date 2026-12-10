import { describe, expect, it } from "vitest";
import { checkFix, fixOriginals } from "../engine/game/fix";
import { getMission, missions, nextMission } from "./index";

describe("registre des missions", () => {
  it.each(missions.map((m) => [m.id, m] as const))("%s a un périmètre non vide", (_id, m) => {
    expect(m.scope.length).toBeGreaterThan(0);
    for (const addr of m.scope) expect(addr.trim()).not.toBe("");
  });

  // Toutes les missions livrées ont une phase de correction (le type la garde facultative pour les tests).
  it.each(missions.map((m) => [m.id, m] as const))("%s a une phase de correction complète", (_id, m) => {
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

  it.each(missions.map((m) => [m.id, m] as const))("%s : chaque mission exigée existe et la précède", (_id, m) => {
    for (const id of m.requires ?? []) {
      const req = getMission(id);
      expect(req, id).toBeDefined();
      expect(req!.order, id).toBeLessThan(m.order);
    }
  });

  it.each(missions.map((m) => [m.id, m] as const))("%s : le correctif de référence passe chaque attaque, test fonctionnel et renforcement", (_id, m) => {
    const r = checkFix(m, m.correction!.reference);
    expect(r.validated).toBe(true);
    for (const t of [...r.attacks, ...r.functional, ...r.hardening]) expect(t.passed, `${t.id} : ${t.detail ?? ""}`).toBe(true);
  });

  it.each(missions.map((m) => [m.id, m] as const))("%s : avec les fichiers d'origine, chaque attaque passe encore", (_id, m) => {
    for (const edits of [[], fixOriginals(m)]) {
      const r = checkFix(m, edits);
      expect(r.validated).toBe(false);
      for (const a of r.attacks) expect(a.passed, a.id).toBe(false);
    }
  });

  it("nextMission : première mission débloquée et pas encore réussie, une fois la mission courante réussie", () => {
    expect(nextMission("initiation", [])?.id).toBe("boulangerie");
    expect(nextMission("boulangerie", ["initiation"])?.id).toBe("serveur-oublie");
    // Toutes réussies : rien à proposer.
    expect(nextMission("serveur-oublie", ["initiation", "boulangerie"])).toBeUndefined();
    // Mission rejouée : la suivante non réussie, même plus loin.
    expect(nextMission("initiation", ["initiation", "boulangerie"])?.id).toBe("serveur-oublie");
    expect(nextMission("initiation", ["initiation", "boulangerie", "serveur-oublie"])).toBeUndefined();
  });
});
