import { describe, expect, it } from "vitest";
import { missions } from "@/missions";
import type { EtiquetteId } from "./etiquettes";
import {
  applyFilters,
  emptyFilters,
  facetCounts,
  hasFilters,
  parseFilters,
  sections,
  serializeFilters,
  STATUT_LABEL,
  type Filters,
} from "./filters";
import { PARCOURS } from "./parcours";
import type { CatalogueItem } from "./search";

const parse = (s: string) => parseFilters(new URLSearchParams(s));
const f = (over: Partial<Filters> = {}): Filters => ({ ...emptyFilters(), ...over });
const ids = (list: { id: string }[]) => list.map((m) => m.id);
const tag = (...e: string[]) => e as EtiquetteId[];

function item(id: string, over: Partial<CatalogueItem> = {}): CatalogueItem {
  return { id, title: id, summary: "", order: 0, thematique: "linux", niveau: 1, format: "scenario", etiquettes: [], ...over };
}

function withoutState(m: CatalogueItem): CatalogueItem {
  const copy = { ...m };
  delete copy.state;
  return copy;
}

/** Catalogue de test : thématiques web, réseau et linux ; niveaux 1 à 3 ; un atelier outil. */
const ITEMS: CatalogueItem[] = [
  item("w1", { order: 1, thematique: "web", niveau: 1, etiquettes: tag("http", "curl"), state: "terminee" }),
  item("w2", { order: 2, thematique: "web", niveau: 2, etiquettes: tag("http", "nmap"), state: "en-cours" }),
  item("r1", { order: 3, thematique: "reseau", niveau: 1, etiquettes: tag("reconnaissance", "nmap"), state: "nouvelle" }),
  item("r2", { order: 4, thematique: "reseau", niveau: 3, format: "outil", etiquettes: tag("services", "ssh"), state: "nouvelle" }),
  item("l1", { order: 5, thematique: "linux", niveau: 2, title: "Les journaux", etiquettes: tag("journaux", "grep"), state: "terminee" }),
];

describe("parseFilters / serializeFilters", () => {
  it("adresse vide : aucun filtre", () => {
    expect(parse("")).toEqual(emptyFilters());
    expect(hasFilters(parse(""))).toBe(false);
    expect(serializeFilters(emptyFilters())).toBe("");
  });

  it("Review Focus 1 : adresse fabriquée — valeurs inconnues ignorées, q tronqué à 100 caractères", () => {
    const long = "a".repeat(5000);
    const p = parse(`niveau=9&thematique=xx,web&q=${long}&format=video&outil=droits&notion=nmap&statut=perdu`);
    expect(p).toEqual(f({ q: "a".repeat(100), thematique: ["web"] }));
    expect(() => parse("%%%&&=&thematique&niveau=,,,&q=%E0%A4%A")).not.toThrow();
    expect(parse("%%%&&=&thematique&niveau=,,,")).toEqual(emptyFilters());
  });

  it("q tronqué sans couper un caractère en deux", () => {
    const p = parse(`q=${encodeURIComponent("😀".repeat(150))}`);
    expect(Array.from(p.q)).toHaveLength(100);
    expect(p.q).toBe("😀".repeat(100));
  });

  it("valeurs : sans doublon, dans l'ordre du catalogue, espaces et casse tolérés, paramètre répété accepté", () => {
    expect(parse("thematique=web,reseau,web").thematique).toEqual(["reseau", "web"]);
    expect(parse("niveau=3, 1 ,,2&niveau=4").niveau).toEqual([1, 2, 3, 4]);
    expect(parse("niveau=01,1.0,2e0,0").niveau).toEqual([]);
    expect(parse("format=OUTIL,scenario").format).toEqual(["scenario", "outil"]);
    expect(parse("outil=ssh,nmap,droits").outil).toEqual(["nmap", "ssh"]); // « droits » est une notion
    expect(parse("notion=droits,nmap,reconnaissance").notion).toEqual(["reconnaissance", "droits"]);
    expect(parse("statut=terminee,a-faire,en-cours").statut).toEqual(["nouvelle", "en-cours", "terminee"]);
    expect(parse("statut=nouvelle").statut).toEqual(["nouvelle"]); // ancienne écriture, toujours lue
    expect(parse("statut=a-faire,nouvelle").statut).toEqual(["nouvelle"]);
  });

  it("sérialisation : ordre fixe des paramètres, virgules lisibles, q encodé", () => {
    const full = f({
      q: "scan & ports=1, ok",
      thematique: ["web", "reseau"],
      niveau: [2, 1],
      format: ["outil"],
      outil: ["nmap"],
      notion: ["reconnaissance"],
      statut: ["nouvelle"],
    });
    expect(serializeFilters(full)).toBe(
      "q=scan%20%26%20ports%3D1%2C%20ok&thematique=reseau,web&niveau=1,2&format=outil&outil=nmap&notion=reconnaissance&statut=a-faire",
    );
  });

  it("aller-retour stable", () => {
    const cases: Filters[] = [
      emptyFilters(),
      f({ q: "élévation d'privilèges" }),
      f({ q: "a&b=c d,e+f%g" }),
      f({ thematique: ["reseau", "web"], niveau: [1, 4], format: ["scenario", "outil"] }),
      f({ outil: ["nmap", "ssh"], notion: ["reconnaissance"], statut: ["nouvelle", "terminee"] }),
    ];
    for (const c of cases) {
      const s = serializeFilters(c);
      expect(parse(s), s).toEqual(c);
      expect(serializeFilters(parse(s))).toBe(s);
    }
    // Une sélection dans le désordre est rangée.
    const messy = f({ thematique: ["web", "reseau", "web"], niveau: [3, 1] });
    expect(parse(serializeFilters(messy))).toEqual(f({ thematique: ["reseau", "web"], niveau: [1, 3] }));
  });

  it("statut dans l'adresse (Ruling P9-R3) : a-faire, en-cours, terminee", () => {
    const all = f({ statut: ["nouvelle", "en-cours", "terminee"] });
    expect(serializeFilters(all)).toBe("statut=a-faire,en-cours,terminee");
    expect(serializeFilters(f({ statut: ["nouvelle"] }))).toBe("statut=a-faire");
    expect(parse(serializeFilters(all))).toEqual(all);
    expect(parse(serializeFilters(f({ statut: ["nouvelle"] })))).toEqual(f({ statut: ["nouvelle"] }));
  });

  it("hasFilters : une recherche sans mot ne compte pas", () => {
    expect(hasFilters(f({ q: "  ' " }))).toBe(false);
    // Mots vides seuls : pas de recherche (les sections restent affichées).
    expect(hasFilters(f({ q: "le" }))).toBe(false);
    expect(hasFilters(f({ q: "le s" }))).toBe(true);
    expect(hasFilters(f({ q: "nmap" }))).toBe(true);
    expect(hasFilters(f({ statut: ["terminee"] }))).toBe(true);
  });

  it("libellés des statuts", () => {
    expect(STATUT_LABEL).toEqual({ nouvelle: "À faire", "en-cours": "En cours", terminee: "Terminée" });
  });
});

describe("applyFilters", () => {
  it("sans filtre : tout, par niveau puis par ordre", () => {
    expect(ids(applyFilters(ITEMS, emptyFilters()))).toEqual(["w1", "r1", "w2", "l1", "r2"]);
  });

  it("« ou » au sein d'un critère, « et » entre critères", () => {
    expect(ids(applyFilters(ITEMS, f({ thematique: ["web", "reseau"] })))).toEqual(["w1", "r1", "w2", "r2"]);
    expect(ids(applyFilters(ITEMS, f({ thematique: ["web", "reseau"], niveau: [1] })))).toEqual(["w1", "r1"]);
    expect(ids(applyFilters(ITEMS, f({ outil: ["curl", "ssh"] })))).toEqual(["w1", "r2"]);
    expect(ids(applyFilters(ITEMS, f({ outil: ["nmap"], notion: ["http"] })))).toEqual(["w2"]);
    expect(ids(applyFilters(ITEMS, f({ format: ["outil"] })))).toEqual(["r2"]);
    expect(ids(applyFilters(ITEMS, f({ statut: ["nouvelle", "en-cours"] })))).toEqual(["r1", "w2", "r2"]);
    expect(ids(applyFilters(ITEMS, f({ thematique: ["linux"], statut: ["nouvelle"] })))).toEqual([]);
  });

  it("statut : une mission sans statut n'est retenue par aucun", () => {
    const sans = ITEMS.map(withoutState);
    expect(applyFilters(sans, f({ statut: ["nouvelle"] }))).toEqual([]);
    expect(applyFilters(sans, emptyFilters())).toHaveLength(ITEMS.length);
  });

  it("avec une recherche : par pertinence, combinée aux filtres", () => {
    expect(ids(applyFilters(ITEMS, f({ q: "journaux" })))).toEqual(["l1"]);
    // « nmap » : libellé d'étiquette pour w2 et r1 (même score) → ordre.
    expect(ids(applyFilters(ITEMS, f({ q: "nmap" })))).toEqual(["w2", "r1"]);
    expect(ids(applyFilters(ITEMS, f({ q: "nmap", thematique: ["reseau"] })))).toEqual(["r1"]);
  });

  it("garde le type des éléments", () => {
    const typed = ITEMS.map((m) => ({ ...m, extra: m.id.toUpperCase() }));
    expect(applyFilters(typed, f({ niveau: [3] }))[0].extra).toBe("R2");
  });
});

describe("facetCounts", () => {
  it("n'annonce que les valeurs présentes, dans l'ordre du catalogue", () => {
    const c = facetCounts(ITEMS, emptyFilters());
    expect(c.thematique).toEqual([
      { value: "linux", count: 1 },
      { value: "reseau", count: 2 },
      { value: "web", count: 2 },
    ]);
    expect(c.niveau).toEqual([
      { value: 1, count: 2 },
      { value: 2, count: 2 },
      { value: 3, count: 1 },
    ]);
    expect(c.format).toEqual([
      { value: "scenario", count: 4 },
      { value: "outil", count: 1 },
    ]);
    expect(c.outil).toEqual([
      { value: "nmap", count: 2 },
      { value: "curl", count: 1 },
      { value: "ssh", count: 1 },
      { value: "grep", count: 1 },
    ]);
    expect(c.notion.map((x) => x.value)).toEqual(["reconnaissance", "http", "journaux", "services"]);
    expect(c.statut).toEqual([
      { value: "nouvelle", count: 2 },
      { value: "en-cours", count: 1 },
      { value: "terminee", count: 2 },
    ]);
  });

  it("chaque critère compte en tenant compte des autres, pas de lui-même", () => {
    const c = facetCounts(ITEMS, f({ thematique: ["web"] }));
    // Les autres thématiques gardent leur nombre (« ou » au sein du critère).
    expect(c.thematique).toEqual([
      { value: "linux", count: 1 },
      { value: "reseau", count: 2 },
      { value: "web", count: 2 },
    ]);
    expect(c.niveau).toEqual([
      { value: 1, count: 1 },
      { value: 2, count: 1 },
      { value: 3, count: 0 },
    ]);
    expect(c.statut).toEqual([
      { value: "nouvelle", count: 0 },
      { value: "en-cours", count: 1 },
      { value: "terminee", count: 1 },
    ]);
  });

  it("une valeur choisie qu'aucune mission n'a (adresse tapée à la main) reste listée, à 0", () => {
    const c = facetCounts(ITEMS, f({ thematique: ["windows"], niveau: [4], outil: ["kill"], statut: ["en-cours"] }));
    expect(c.thematique).toEqual([
      { value: "linux", count: 0 }, // niveau 4 : aucune mission
      { value: "reseau", count: 0 },
      { value: "web", count: 0 },
      { value: "windows", count: 0 },
    ]);
    expect(c.niveau.map((x) => x.value)).toEqual([1, 2, 3, 4]);
    expect(c.niveau.find((x) => x.value === 4)).toEqual({ value: 4, count: 0 });
    expect(c.outil.map((x) => x.value)).toEqual(["nmap", "curl", "ssh", "grep", "kill"]);
    // Non choisie et absente : jamais proposée.
    expect(c.thematique.map((x) => x.value)).not.toContain("defense");
    expect(c.format.map((x) => x.value)).toEqual(["scenario", "outil"]);
  });

  it("la recherche compte aussi", () => {
    const c = facetCounts(ITEMS, f({ q: "nmap" }));
    expect(c.thematique).toEqual([
      { value: "linux", count: 0 },
      { value: "reseau", count: 1 },
      { value: "web", count: 1 },
    ]);
  });

  it("sans statut, pas de valeur de statut ; sans mission, rien", () => {
    const sans = ITEMS.map(withoutState);
    expect(facetCounts(sans, emptyFilters()).statut).toEqual([]);
    const vide = facetCounts([], emptyFilters());
    expect(Object.values(vide).every((v) => v.length === 0)).toBe(true);
  });

  it("missions réelles : aucune thématique vide proposée", () => {
    const c = facetCounts(missions, emptyFilters());
    expect(c.thematique.map((x) => x.value)).toEqual(["decouverte", "linux", "reseau", "web"]);
    expect(c.thematique.every((x) => x.count > 0)).toBe(true);
    expect(c.format.map((x) => x.value)).toEqual(["scenario"]);
  });
});

describe("sections", () => {
  it("missions réelles : les deux parcours, dans leur ordre, sans section de thématique", () => {
    const s = sections(missions);
    expect(s.map((x) => [x.kind, x.id, x.titre, ids(x.items)])).toEqual(
      PARCOURS.map((p) => ["parcours", p.id, p.titre, p.missions]),
    );
  });

  it("parcours dans l'ordre du parcours, puis thématiques dans l'ordre du catalogue ; sections vides omises", () => {
    const list = [
      item("x-web", { order: 50, thematique: "web" }),
      item("serveur-oublie", { order: 2, thematique: "reseau" }),
      item("x-reseau", { order: 40, thematique: "reseau" }),
      item("initiation", { order: 0, thematique: "decouverte" }),
      item("x-web-2", { order: 30, thematique: "web" }),
    ];
    const s = sections(list);
    expect(s.map((x) => [x.kind, x.id, ids(x.items)])).toEqual([
      ["parcours", "premiers-pas", ["initiation", "serveur-oublie"]],
      ["thematique", "reseau", ["x-reseau"]],
      ["thematique", "web", ["x-web-2", "x-web"]],
    ]);
    expect(s[1]).toMatchObject({ titre: "Réseau" });
    expect(s.every((x) => x.description.length > 0)).toBe(true);
    expect(sections([])).toEqual([]);
  });
});
