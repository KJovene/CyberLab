import { describe, expect, it } from "vitest";
import { missions } from "@/missions";
import { ETIQUETTES } from "./etiquettes";
import { PARCOURS, parcoursOf } from "./parcours";
import { FORMAT_LABEL, NIVEAU_LABEL, THEMATIQUES } from "./thematiques";

const thematiqueIds = new Set<string>(THEMATIQUES.map((t) => t.id));
const etiquetteIds = new Set<string>(ETIQUETTES.map((e) => e.id));
const missionIds = new Set(missions.map((m) => m.id));
/** Minuscules sans accents (les mots tapés sont ramenés à cette forme par la recherche). */
const plain = (s: string) => s === s.toLowerCase() && s === s.normalize("NFD").replace(/\p{M}/gu, "");

describe("vocabulaire du catalogue", () => {
  it("thématiques : les neuf de la conception, dans l'ordre, chacune avec une description", () => {
    expect(THEMATIQUES.map((t) => [t.id, t.label])).toEqual([
      ["decouverte", "Découverte"],
      ["linux", "Linux et système"],
      ["reseau", "Réseau"],
      ["web", "Web"],
      ["crypto", "Mots de passe et cryptographie"],
      ["traces", "Analyse de traces"],
      ["programmation", "Programmation et automatisation"],
      ["windows", "Windows et Active Directory"],
      ["defense", "Défense et durcissement"],
    ]);
    for (const t of THEMATIQUES) expect(t.description.trim(), t.id).toMatch(/^\p{Lu}.*\.$/u);
  });

  it("niveaux 1 à 4 et formats", () => {
    expect(NIVEAU_LABEL).toEqual({ 1: "Débutant", 2: "Intermédiaire", 3: "Avancé", 4: "Expert" });
    expect(FORMAT_LABEL).toEqual({ scenario: "Scénario", outil: "Atelier outil" });
  });

  it("étiquettes : identifiant kebab-case ASCII unique, libellé, type, synonymes en minuscules sans accents", () => {
    expect(etiquetteIds.size).toBe(ETIQUETTES.length);
    for (const e of ETIQUETTES) {
      expect(e.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(e.label.trim(), e.id).not.toBe("");
      expect(["outil", "notion"], e.id).toContain(e.type);
      expect(new Set(e.synonymes).size, e.id).toBe(e.synonymes.length);
      for (const s of e.synonymes) {
        expect(s.trim(), e.id).toBe(s);
        expect(s, e.id).not.toBe("");
        expect(plain(s), `${e.id} : « ${s} »`).toBe(true);
      }
    }
    // Les deux types sont représentés.
    expect(ETIQUETTES.some((e) => e.type === "outil")).toBe(true);
    expect(ETIQUETTES.some((e) => e.type === "notion")).toBe(true);
  });

  it("chaque étiquette du vocabulaire sert au moins une mission (pas d'entrée morte)", () => {
    const used = new Set(missions.flatMap((m) => m.etiquettes));
    for (const e of ETIQUETTES) expect(used.has(e.id), e.id).toBe(true);
  });
});

describe("classement des missions", () => {
  it.each(missions.map((m) => [m.id, m] as const))("%s : thématique, niveau, format connus ; 1 à 8 étiquettes connues sans doublon", (_id, m) => {
    expect(thematiqueIds.has(m.thematique), m.thematique).toBe(true);
    expect([1, 2, 3, 4]).toContain(m.niveau);
    expect(Object.keys(FORMAT_LABEL)).toContain(m.format);
    expect(m.etiquettes.length).toBeGreaterThanOrEqual(1);
    expect(m.etiquettes.length).toBeLessThanOrEqual(8);
    expect(new Set(m.etiquettes).size).toBe(m.etiquettes.length);
    for (const e of m.etiquettes) expect(etiquetteIds.has(e), e).toBe(true);
    // Au moins une notion : une mission ne se résume pas à ses outils.
    expect(m.etiquettes.some((id) => ETIQUETTES.find((e) => e.id === id)?.type === "notion")).toBe(true);
    // Les anciens champs ont disparu.
    expect(m).not.toHaveProperty("domain");
    expect(m).not.toHaveProperty("difficulty");
  });

  it("classement du tableau de la conception", () => {
    expect(missions.map((m) => [m.id, m.thematique, m.niveau, m.format])).toEqual([
      ["initiation", "decouverte", 1, "scenario"],
      ["boulangerie", "web", 1, "scenario"],
      ["serveur-oublie", "reseau", 2, "scenario"],
      ["linux-reperes", "linux", 1, "scenario"],
      ["linux-journaux", "linux", 2, "scenario"],
      ["linux-droits", "linux", 2, "scenario"],
      ["linux-processus", "linux", 2, "scenario"],
      ["linux-donnees", "linux", 2, "scenario"],
      ["linux-script", "linux", 2, "scenario"],
    ]);
  });
});

describe("parcours", () => {
  it("Premiers pas puis Bases Linux, dans cet ordre, avec leurs missions ordonnées", () => {
    expect(PARCOURS.map((p) => [p.id, p.titre, p.missions])).toEqual([
      ["premiers-pas", "Premiers pas", ["initiation", "boulangerie", "serveur-oublie"]],
      [
        "bases-linux",
        "Bases Linux",
        ["linux-reperes", "linux-journaux", "linux-droits", "linux-processus", "linux-donnees", "linux-script"],
      ],
    ]);
    for (const p of PARCOURS) {
      expect(p.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(p.description.trim(), p.id).toMatch(/^\p{Lu}.*\.$/u);
      expect(p.missions.length, p.id).toBeGreaterThan(0);
    }
    expect(new Set(PARCOURS.map((p) => p.id)).size).toBe(PARCOURS.length);
  });

  it("chaque parcours cite des missions existantes ; une mission n'est que dans un parcours", () => {
    const seen = new Map<string, string>();
    for (const p of PARCOURS) {
      for (const id of p.missions) {
        expect(missionIds.has(id), `${p.id} : ${id}`).toBe(true);
        expect(seen.get(id), `${id} déjà dans ${seen.get(id)}`).toBeUndefined();
        seen.set(id, p.id);
      }
    }
  });

  // Ruling P9-R11 : une future mission Linux peut vivre hors du parcours (section de thématique).
  it("Bases Linux : chaque mission du parcours est de thématique linux", () => {
    const ids = PARCOURS.find((p) => p.id === "bases-linux")?.missions ?? [];
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect(missions.find((m) => m.id === id)?.thematique, id).toBe("linux");
  });

  it("parcoursOf : parcours, position (à partir de 1) et total ; undefined hors parcours", () => {
    expect(parcoursOf("initiation")).toMatchObject({ parcours: { id: "premiers-pas" }, position: 1, total: 3 });
    expect(parcoursOf("serveur-oublie")).toMatchObject({ parcours: { id: "premiers-pas" }, position: 3, total: 3 });
    expect(parcoursOf("linux-droits")).toMatchObject({ parcours: { id: "bases-linux" }, position: 3, total: 6 });
    expect(parcoursOf("linux-script")).toMatchObject({ parcours: { id: "bases-linux" }, position: 6, total: 6 });
    expect(parcoursOf("inconnue")).toBeUndefined();
    expect(parcoursOf("")).toBeUndefined();
  });
});
