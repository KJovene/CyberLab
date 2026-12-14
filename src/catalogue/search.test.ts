import { describe, expect, it } from "vitest";
import type { MissionDefinition } from "@/engine/game/missionTypes";
import { missions } from "@/missions";
import type { DashboardMission } from "@/server/progress";
import { ETIQUETTES, type Etiquette, type EtiquetteId } from "./etiquettes";
import { hasQuery, normalize, searchMissions, type CatalogueItem } from "./search";
import { THEMATIQUE_LABEL } from "./thematiques";

// Les deux formes réelles d'une mission satisfont `CatalogueItem` (vérifié à la compilation).
const fromDashboard = (m: DashboardMission): CatalogueItem => m;
const fromDefinition = (m: MissionDefinition): CatalogueItem => m;
void fromDashboard;
void fromDefinition;

const LABEL = new Map<string, string>(ETIQUETTES.map((e) => [e.id, e.label]));
const ids = (r: { item: { id: string } }[]) => r.map((x) => x.item.id);

function item(id: string, over: Partial<CatalogueItem> = {}): CatalogueItem {
  return { id, title: id, summary: "", order: 0, thematique: "decouverte", niveau: 1, format: "scenario", etiquettes: [], ...over };
}

/** Vocabulaire de test (identifiants hors du vocabulaire réel). */
const etiq = (id: string, label: string, synonymes: string[], type: "outil" | "notion" = "notion"): Etiquette => ({
  id: id as EtiquetteId,
  label,
  type,
  synonymes,
});
const VOCAB: Etiquette[] = [
  etiq("injection-sql", "Injection SQL", ["sqli", "injection de code"]),
  etiq("changer-identite", "Changer d'identité", ["su", "for", "authorized_keys"], "outil"),
  etiq("droits", "Droits", ["permissions", "mot de passe"]),
  etiq("nmap", "nmap", ["scan de ports"], "outil"),
  etiq("faille-code", "Faille de code", ["injection html"]),
];
const tag = (...e: string[]) => e as EtiquetteId[];

describe("normalize", () => {
  it("minuscules, sans accents, apostrophes et ponctuation en espaces, espaces fusionnés", () => {
    expect(normalize("Élévation  d'privilèges")).toBe("elevation d privileges");
    expect(normalize("  L’ÉCOLE — Œuvre !  ")).toBe("l ecole oeuvre");
    expect(normalize("auth.log /var/log x-frame-options id_rsa")).toBe("auth log var log x frame options id rsa");
    expect(normalize("Réseau")).toBe("reseau");
    expect(normalize("")).toBe("");
    expect(normalize("  ,;'’  ")).toBe("");
  });
});

describe("searchMissions : missions réelles", () => {
  it("« reseau » trouve la thématique Réseau, quelle que soit la casse ou l'accent", () => {
    for (const q of ["reseau", "Réseau", "RÉSEAU", "  réseau  "]) {
      const r = searchMissions(missions, q);
      expect(ids(r)[0], q).toBe("serveur-oublie");
    }
    expect(THEMATIQUE_LABEL.reseau).toBe("Réseau");
  });

  it("« nma » (préfixe) trouve les missions étiquetées nmap", () => {
    const nmap = missions.filter((m) => m.etiquettes.includes("nmap")).map((m) => m.id);
    expect(nmap.length).toBeGreaterThan(0);
    expect(ids(searchMissions(missions, "nma")).sort()).toEqual([...nmap].sort());
  });

  it("« permision » (une faute) trouve la mission aux permissions", () => {
    expect(ids(searchMissions(missions, "permision"))).toContain("linux-droits");
  });

  it("« grep » trouve les deux missions qui le pratiquent", () => {
    const r = ids(searchMissions(missions, "grep"));
    expect(r).toContain("linux-journaux");
    expect(r).toContain("linux-donnees");
  });

  it("« s » ne ramène que des titres et libellés, les titres d'abord", () => {
    const r = searchMissions(missions, "s");
    const titleHit = (m: CatalogueItem) => normalize(m.title).split(" ").some((w) => w.length > 1 && w.startsWith("s"));
    const firstOther = r.findIndex((x) => !titleHit(x.item));
    expect(firstOther).toBeGreaterThan(0);
    for (const x of r.slice(firstOther)) expect(titleHit(x.item), x.item.id).toBe(false);
    // Rien par résumé ni synonyme : chaque résultat a un mot en « s » dans son titre, sa thématique ou ses étiquettes.
    for (const { item: m } of r) {
      const labels = [m.title, THEMATIQUE_LABEL[m.thematique], ...m.etiquettes.map((id) => LABEL.get(id) ?? "")]
        .map(normalize)
        .join(" ");
      expect(labels.split(" ").some((w) => w.length > 1 && w.startsWith("s")), m.id).toBe(true);
    }
  });

  it("« su » : le titre passe devant, et les missions étiquetées sudo/su sont trouvées", () => {
    const r = searchMissions(missions, "su");
    expect(r[0].item.id).toBe("linux-reperes"); // « Premiers pas sur le poste »
    const sudo = missions.filter((m) => m.etiquettes.includes("sudo")).map((m) => m.id);
    expect(sudo.length).toBeGreaterThan(0);
    for (const id of sudo) expect(ids(r)).toContain(id);
  });

  it("synonymes courts : « cd » trouve l'arborescence, « c » non", () => {
    expect(ids(searchMissions(missions, "cd"))).toContain("linux-reperes");
    expect(ids(searchMissions(missions, "c"))).not.toContain("linux-reperes");
  });

  it("mots vides seuls (« le », « la les ») : comme une recherche vide, jamais « aucune mission »", () => {
    const all = searchMissions(missions, "");
    for (const q of ["le", "la", "les", "Le ", "la les", "de la"]) {
      expect(hasQuery(q), q).toBe(false);
      expect(searchMissions(missions, q), q).toEqual(all);
    }
  });

  it("« le s » : le mot vide est écarté, reste le préfixe « s »", () => {
    expect(hasQuery("le s")).toBe(true);
    const r = searchMissions(missions, "le s");
    expect(r.length).toBeGreaterThan(0);
    expect(r).toEqual(searchMissions(missions, "s"));
  });

  it("« les journaux » trouve la mission aux journaux", () => {
    expect(ids(searchMissions(missions, "les journaux"))[0]).toBe("linux-journaux");
  });

  it("« la boulangerie » tapée lettre à lettre : la boulangerie toujours trouvée (ou pas encore de recherche)", () => {
    const q = "la boulangerie";
    for (let i = 1; i <= q.length; i++) {
      const typed = q.slice(0, i);
      if (!hasQuery(typed)) continue;
      expect(ids(searchMissions(missions, typed)), typed).toContain("boulangerie");
    }
  });
});

describe("searchMissions : correspondances", () => {
  const items = [
    item("sql", { order: 1, title: "Le formulaire bavard", etiquettes: tag("injection-sql") }),
    item("ident", { order: 2, title: "Une identité d'emprunt", etiquettes: tag("changer-identite") }),
    item("droits", { order: 3, title: "Fichiers ouverts", etiquettes: tag("droits") }),
    item("scan", { order: 4, title: "Le grand balayage", etiquettes: tag("nmap") }),
  ];
  const search = (q: string) => ids(searchMissions(items, q, VOCAB));

  it("« sqli » trouve l'étiquette injection SQL par son synonyme", () => {
    expect(search("sqli")).toEqual(["sql"]);
    expect(search("SQLi")).toEqual(["sql"]);
  });

  it("synonyme court : seulement comme mot entier de la requête", () => {
    expect(search("su")).toEqual(["ident"]);
    expect(search("for")).toContain("ident");
    expect(search("fo")).not.toContain("ident"); // préfixe d'un synonyme court
    expect(search("sudo")).not.toContain("ident"); // « su » n'est pas un préfixe de la requête
    expect(search("s")).not.toContain("ident"); // une lettre : jamais par synonyme
  });

  it("synonyme long : préfixe accepté ; ponctuation ignorée", () => {
    expect(search("autho")).toEqual(["ident"]);
    expect(search("authorized_keys")).toEqual(["ident"]);
    expect(search("authorized-keys")).toEqual(["ident"]);
  });

  it("plusieurs mots : tous doivent se retrouver (« et »), mots vides ignorés", () => {
    expect(search("scan ports")).toEqual(["scan"]);
    expect(search("scan de ports")).toEqual(["scan"]);
    expect(search("mot de passe")).toEqual(["droits"]);
    expect(search("scan sqli")).toEqual([]);
  });

  it("tolérance d'une faute sur les mots d'au moins 5 lettres seulement", () => {
    expect(search("permision")).toEqual(["droits"]); // lettre manquante, sur un préfixe
    expect(search("permissoins")).toEqual(["droits"]); // deux lettres inversées
    expect(search("permixsions")).toEqual(["droits"]); // une lettre remplacée
    expect(search("balaiage")).toEqual(["scan"]);
    const few = [item("ap", { title: "Apache" }), item("nm", { title: "nmap" })];
    expect(ids(searchMissions(few, "ab", VOCAB))).toEqual([]); // < 5 lettres : pas de tolérance
    expect(ids(searchMissions(few, "nmpa", VOCAB))).toEqual([]);
    expect(ids(searchMissions(few, "apach", VOCAB))).toEqual(["ap"]); // préfixe exact
    expect(ids(searchMissions(few, "apaxhe", VOCAB))).toEqual(["ap"]); // 6 lettres, une faute
    expect(ids(searchMissions(few, "apaxxe", VOCAB))).toEqual([]); // deux fautes
  });

  it("Review Focus 2 : accents, majuscules, apostrophes et espaces multiples donnent le même résultat", () => {
    const list = [
      item("a", { order: 1, title: "Monter en droits", summary: "Une élévation de privilèges via sudo." }),
      item("b", { order: 2, title: "Autre chose", summary: "Des privilèges mal rangés." }),
      item("c", { order: 3, title: "Élévation", summary: "Rien à voir." }),
    ];
    const ref = searchMissions(list, "elevation privileges", VOCAB);
    expect(ids(ref)).toEqual(["a"]);
    for (const q of ["Élévation  d'privilèges", "ÉLÉVATION D’PRIVILÈGES", "élévation de privilèges", "  elevation,privileges "]) {
      expect(searchMissions(list, q, VOCAB), q).toEqual(ref);
    }
  });

  it("requête vide ou sans mot : tout, score 0, dans l'ordre", () => {
    const shuffled = [items[2], items[0], items[3], items[1]];
    for (const q of ["", "   ", " ' , "]) {
      const r = searchMissions(shuffled, q, VOCAB);
      expect(ids(r), q).toEqual(["sql", "ident", "droits", "scan"]);
      expect(r.every((x) => x.score === 0)).toBe(true);
    }
  });

  it("champs gardés en cache : résultats identiques d'un appel à l'autre, et propres à chaque vocabulaire", () => {
    const first = searchMissions(items, "sqli", VOCAB);
    expect(searchMissions(items, "sqli", VOCAB)).toEqual(first);
    // Mêmes éléments, vocabulaire réel : « injection-sql » n'y existe pas, « nmap » si.
    expect(ids(searchMissions(items, "sqli"))).toEqual([]);
    expect(ids(searchMissions(items, "nmap"))).toEqual(["scan"]);
    expect(ids(searchMissions(items, "sqli", VOCAB))).toEqual(["sql"]);
    // Missions réelles : deux passes donnent la même chose.
    for (const q of ["s", "su", "reseau", "permision", "grep"]) {
      expect(searchMissions(missions, q), q).toEqual(searchMissions(missions, q));
    }
  });

  it("mots répétés comptés une fois ; requête très longue sans erreur", () => {
    expect(searchMissions(items, "sqli sqli", VOCAB)).toEqual(searchMissions(items, "sqli", VOCAB));
    expect(() => searchMissions(items, "x".repeat(100_000), VOCAB)).not.toThrow();
    expect(() => searchMissions(items, "abcde ".repeat(20_000), VOCAB)).not.toThrow();
  });
});

describe("searchMissions : classement", () => {
  const rank = (list: CatalogueItem[], q: string) => ids(searchMissions(list, q, VOCAB));

  it("mot entier avant préfixe, dans le titre comme dans le résumé", () => {
    expect(rank([item("pre", { order: 1, title: "Nmapper" }), item("exact", { order: 2, title: "Le scan nmap" })], "nmap")).toEqual(["exact", "pre"]);
    expect(
      rank([item("pre", { order: 1, summary: "un journalier" }), item("exact", { order: 2, summary: "un journal" })], "journal"),
    ).toEqual(["exact", "pre"]);
  });

  it("titre, puis libellé d'étiquette, puis résumé, puis synonyme", () => {
    const list = [
      item("syn", { order: 1, etiquettes: tag("faille-code") }), // synonyme « injection html »
      item("resume", { order: 2, summary: "Une injection bien cachée." }),
      item("label", { order: 3, etiquettes: tag("injection-sql") }), // libellé « Injection SQL » (et synonyme)
      item("titre", { order: 4, title: "Injection" }),
    ];
    expect(rank(list, "injection")).toEqual(["titre", "label", "resume", "syn"]);
  });

  it("titre en préfixe avant synonyme exact (« su » ne noie pas les titres)", () => {
    const list = [item("syn", { order: 1, etiquettes: tag("changer-identite") }), item("titre", { order: 2, title: "Sur le pont" })];
    expect(rank(list, "su")).toEqual(["titre", "syn"]);
  });

  it("faute de frappe après correspondance exacte", () => {
    const list = [item("faute", { order: 1, title: "Les journaux" }), item("exact", { order: 2, title: "Le journal" })];
    expect(rank(list, "journal")).toEqual(["exact", "faute"]);
  });

  it("à score égal, ordre des missions", () => {
    const list = [item("b", { order: 2, title: "nmap" }), item("a", { order: 1, title: "nmap" })];
    const r = searchMissions(list, "nmap", VOCAB);
    expect(ids(r)).toEqual(["a", "b"]);
    expect(r[0].score).toBe(r[1].score);
  });

  it("plusieurs mots : les scores s'additionnent", () => {
    const list = [
      item("un", { order: 1, title: "scan", summary: "ports" }),
      item("deux", { order: 2, title: "scan des ports" }),
    ];
    expect(rank(list, "scan ports")).toEqual(["deux", "un"]);
  });
});
