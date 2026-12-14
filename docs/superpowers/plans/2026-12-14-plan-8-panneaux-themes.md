# Plan 8 — Sections redimensionnables et nouveaux thèmes

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Poignées de redimensionnement dans l'Atelier et les missions (ordinateur), et 8 nouveaux thèmes inspirés de VS Code avec coloration syntaxique propre à chaque thème.

**Architecture:** `react-resizable-panels` remplace les largeurs/hauteurs fixes au-dessus du point de rupture `lg` ; les onglets mobiles restent. Les thèmes étendent le système actuel (`themes.ts`, `tokens.ts`, `[data-theme]` de `globals.css`) avec six jetons de couleurs de code.

**Tech Stack:** Next.js 16.5, React, Tailwind v4 (variables CSS), CodeMirror 6, Vitest, Playwright (projets desktop, iPhone 14, iPad).

**Spec:** `docs/superpowers/specs/2026-12-14-panneaux-themes-design.md`

## Global Constraints

- Interface en français, tutoiement ; libellés accessibles en français.
- Tout bouton / élément interactif a un état de survol et un focus visible (test `src/components/ui/hover.test.ts`).
- Aucun redimensionnement sous `lg` : les onglets mobiles actuels restent inchangés.
- Les tailles par défaut reproduisent la mise en page actuelle ; tailles mémorisées dans `localStorage`, par écran et par disposition.
- 13 thèmes : les 5 existants inchangés (`cyberlab`, `noir`, `minuit`, `clair`, `clair-contraste`) + `pitch-black`, `one-dark`, `dracula`, `monokai`, `tokyo-night`, `nord` (sombres), `github-clair`, `solarized-clair` (clairs).
- Contrastes : texte principal et secondaire ≥ 4.5:1, couleurs de code ≥ 4.5:1 sur le fond de l'éditeur (`ardoise`), accent avec texte `encre` dessus ≥ 4.5:1, bordures ≥ 3:1 (mêmes règles que `tokens.test.ts`).
- Pas de migration de base : la colonne `theme` est un texte ; valeur inconnue → thème par défaut.
- e2e : uniquement dans un worktree détaché avec `E2E_PORT=3100` ; ne jamais arrêter les serveurs sur 3000 / 3123.
- Commits : trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Tailles enregistrées absurdes (`localStorage` corrompu, écran devenu plus petit) → retour aux tailles par défaut ou bornées par les minimums, jamais une zone à 0.
2. Passage d'une largeur `lg` à `xl` (sortie en bas ↔ à droite) dans l'Atelier → chaque disposition garde ses propres tailles, pas de mélange.
3. Glisser la poignée pendant qu'un terminal est affiché → le terminal se réadapte (pas de lignes coupées ni de barre de défilement horizontale).
4. Un thème inconnu en base ou en cache (ancien identifiant) → thème par défaut, sans flash.
5. Thème clair : la poignée, la barre de défilement et la sélection du terminal restent visibles.

---

### Task 1: Thèmes — jetons de code et 8 nouveaux thèmes

**Files:**
- Modify: `src/lib/themes.ts`, `src/components/ui/tokens.ts`, `src/app/globals.css`, `src/components/atelier/codemirror.ts`, `src/components/settings/ThemePicker.tsx`
- Test: `src/components/ui/tokens.test.ts`, `src/components/settings/ThemePicker.test.tsx`, `src/components/atelier/codemirror.test.ts`

**Interfaces:**
- Produces: `THEME_IDS` (13 ids ci-dessus, dans cet ordre : les 5 existants puis les 8 nouveaux), `CODE_TOKEN_NAMES = ["code-mot", "code-chaine", "code-nombre", "code-commentaire", "code-fonction", "code-type"] as const`, `codePalettes: Record<ThemeId, Record<CodeTokenName, string>>`, variables CSS `--color-code-*` par thème.

- [ ] **Step 1:** Tests dans `tokens.test.ts` : chaque thème définit les 8 jetons et les 6 jetons de code ; contrastes de la contrainte globale pour les 13 thèmes ; `palettes["pitch-black"].encre === "#000000"` ; `globals.css` déclare, pour chaque `[data-theme]`, les mêmes valeurs que `palettes`/`codePalettes` (miroir, comme aujourd'hui) ; les 5 thèmes existants gardent exactement leurs 8 valeurs actuelles et leurs couleurs de code reproduisent la coloration actuelle (mot-clé et nombre = `sodium`, chaîne = `signal`, commentaire = `brume`, fonction = `papier`, type = `papier`).
- [ ] **Step 2:** Lancer `npx vitest run src/components/ui/tokens.test.ts` → échec.
- [ ] **Step 3:** Ajouter les palettes (valeurs fidèles aux thèmes d'inspiration, ajustées pour passer les contrastes), les blocs `[data-theme]` et `colorScheme`/description française de chaque thème dans `themes.ts`.
- [ ] **Step 4:** `codemirror.ts` : la coloration utilise `var(--color-code-*)` (mots-clés, booléens/nombres, chaînes, commentaires en italique, définitions de fonctions en gras, noms de types/classes). Test : le style de coloration référence ces variables.
- [ ] **Step 5:** `ThemePicker` : deux groupes titrés « Sombres » et « Clairs », chaque option montre un aperçu (fond, texte, accent et une ligne de code colorée). Test : 13 options, 9 dans « Sombres » et 4 dans « Clairs » (selon `colorScheme`), sélection au clavier inchangée.
- [ ] **Step 6:** Vérifier le terminal et la barre de symboles dans les thèmes clairs et Pitch Black (sélection, curseur, barre de défilement lisibles) ; corriger via les jetons si besoin.
- [ ] **Step 7:** `npm test`, `npm run typecheck`, `npm run lint` ; commit `feat(themes): 8 thèmes inspirés de VS Code et coloration de code par thème`.

### Task 2: Sections redimensionnables (Atelier et missions)

**Files:**
- Modify: `package.json` (dépendance `react-resizable-panels`), `src/components/atelier/Atelier.tsx`, `src/components/mission/MissionScreen.tsx`
- Create: `src/components/ui/ResizeHandle.tsx` (poignée commune), éventuellement `src/components/ui/useDesktopLayout.ts` (détection `lg` / `xl`)
- Test: `src/components/ui/ResizeHandle.test.tsx`, tests existants de l'Atelier et de `MissionScreen*`, e2e `e2e/redimensionnement.spec.ts`

**Interfaces:**
- Produces: `<ResizeHandle label: string orientation: "horizontal" | "vertical" />` (rôle `separator`, `aria-label` français, survol/focus visibles, double-clic → tailles par défaut du groupe).
- Identifiants de sauvegarde : `atelier-lg`, `atelier-xl`, `mission`.

- [ ] **Step 1:** Tests unitaires `ResizeHandle` : rôle `separator`, libellé, double-clic appelle la remise aux tailles par défaut ; `hover.test.ts` reste vert.
- [ ] **Step 2:** Atelier : au-dessus de `lg`, groupe horizontal fichiers | (code + sortie) ; la sortie est un sous-groupe vertical en `lg`, horizontal en `xl`. Tailles par défaut = largeurs actuelles (fichiers ≈ 18 rem, sortie 40 %) ; minimums : fichiers ≥ 12 rem, code ≥ 30 %, sortie ≥ 15 %. Sous `lg`, le rendu actuel en onglets est inchangé.
- [ ] **Step 3:** Mission : au-dessus de `lg`, groupe horizontal zone principale | panneau latéral ; défaut = largeurs actuelles (20 rem en `lg`, 26 rem en `xl`, 30 rem en `2xl`, converties en %), minimums : zone principale ≥ 40 %, panneau ≥ 16 rem.
- [ ] **Step 4:** Tailles enregistrées invalides → bornées ou ignorées (Review Focus 1, 2) ; le terminal se réadapte à chaque changement de taille (Review Focus 3).
- [ ] **Step 5:** e2e `redimensionnement.spec.ts` (projet desktop) : glisser chaque poignée change la taille, la taille survit à un rechargement, double-clic revient au défaut, flèches du clavier déplacent la poignée ; projet iPhone 14 : aucune poignée, onglets présents.
- [ ] **Step 6:** `npm test` deux fois, typecheck, lint, build, e2e complet en worktree détaché sur 3100 ; commit `feat(affichage): sections redimensionnables dans l'Atelier et les missions`.
