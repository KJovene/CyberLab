import { describe, expect, it } from "vitest";
import { missions } from "./index";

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
});
