import { ETIQUETTES } from "@/catalogue/etiquettes";
import { STATUT_LABEL, type Criterion, type Filters } from "@/catalogue/filters";
import { FORMAT_LABEL, NIVEAU_LABEL, THEMATIQUE_LABEL } from "@/catalogue/thematiques";

/** Nom de chaque critère dans l'interface (« thématique » : pas de confusion avec les thèmes visuels). */
export const CRITERION_LABEL: Record<Criterion, string> = {
  thematique: "Thématique",
  niveau: "Niveau",
  format: "Format",
  outil: "Outil",
  notion: "Notion",
  statut: "Statut",
};

const ETIQUETTE_LABEL: Record<string, string> = Object.fromEntries(ETIQUETTES.map((e) => [e.id, e.label]));

export type CriterionValue = Filters[Criterion][number];

/** Libellé affiché d'une valeur d'un critère. */
export function valueLabel(c: Criterion, v: CriterionValue): string {
  switch (c) {
    case "thematique":
      return THEMATIQUE_LABEL[v as keyof typeof THEMATIQUE_LABEL];
    case "niveau":
      return NIVEAU_LABEL[v as keyof typeof NIVEAU_LABEL];
    case "format":
      return FORMAT_LABEL[v as keyof typeof FORMAT_LABEL];
    case "outil":
    case "notion":
      return ETIQUETTE_LABEL[v as string] ?? String(v);
    case "statut":
      return STATUT_LABEL[v as keyof typeof STATUT_LABEL];
  }
}

/** « 0 mission », « 1 mission », « 2 missions ». */
export function missionCount(n: number): string {
  return `${n} mission${n > 1 ? "s" : ""}`;
}
