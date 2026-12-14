/**
 * Données et doublures des tests du catalogue (jamais importé par l'application).
 *
 * `useSearchParams` de Next suit l'adresse, y compris `history.pushState` / `replaceState` (intégrés au
 * routeur) et le bouton Retour : la doublure lit `window.location.search` et se met à jour sur `popstate` et
 * sur l'événement `ADDRESS_EVENT` que `trackHistory` émet après chaque écriture.
 */
import type { DashboardMission } from "@/server/progress";

export const ADDRESS_EVENT = "test:adresse";

/** Fait émettre `ADDRESS_EVENT` à `pushState` / `replaceState` ; renvoie la fonction qui rétablit l'original. */
export function trackHistory(): () => void {
  const { pushState, replaceState } = window.history;
  window.history.pushState = function (...args: Parameters<History["pushState"]>) {
    pushState.apply(this, args);
    window.dispatchEvent(new Event(ADDRESS_EVENT));
  };
  window.history.replaceState = function (...args: Parameters<History["replaceState"]>) {
    replaceState.apply(this, args);
    window.dispatchEvent(new Event(ADDRESS_EVENT));
  };
  return () => {
    window.history.pushState = pushState;
    window.history.replaceState = replaceState;
  };
}

export function subscribeAddress(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  window.addEventListener(ADDRESS_EVENT, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(ADDRESS_EVENT, onChange);
  };
}

const base: Omit<DashboardMission, "id" | "title" | "order" | "thematique" | "niveau" | "etiquettes" | "summary"> = {
  format: "scenario",
  state: "nouvelle",
  run: null,
  updatedAt: null,
  completedAt: null,
  xp: 0,
  maxXp: 175,
  paths: { found: 0, total: 1 },
  fix: null,
};

const done = (xp: number): Partial<DashboardMission> => ({
  state: "terminee",
  run: { done: 5, total: 5, captured: true },
  completedAt: "2026-12-08T10:00:00.000Z",
  xp,
  paths: { found: 1, total: 1 },
});

/** Les 9 missions actuelles (critères réels), deux missions Linux terminées, une en cours. */
export const MISSIONS: DashboardMission[] = [
  {
    ...base,
    id: "initiation",
    title: "Premier contact",
    order: 0,
    thematique: "decouverte",
    niveau: 1,
    etiquettes: ["reconnaissance", "http", "fuite-information", "identifiants-faibles", "durcissement", "nmap", "curl"],
    summary: "Audit d'une agence web.",
    fix: "a-faire",
  },
  {
    ...base,
    id: "boulangerie",
    title: "La boulangerie en ligne",
    order: 1,
    thematique: "web",
    niveau: 1,
    etiquettes: ["reconnaissance", "http", "fichiers-exposes", "identifiants-faibles", "en-tetes-securite", "durcissement", "nmap", "curl"],
    summary: "Le site d'une boulangerie.",
    fix: "a-faire",
  },
  {
    ...base,
    id: "serveur-oublie",
    title: "Le serveur oublié",
    order: 2,
    thematique: "reseau",
    niveau: 2,
    etiquettes: ["reconnaissance", "fichiers-exposes", "cles-ssh", "identifiants-faibles", "durcissement", "nmap", "ftp", "ssh"],
    summary: "Un serveur que tout le monde a oublié.",
    fix: "a-faire",
  },
  {
    ...base,
    ...done(80),
    id: "linux-reperes",
    title: "Premiers pas sur le poste",
    order: 10,
    thematique: "linux",
    niveau: 1,
    etiquettes: ["arborescence", "find"],
    summary: "Te repérer sur un poste Linux.",
  },
  {
    ...base,
    ...done(120),
    id: "linux-journaux",
    title: "Les journaux du serveur",
    order: 11,
    thematique: "linux",
    niveau: 2,
    etiquettes: ["journaux", "force-brute", "tubes", "extraction-donnees", "grep", "awk", "sort"],
    summary: "Lire les journaux.",
  },
  {
    ...base,
    id: "linux-droits",
    title: "Droits et comptes",
    order: 12,
    thematique: "linux",
    niveau: 2,
    etiquettes: ["droits", "chmod", "sudo", "curl"],
    summary: "Droits des fichiers.",
    state: "en-cours",
    run: { done: 2, total: 5, captured: false },
    updatedAt: 1_765_000_000_000,
  },
  {
    ...base,
    id: "linux-processus",
    title: "Processus et services",
    order: 13,
    thematique: "linux",
    niveau: 2,
    etiquettes: ["processus", "taches-planifiees", "services", "ps", "kill", "sudo", "curl"],
    summary: "Processus.",
  },
  {
    ...base,
    id: "linux-donnees",
    title: "Transformer des données",
    order: 14,
    thematique: "linux",
    niveau: 2,
    etiquettes: ["integrite", "sauvegardes", "extraction-donnees", "tubes", "sha256sum", "grep", "awk", "sed"],
    summary: "Données.",
  },
  {
    ...base,
    id: "linux-script",
    title: "Automatiser",
    order: 15,
    thematique: "linux",
    niveau: 2,
    etiquettes: ["scripts", "bash", "ping", "chmod"],
    summary: "Scripts.",
  },
];
