# Plan 9 — Catalogue de missions

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Classer chaque mission (thématique, niveau, format, étiquettes, parcours), offrir une page `/missions` avec recherche et filtres, et recentrer l'accueil sur la reprise et les parcours.

**Architecture:** Le catalogue vit dans le code : vocabulaire, thématiques et parcours dans `src/catalogue/`, critères déclarés dans chaque `mission.ts`. Un module pur (`src/catalogue/search.ts`, `filters.ts`) fait recherche, filtres, comptes et sections ; la page `/missions` reçoit le tableau de bord du serveur et filtre dans le navigateur, l'état étant porté par l'adresse.

**Tech Stack:** Next.js 16.5 (App Router, cacheComponents), React, Tailwind v4, Vitest, Playwright (desktop, iPhone 14, iPad).

**Spec:** `docs/superpowers/specs/2026-12-14-catalogue-missions-design.md`

## Global Constraints

- Interface en français, tutoiement ; survol et focus visibles sur tout élément interactif (`src/components/ui/hover.test.ts`).
- Thématiques (id → libellé) : `decouverte` Découverte, `linux` Linux et système, `reseau` Réseau, `web` Web, `crypto` Mots de passe et cryptographie, `traces` Analyse de traces, `programmation` Programmation et automatisation, `windows` Windows et Active Directory, `defense` Défense et durcissement.
- Niveaux : 1 Débutant, 2 Intermédiaire, 3 Avancé, 4 Expert. Formats : `scenario` Scénario, `outil` Atelier outil. Statuts : `nouvelle` À faire, `en-cours` En cours, `terminee` Terminée.
- Paramètres d'adresse : `q`, `thematique`, `niveau`, `format`, `outil`, `notion`, `statut` (valeurs séparées par des virgules ; valeur inconnue ignorée).
- Au sein d'un critère : « ou » ; entre critères : « et ». Seules les valeurs présentes dans au moins une mission sont proposées, avec leur nombre.
- Parcours : `premiers-pas` « Premiers pas » (initiation, boulangerie, serveur-oublie) ; `bases-linux` « Bases Linux » (les 6 missions Linux dans l'ordre actuel).
- Comportement inchangé : thématique `linux` ⇒ pas de correction et onglet Code sur un exemple bash ; XP et progression inchangées, aucune migration.
- e2e : worktree détaché, `E2E_PORT=3100` ; ne jamais arrêter les serveurs sur 3000 / 3123. Commits avec `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Adresse fabriquée (`?niveau=9&thematique=xx,web&q=<très long>`) → valeurs inconnues ignorées, `q` tronqué à 100 caractères, jamais d'erreur.
2. Recherche avec accents, majuscules, apostrophes et espaces multiples (« Élévation  d'privilèges ») → même résultat que la forme simple.
3. Filtres qui ne laissent aucun résultat puis bouton Retour du navigateur → l'état précédent revient, résultats compris.
4. Joueur sans aucune partie et joueur ayant tout terminé → accueil cohérent (Premiers pas mis en avant / message « tout terminé »), aucun bloc vide affiché.
5. Mobile : panneau de filtres ouvert, clavier ouvert dans la recherche → le bouton « Voir N missions » reste atteignable, le focus revient au bouton d'ouverture à la fermeture.

---

### Task 1: Modèle du catalogue et classement des missions

**Files:**
- Create: `src/catalogue/thematiques.ts`, `src/catalogue/etiquettes.ts`, `src/catalogue/parcours.ts`, `src/catalogue/catalogue.test.ts`
- Modify: `src/engine/game/missionTypes.ts` (remplace `domain`/`difficulty`), les 9 `src/missions/*/mission.ts`, `src/missions/missions.test.ts`, `src/engine/testing/fixMission.ts`, `src/components/mission/MissionScreen.tsx:219`, `src/server/progress.ts` (+ tests), `src/components/home/MissionCard.tsx` (+ test, affichage minimal : libellé de thématique et niveau sur 4)

**Interfaces:**
- Produces : `ThematiqueId`, `THEMATIQUES: { id, label, description }[]` ; `Niveau = 1|2|3|4`, `NIVEAU_LABEL` ; `Format = "scenario"|"outil"`, `FORMAT_LABEL` ; `EtiquetteId`, `ETIQUETTES: { id, label, type: "outil"|"notion", synonymes: string[] }[]` ; `ParcoursId`, `PARCOURS: { id, titre, description, missions: string[] }[]` ; `parcoursOf(missionId): { parcours, position, total } | undefined`.
- `MissionDefinition` : champs `thematique: ThematiqueId`, `niveau: Niveau`, `format: Format`, `etiquettes: EtiquetteId[]` (1 à 8), à la place de `domain` et `difficulty`.
- `DashboardMission` (progress.ts) expose `thematique`, `niveau`, `format`, `etiquettes`, `updatedAt: number | null` (dernière mise à jour de la partie en cours) en plus de l'existant.

- [ ] **Step 1:** `catalogue.test.ts` : chaque mission a une thématique, un niveau, un format connus et 1 à 8 étiquettes connues sans doublon ; chaque étiquette du vocabulaire a un libellé, un type et des synonymes en minuscules ; chaque parcours cite des missions existantes, une mission n'est que dans un parcours ; les deux parcours de la contrainte globale existent dans cet ordre ; le classement du tableau de la conception est respecté.
- [ ] **Step 2:** Lancer `npx vitest run src/catalogue` → échec.
- [ ] **Step 3:** Créer les trois fichiers, migrer le type et les 9 missions (étiquettes d'après les commandes et notions réellement pratiquées dans chaque mission), remplacer chaque usage de `domain`/`difficulty` (règle linux, bash par défaut, dashboard, carte, mission factice des tests).
- [ ] **Step 4:** `npm test`, typecheck, lint → vert ; commit `feat(catalogue): thématiques, niveaux, formats, étiquettes et parcours`.

### Task 2: Recherche, filtres et sections (module pur)

**Files:**
- Create: `src/catalogue/search.ts`, `src/catalogue/filters.ts`, `src/catalogue/search.test.ts`, `src/catalogue/filters.test.ts`

**Interfaces:**
- Consumes : Task 1.
- Produces :
  - `normalize(text: string): string` (minuscules, sans accents, apostrophes et ponctuation → espace, espaces fusionnés) ;
  - `searchMissions<T extends CatalogueItem>(items: T[], q: string): { item: T; score: number }[]` — champs : titre, résumé, libellé de thématique, libellés et synonymes des étiquettes ; préfixe accepté ; tolérance d'une faute (distance d'édition 1) sur les mots de ≥ 5 lettres ; résultats triés par score décroissant puis ordre ;
  - `type Filters = { q: string; thematique: ThematiqueId[]; niveau: Niveau[]; format: Format[]; outil: EtiquetteId[]; notion: EtiquetteId[]; statut: Statut[] }` ;
  - `parseFilters(params: URLSearchParams): Filters` et `serializeFilters(f: Filters): string` (aller-retour stable, valeurs inconnues ignorées, `q` ≤ 100 caractères) ;
  - `applyFilters<T>(items: T[], f: Filters): T[]` ; `facetCounts(items, f)` : pour chaque critère, les valeurs présentes et leur nombre en tenant compte des autres critères ;
  - `sections(items): { kind: "parcours" | "thematique"; id; titre; items }[]` (parcours dans l'ordre de `PARCOURS`, puis thématiques dans l'ordre de `THEMATIQUES` pour les missions hors parcours, sections vides omises).

- [ ] **Step 1:** Tests : « reseau » trouve « Réseau » ; « nma » trouve une mission étiquetée nmap ; « permision » trouve « permissions » ; « sqli » trouve l'étiquette injection SQL via synonyme ; « ab » (< 5 lettres) n'active pas la tolérance ; Review Focus 1 et 2 ; ou/et entre critères ; `facetCounts` n'annonce pas de valeur absente ; aller-retour `parseFilters(serializeFilters(f))` ; sections dans l'ordre et sans vide.
- [ ] **Step 2:** `npx vitest run src/catalogue` → échec ; implémenter (code maison, pas de dépendance) ; → vert.
- [ ] **Step 3:** Commit `feat(catalogue): recherche et filtres`.

### Task 3: Page Missions

**Files:**
- Create: `src/app/(app)/missions/page.tsx`, `src/components/catalogue/{Catalogue,SearchBox,FilterBar,FilterSheet,ResultList,SectionList}.tsx` (+ tests)
- Modify: `src/components/home/MissionCard.tsx` (carte complète de la conception, objectif 5), `src/components/shell/SidebarNav.tsx` (Accueil `/`, Missions `/missions` actif aussi sur `/missions/<id>`, Atelier, Paramètres ; icône Accueil), `e2e/navigation.spec.ts`
- Create: `e2e/catalogue.spec.ts`

**Interfaces:** Consumes Tasks 1–2 ; la page serveur charge le tableau de bord (comme l'accueil, sous `<Suspense>` avec `connection()`), le composant client lit et écrit l'adresse (`useSearchParams`, `router.replace` pendant la frappe avec un délai d'environ 200 ms, `router.push` pour un changement de filtre).

- [ ] **Step 1:** Tests composants : saisie → résultats et annonce du nombre (`aria-live="polite"`) ; filtre coché → adresse mise à jour ; « Effacer les filtres » ; aucun résultat → message et bouton ; sans filtre → sections parcours (« 2/6 ») puis thématiques ; carte : thématique, niveau, format, ≤ 4 étiquettes, statut, XP, parcours.
- [ ] **Step 2:** Implémenter ; sur mobile, `FilterSheet` (dialogue accessible montant du bas, « Voir N missions », focus rendu au bouton d'ouverture) ; sur ordinateur, `FilterBar` (listes déroulantes à cases à cocher, dans le style actuel).
- [ ] **Step 3:** e2e `catalogue.spec.ts` (3 projets) : recherche « nmap », filtre Linux + Débutant, Retour du navigateur (Review Focus 3), lien partagé rechargé, panneau mobile (Review Focus 5) ; adapter `navigation.spec.ts`.
- [ ] **Step 4:** `npm test` ×2, typecheck, lint, build, e2e complet ; commit `feat(catalogue): page Missions avec recherche et filtres`.

### Task 4: Accueil recentré

**Files:**
- Modify: `src/app/(app)/page.tsx`, `src/components/home/PlayerSummary.tsx` (si besoin), tests et e2e concernés (`progression.spec.ts`, `campagne.spec.ts`, `initiation.spec.ts` s'ils passent par la grille de l'accueil)
- Create: `src/components/home/{ResumeList,ParcoursList}.tsx` (+ tests)

**Interfaces:** Consumes Task 1 (`updatedAt`, `parcoursOf`, `PARCOURS`).

- [ ] **Step 1:** Tests : « Reprendre » = missions `en-cours` triées par `updatedAt` décroissant, au plus 3, masqué si vide ; « Tes parcours » = progression de chaque parcours et lien vers la prochaine mission non terminée, parcours terminé marqué « Terminé » ; nouveau joueur (toutes `nouvelle`) → « Premiers pas » mis en avant ; tout terminé → message actuel de `PlayerSummary` ; lien « Toutes les missions » vers `/missions` (Review Focus 4).
- [ ] **Step 2:** Implémenter ; retirer la grille de l'accueil ; mettre à jour les e2e qui ouvraient une mission depuis l'accueil (passer par `/missions` ou les liens « Reprendre »/parcours).
- [ ] **Step 3:** `npm test` ×2, typecheck, lint, build, e2e complet ; commit `feat(accueil): reprise et parcours`.
