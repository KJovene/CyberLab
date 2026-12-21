// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { TestServices, withServices } from "../testing";
import { loadLayout, sanitizeLayout, saveLayout, STORAGE_PREFIX, useSavedLayout } from "./panelLayout";

const IDS = ["fichiers", "travail"] as const;

let services: TestServices;
beforeEach(() => {
  services = new TestServices();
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

describe("réglage gardé", () => {
  const MISSION = ["principal", "panneau"] as const;

  it("relit ce qui a été enregistré", () => {
    saveLayout(services.preferences, "mission", { principal: 70, panneau: 30 }, MISSION);
    expect([...services.preferences.entries.keys()]).toEqual([`${STORAGE_PREFIX}mission`]);
    expect(loadLayout(services.preferences, "mission", MISSION)).toEqual({ principal: 70, panneau: 30 });
  });

  it("n'enregistre pas une disposition absurde", () => {
    saveLayout(services.preferences, "mission", { principal: 100, panneau: 0 }, MISSION);
    expect(services.preferences.entries.size).toBe(0);
  });

  it("une entrée corrompue est ignorée (tailles par défaut)", () => {
    services.preferences.write(`${STORAGE_PREFIX}mission`, "{pas du json");
    expect(loadLayout(services.preferences, "mission", MISSION)).toBeUndefined();
  });

  it("donne la disposition enregistrée comme disposition de départ", () => {
    saveLayout(services.preferences, "mission", { principal: 65, panneau: 35 }, MISSION);
    const { result } = renderHook(() => useSavedLayout("mission", MISSION), { wrapper: ({ children }) => withServices(services, children) });
    expect(result.current.defaultLayout).toEqual({ principal: 65, panneau: 35 });
  });

  it("n'enregistre que les changements faits par le joueur (souris, doigt, clavier)", () => {
    const { result } = renderHook(() => useSavedLayout("mission", MISSION), { wrapper: ({ children }) => withServices(services, children) });
    expect(result.current.defaultLayout).toBeUndefined();
    act(() => result.current.onLayoutChanged({ principal: 80, panneau: 20 }, { isUserInteraction: false }));
    expect(loadLayout(services.preferences, "mission", MISSION)).toBeUndefined();
    act(() =>
      result.current.onLayoutChanged(
        { principal: 60, panneau: 40 },
        // Disposition demandée (avant les bornes appliquées à la taille actuelle) : c'est elle qu'on garde.
        { isUserInteraction: true, requestedLayout: { principal: 58, panneau: 42 } },
      ),
    );
    expect(loadLayout(services.preferences, "mission", MISSION)).toEqual({ principal: 58, panneau: 42 });
  });

  it("forget efface la disposition enregistrée (retour aux tailles par défaut au prochain chargement)", () => {
    saveLayout(services.preferences, "mission", { principal: 65, panneau: 35 }, MISSION);
    const { result } = renderHook(() => useSavedLayout("mission", MISSION), { wrapper: ({ children }) => withServices(services, children) });
    act(() => result.current.forget());
    expect(loadLayout(services.preferences, "mission", MISSION)).toBeUndefined();
  });
});
