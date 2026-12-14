/**
 * Parcours : suites ordonnées de missions (identifiants de `src/missions`). Une mission appartient à zéro ou
 * un parcours ; aucun n'impose d'ordre au joueur (toutes les missions restent ouvertes). Vérifié par
 * `catalogue.test.ts` (missions existantes, une mission dans un seul parcours).
 */

const DEFS = [
  {
    id: "premiers-pas",
    titre: "Premiers pas",
    description: "Trois missions pour découvrir le terminal, la reconnaissance et tes premières failles, du site d'une agence à un serveur oublié.",
    missions: ["initiation", "boulangerie", "serveur-oublie"],
  },
  {
    id: "bases-linux",
    titre: "Bases Linux",
    description: "Six missions pour te repérer sur un poste Linux et l'administrer : fichiers, journaux, droits, processus, données et scripts.",
    missions: ["linux-reperes", "linux-journaux", "linux-droits", "linux-processus", "linux-donnees", "linux-script"],
  },
] as const;

export type ParcoursId = (typeof DEFS)[number]["id"];

export interface Parcours {
  id: ParcoursId;
  titre: string;
  description: string;
  /** Identifiants des missions, dans l'ordre du parcours. */
  missions: string[];
}

/** Les parcours, dans l'ordre d'affichage. */
export const PARCOURS: Parcours[] = DEFS.map((d) => ({ ...d, missions: [...d.missions] }));

/** Parcours d'une mission et sa place (`position` à partir de 1, sur `total`) ; `undefined` hors parcours. */
export function parcoursOf(missionId: string): { parcours: Parcours; position: number; total: number } | undefined {
  for (const parcours of PARCOURS) {
    const at = parcours.missions.indexOf(missionId);
    if (at >= 0) return { parcours, position: at + 1, total: parcours.missions.length };
  }
  return undefined;
}
