import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { forgetLayout, loadLayout, sanitizeLayout, saveLayout, STORAGE_PREFIX, useSavedLayout } from "./panelLayout";

const IDS = ["fichiers", "travail"] as const;

afterEach(() => {
  localStorage.clear();
});

describe("sanitizeLayout", () => {
  it("garde une disposition valide (pourcentages des panneaux demandés, total 100)", () => {
    expect(sanitizeLayout({ fichiers: 25, travail: 75 }, IDS)).toEqual({ fichiers: 25, travail: 75 });
  });

  it("ignore les autres panneaux et ramène un total presque juste à 100", () => {
    const l = sanitizeLayout({ fichiers: 25.2, travail: 75.2, code: 60 }, IDS)!;
    expect(Object.keys(l).sort()).toEqual(["fichiers", "travail"]);
    expect(l.fichiers + l.travail).toBeCloseTo(100, 6);
  });

  it.each([
    ["null", null],
    ["tableau", [25, 75]],
    ["texte", "25,75"],
    ["panneau manquant", { fichiers: 100 }],
    ["zone à 0", { fichiers: 0, travail: 100 }],
    ["zone minuscule", { fichiers: 0.2, travail: 99.8 }],
    ["valeur négative", { fichiers: -10, travail: 110 }],
    ["NaN", { fichiers: Number.NaN, travail: 50 }],
    ["texte au lieu d'un nombre", { fichiers: "25", travail: 75 }],
    ["total faux", { fichiers: 30, travail: 30 }],
    ["plus de 100", { fichiers: 150, travail: -50 }],
  ])("refuse une disposition absurde (%s)", (_name, value) => {
    expect(sanitizeLayout(value, IDS)).toBeUndefined();
  });
});

describe("stockage", () => {
  it("relit ce qui a été enregistré, par identifiant", () => {
    saveLayout("atelier-lg", { fichiers: 30, travail: 70 }, IDS);
    expect(loadLayout("atelier-lg", IDS)).toEqual({ fichiers: 30, travail: 70 });
    expect(loadLayout("atelier-xl", IDS)).toBeUndefined();
    expect(localStorage.getItem(`${STORAGE_PREFIX}atelier-lg`)).not.toBeNull();
  });

  it("deux groupes d'un même écran partagent l'entrée sans s'écraser", () => {
    saveLayout("atelier-xl", { fichiers: 30, travail: 70 }, IDS);
    saveLayout("atelier-xl", { code: 55, sortie: 45 }, ["code", "sortie"]);
    expect(loadLayout("atelier-xl", IDS)).toEqual({ fichiers: 30, travail: 70 });
    expect(loadLayout("atelier-xl", ["code", "sortie"])).toEqual({ code: 55, sortie: 45 });
  });

  it("n'enregistre pas une disposition absurde", () => {
    saveLayout("mission", { principal: 100, panneau: 0 }, ["principal", "panneau"]);
    expect(localStorage.getItem(`${STORAGE_PREFIX}mission`)).toBeNull();
  });

  it("une entrée corrompue est ignorée (tailles par défaut), puis remplacée au prochain enregistrement", () => {
    localStorage.setItem(`${STORAGE_PREFIX}mission`, "{pas du json");
    expect(loadLayout("mission", ["principal", "panneau"])).toBeUndefined();
    saveLayout("mission", { principal: 70, panneau: 30 }, ["principal", "panneau"]);
    expect(loadLayout("mission", ["principal", "panneau"])).toEqual({ principal: 70, panneau: 30 });
  });

  it("oublier un groupe garde l'autre ; l'entrée vide disparaît", () => {
    saveLayout("atelier-lg", { fichiers: 30, travail: 70 }, IDS);
    saveLayout("atelier-lg", { code: 55, sortie: 45 }, ["code", "sortie"]);
    forgetLayout("atelier-lg", IDS);
    expect(loadLayout("atelier-lg", IDS)).toBeUndefined();
    expect(loadLayout("atelier-lg", ["code", "sortie"])).toEqual({ code: 55, sortie: 45 });
    forgetLayout("atelier-lg", ["code", "sortie"]);
    expect(localStorage.getItem(`${STORAGE_PREFIX}atelier-lg`)).toBeNull();
  });

  it("stockage indisponible (navigation privée, quota) : aucune erreur", () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    try {
      expect(() => saveLayout("mission", { principal: 70, panneau: 30 }, ["principal", "panneau"])).not.toThrow();
    } finally {
      Storage.prototype.setItem = original;
    }
  });
});

describe("useSavedLayout", () => {
  const MISSION = ["principal", "panneau"] as const;

  it("donne la disposition enregistrée comme disposition de départ", () => {
    saveLayout("mission", { principal: 65, panneau: 35 }, MISSION);
    const { result } = renderHook(() => useSavedLayout("mission", MISSION));
    expect(result.current.defaultLayout).toEqual({ principal: 65, panneau: 35 });
  });

  it("n'enregistre que les changements faits par le joueur (souris, doigt, clavier)", () => {
    const { result } = renderHook(() => useSavedLayout("mission", MISSION));
    expect(result.current.defaultLayout).toBeUndefined();
    act(() => result.current.onLayoutChanged({ principal: 80, panneau: 20 }, { isUserInteraction: false }));
    expect(loadLayout("mission", MISSION)).toBeUndefined();
    act(() =>
      result.current.onLayoutChanged(
        { principal: 60, panneau: 40 },
        // Disposition demandée (avant les bornes appliquées à la taille actuelle) : c'est elle qu'on garde.
        { isUserInteraction: true, requestedLayout: { principal: 58, panneau: 42 } },
      ),
    );
    expect(loadLayout("mission", MISSION)).toEqual({ principal: 58, panneau: 42 });
  });

  it("forget efface la disposition enregistrée (retour aux tailles par défaut au prochain chargement)", () => {
    saveLayout("mission", { principal: 65, panneau: 35 }, MISSION);
    const { result } = renderHook(() => useSavedLayout("mission", MISSION));
    act(() => result.current.forget());
    expect(loadLayout("mission", MISSION)).toBeUndefined();
  });
});
