# CyberLab — Plan 2 : identité visuelle et UX mobile

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Donner à CyberLab son identité visuelle (jetons, polices, composants de base), restyler l'accueil, l'écran de mission et le terminal, ajouter le bandeau de périmètre et corriger les points d'UX mobile relevés au plan 1.

**Architecture:** Jetons de design dans `src/app/globals.css` (`@theme` Tailwind v4) doublés d'un module `src/components/ui/tokens.ts` vérifié par test (contraste WCAG + cohérence avec le CSS). Petits composants réutilisables dans `src/components/ui/` pour les plans suivants. Le périmètre autorisé devient une donnée de mission (`scope`).

**Tech Stack:** Next.js 16 · Tailwind CSS v4 · next/font/google (Atkinson Hyperlegible Next / Mono) · Vitest · Playwright.

**Spec:** `docs/superpowers/specs/2026-12-08-identite-visuelle-design.md` (complète `docs/superpowers/specs/2026-12-08-cyberlab-design.md`)

## Global Constraints

- Couleurs exactes : Encre `#0F1B2D`, Ardoise `#17263C`, Trait `#5D7290`, Brume `#A9B7C9`, Papier `#E8EDF3`, Sodium `#F2A93B`, Signal `#6CCB9F`, Alerte `#F07167`. Aucune autre couleur (plus de classes `zinc-*`, `emerald-*`, `sky-*`, `amber-*`, `red-*` dans `src/`) ; nuances par opacité autorisées (`bg-sodium/15`).
- Polices : Atkinson Hyperlegible Next (interface, `--font-sans`), Atkinson Hyperlegible Mono (`--font-mono`) via `next/font/google`.
- Texte courant 16 px ; champs de saisie ≥ 16 px ; cibles tactiles ≥ 44 px ; focus visible (anneau Sodium 2 px) ; `prefers-reduced-motion` respecté.
- Pas d'étiquettes en capitales, pas d'ombres portées, pas de « → » ajouté aux libellés, pas de dégradés décoratifs.
- La page de mission ne défile jamais (test e2e existant) ; tous les tests existants restent verts (adapter les sélecteurs si des libellés changent, sans affaiblir les assertions).
- Interface en français, tutoiement.

## Review Focus

1. **Contraste** de chaque paire texte/fond réellement utilisée (ex. Brume sur Ardoise, Encre sur Sodium) ≥ 4.5:1 → test tâche 1.
2. **Clavier virtuel sur tablette** (iPad portrait, `pointer: coarse`, largeur ≥ 768) : la barre de touches est visible → test tâche 3 (règle CSS) + e2e tâche 4.
3. **Périmètre à plusieurs adresses** (une mission future en aura plusieurs) : le bandeau reste lisible sur mobile (retour à la ligne, pas de débordement horizontal) → test tâche 2.
4. **Session longue** (> 2 000 lignes) : le terminal reste fluide et ne garde que les 2 000 dernières lignes → test tâche 3.
5. **Briefing replié après la première commande** sans perdre son contenu (toujours accessible en un tap) → test tâche 2.

---

### Task 1 : Jetons, polices et composants de base

**Files:**
- Modify : `src/app/globals.css`, `src/app/layout.tsx`
- Create : `src/components/ui/tokens.ts`, `src/components/ui/contrast.ts`, `src/components/ui/tokens.test.ts`, `src/components/ui/Button.tsx`, `src/components/ui/Panel.tsx`, `src/components/ui/Badge.tsx`, `src/components/ui/ui.test.tsx`

**Interfaces:**
- Produces :
  - `tokens.ts` : `export const colors = { encre: "#0F1B2D", ardoise: "#17263C", trait: "#5D7290", brume: "#A9B7C9", papier: "#E8EDF3", sodium: "#F2A93B", signal: "#6CCB9F", alerte: "#F07167" } as const`
  - `contrast.ts` : `contrastRatio(fg: string, bg: string): number` (formule WCAG 2.x, luminance relative sRGB)
  - Classes Tailwind générées par `@theme` : `bg-encre`, `text-papier`, `border-trait`, `bg-sodium`, etc. ; `font-sans`, `font-mono`.
  - `<Button variant?: "primary" | "secondary" | "ghost" | "danger"; href?: string; ...props>` — rend un `next/link` si `href`, sinon un `<button type="button">` ; hauteur min 44 px ; focus visible Sodium.
  - `<Panel as?: "section" | "div" | "aside"; title?: string; tone?: "default" | "success" | "accent"; children>` — surface Ardoise, rayon 10 px, bordure Trait (Signal pour `success`, Sodium pour `accent`) ; `title` rendu en `<h2>` et utilisé comme `aria-label` de la section.
  - `<Badge tone?: "neutral" | "success" | "accent">` — petit libellé en casse normale.

- [ ] **Step 1 : Tests** :
  - `contrastRatio("#000000", "#FFFFFF")` ≈ 21 ; `contrastRatio(x, x)` = 1
  - paires ≥ 4.5 : Papier/Encre, Papier/Ardoise, Brume/Encre, Brume/Ardoise, Encre/Sodium, Signal/Ardoise, Alerte/Ardoise, Sodium/Ardoise
  - `globals.css` (lu avec `fs`) contient chaque valeur hexadécimale de `colors` dans la déclaration de la variable correspondante (`--color-encre: #0F1B2D;` etc.)
  - `Button` avec `href="/x"` rend un lien `/x` ; sans `href` rend un `button` de type `button` ; `variant="primary"` porte la classe `bg-sodium`
  - `Panel title="Objectifs"` rend une région nommée « Objectifs » avec un titre de niveau 2
- [ ] **Step 2 : Lancer** → FAIL.
- [ ] **Step 3 : Implémenter.** `globals.css` : `@theme` avec `--color-*`, `--font-sans`, `--font-mono`, `--radius-control: 6px`, `--radius-panel: 10px` ; `body` en Encre/Papier ; style global `:focus-visible` (outline Sodium 2 px, offset 2 px) ; `@media (prefers-reduced-motion: reduce)` neutralise transitions et animations ; `@custom-variant coarse (@media (pointer: coarse));` pour la tâche 3. `layout.tsx` : remplacer Geist par les deux polices Atkinson (sous-ensemble `latin`, `display: "swap"`), `themeColor` du viewport = Encre.
- [ ] **Step 4 : Relancer** → PASS ; `npm test`, typecheck, lint, build.
- [ ] **Step 5 : Commit** `feat(ui): jetons de design, polices et composants de base`.

---

### Task 2 : Écran de mission — en-tête, bandeau de périmètre, panneaux

**Files:**
- Modify : `src/engine/game/missionTypes.ts` (champ `scope`), `src/missions/00-initiation/mission.ts`, `src/components/mission/{MissionScreen.tsx,MissionPanel.tsx,ObjectivesPanel.tsx,MobileTabs.tsx}`
- Create : `src/components/mission/MissionHeader.tsx`, `src/components/mission/ScopeBand.tsx`, tests à côté (`MissionHeader.test.tsx`, ajouts à `MissionScreen.test.tsx`)

**Interfaces:**
- Consumes : `Button`, `Panel`, `Badge`, jetons (tâche 1).
- Produces :
  - `MissionDefinition.scope: string[]` (obligatoire) ; initiation : `["10.10.0.10"]`.
  - `<ScopeBand scope={string[]} />` — texte « Périmètre autorisé : 10.10.0.10 » (plusieurs adresses séparées par des virgules), bord gauche hachuré Sodium (`repeating-linear-gradient` 45°, c'est un motif informatif, pas un dégradé décoratif), `role="note"`, retour à la ligne autorisé.
  - `<MissionHeader title={string} scope={string[]} actions?: React.ReactNode />` — lien « ← Missions » vers `/` (Button ghost), titre de mission en `font-mono`, `ScopeBand` ; `actions` est un emplacement à droite pour les boutons ajoutés au plan 4 (Recommencer).

Comportement :
- `MissionScreen` : `MissionHeader` en haut (dans la hauteur `100dvh`), puis le contenu. Sur ordinateur, le panneau de droite affiche dans l'ordre : Objectifs (liste numérotée 1→5, objectif courant surligné Sodium, fait = Signal avec ✓), Guide, bouton « Demander un indice » et dernier indice, puis Briefing (`<details>`). Mission accomplie : panneau `tone="success"` avec le débrief et « Rejouer », placé en premier.
- Briefing : ouvert tant que `run.session.history.length === 0`, replié automatiquement dès la première commande (une seule fois ; si le joueur le rouvre, il reste ouvert).
- Mobile : onglets Mission / Terminal / Objectifs restylés (onglet actif : texte Papier + filet Sodium en haut), le contenu des onglets suit le même ordre (Mission = mission accomplie ou guide + briefing ; Objectifs = objectifs + indice).
- Remplacer toutes les couleurs `zinc/emerald/sky/amber` de ces composants par les jetons.

- [ ] **Step 1 : Tests (jsdom)** :
  - `ScopeBand scope={["10.10.0.10"]}` → note contenant « Périmètre autorisé : 10.10.0.10 » ; avec deux adresses → « 10.10.0.10, 10.10.0.20 »
  - `MissionHeader` → lien « ← Missions » vers `/` et titre visible
  - `MissionScreen` initiation : la note de périmètre est présente ; le briefing (`details`) est ouvert au départ, fermé après `cat mission.txt`, et rouvrable par clic sur son résumé
  - dans le panneau de droite, l'ordre des régions est Objectifs, Guide, puis Briefing
  - toutes les missions du registre ont un `scope` non vide (test dans `src/missions`)
- [ ] **Step 2 : Lancer** → FAIL.
- [ ] **Step 3 : Implémenter.**
- [ ] **Step 4 : Relancer** → PASS ; suite complète, typecheck, lint, `npm run e2e` (adapter les sélecteurs e2e si besoin sans affaiblir les assertions).
- [ ] **Step 5 : Commit** `feat(ui): en-tête de mission, bandeau de périmètre et panneaux restylés`.

---

### Task 3 : Terminal restylé et UX mobile

**Files:**
- Modify : `src/components/terminal/{Terminal.tsx,KeyBar.tsx,useTerminal.ts,Terminal.test.tsx}`, `src/engine/shell/complete.ts`, `src/engine/shell/complete.test.ts`

**Interfaces:**
- Consumes : jetons, variante `coarse:` (tâche 1).
- Produces : `MAX_TERMINAL_LINES = 2000` exporté de `useTerminal.ts`.

Comportement :
- Terminal : fond Ardoise, texte Papier, `font-mono`, invite (`recrue@kali:~$`) en Sodium et la commande en Papier, stderr en Alerte, interlignage 1.35, champ 16 px, curseur (`caret-color`) Sodium.
- KeyBar : visible quand `pointer: coarse` (classe `hidden coarse:flex`), quelle que soit la largeur ; `onPointerDown` n'agit que si `e.isPrimary` et `e.button === 0` ; le chemin clavier/lecteur d'écran (`detail === 0`) reste.
- Puces de suggestion dans un conteneur `role="group"` avec `aria-label="Suggestions"`.
- `useTerminal` : ne conserve que les `MAX_TERMINAL_LINES` dernières lignes ; restauration du curseur dans `useLayoutEffect` ; retirer la dépendance inutile de l'effet de défilement aux suggestions.
- `complete()` : le mot qui suit un `|` (avec ou sans espaces) se complète comme un nom de commande ; espaces en début de ligne ignorés.

- [ ] **Step 1 : Tests** :
  - `complete(s, 'cat mission.txt | gr')` → `replacement` `'cat mission.txt | grep '` ; `complete(s, '  nm')` → `'  nmap '`
  - après 2 100 lignes produites (ex. commande factice ou `seq`-like via `echo` répétés), le journal affiche au plus 2 000 lignes et la dernière ligne produite est visible
  - la KeyBar a la classe `coarse:flex` ; un `pointerdown` avec `isPrimary: false` n'insère rien ; un `pointerdown` principal insère
  - le groupe « Suggestions » existe quand plusieurs suggestions sont affichées
  - l'invite est rendue dans un élément distinct de la commande (classe `text-sodium` sur l'invite)
- [ ] **Step 2 : Lancer** → FAIL.
- [ ] **Step 3 : Implémenter.**
- [ ] **Step 4 : Relancer** → PASS ; suite complète, typecheck, lint.
- [ ] **Step 5 : Commit** `feat(ui): terminal restylé et barre de touches pour tout écran tactile`.

---

### Task 4 : Page d'accueil et vérification visuelle

**Files:**
- Modify : `src/app/page.tsx`, `e2e/initiation.spec.ts` (si sélecteurs), `playwright.config.ts` (projet `tablet` : iPad (gen 7) portrait, webkit)
- Create : `e2e/visuel.spec.ts`

**Interfaces:**
- Consumes : `Button`, `Panel`, `Badge`, `missions`.

Comportement :
- Accueil aligné à gauche, largeur de lecture ≤ 720 px : nom « CyberLab » en `font-mono` grand (36 px), une phrase d'accroche (« Entraîne-toi au test d'intrusion sur des systèmes simulés, avec l'autorisation de leurs propriétaires fictifs. » ou équivalent), puis la liste ordonnée des missions : « Mission 0 » en petit, titre, domaine (Badge), difficulté (★/☆ avec `aria-label`), résumé, bouton « Commencer » (Button primary vers `/missions/<id>`). Le plan 4 ajoutera l'état et les autres actions.
- `e2e/visuel.spec.ts` (projets desktop, mobile, tablet) : pour `/` et `/missions/initiation` (après `nmap 10.10.0.10`), aucune page ne défile horizontalement (`scrollWidth <= innerWidth`) ; la page de mission ne défile pas verticalement ; sur `tablet`, le bouton de la barre de touches « Historique précédent » est visible dans l'onglet Terminal ; capture d'écran enregistrée dans `test-results/` (non commitée) pour revue humaine.

- [ ] **Step 1 : Écrire `e2e/visuel.spec.ts`** et ajouter le projet `tablet`.
- [ ] **Step 2 : Lancer** `npm run e2e` → noter le résultat (la tâche 3 a peut-être déjà rendu une partie des vérifications vertes).
- [ ] **Step 3 : Implémenter** l'accueil.
- [ ] **Step 4 : Relancer** → PASS sur desktop, mobile et tablet ; `npm test`, typecheck, lint, build. Ouvrir les captures et vérifier soi-même : alignements, contrastes, rien de coupé ; corriger ce qui cloche.
- [ ] **Step 5 : Commit** `feat(ui): page d'accueil restylée et vérifications visuelles`.
