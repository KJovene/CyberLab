# CyberLab — Plan : s'arrêter, reprendre, recommencer une mission

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sauvegarder automatiquement la partie en cours dans le navigateur, la reprendre, la recommencer, et afficher l'état de chaque mission sur la page d'accueil.

**Architecture:** `MissionRun` (moteur, TS pur) enregistre la liste ordonnée des actions du joueur et la transcription des commandes ; `MissionRun.restore()` rejoue les actions sur un monde neuf. Un petit module client (`src/lib/progress/`) lit/écrit ces données dans `localStorage` de façon tolérante aux pannes. L'écran de mission restaure et sauvegarde ; la page d'accueil affiche l'état et les actions de chaque mission.

**Tech Stack:** Next.js 16 · TypeScript strict · Vitest (+ jsdom) · Playwright.

**Spec:** `docs/superpowers/specs/2026-12-08-pause-reprise-design.md` (complète `docs/superpowers/specs/2026-12-08-cyberlab-design.md`)

## Global Constraints

- Interface en français, tutoiement.
- `src/engine/` n'importe jamais React, Next, `src/components/`, `src/app/`, `src/missions/`, `src/lib/`.
- Clés de stockage : `cyberlab:v1:run:<missionId>` et `cyberlab:v1:done:<missionId>`.
- Stockage indisponible ou données illisibles → aucune exception visible : l'appli fonctionne sans sauvegarde.
- Mobile : cibles tactiles ≥ 44 px ; la page elle-même ne défile jamais sur l'écran de mission (test e2e existant).
- Pas de `window.confirm` : confirmation en deux temps dans l'interface.

## Review Focus

1. **Données sauvegardées corrompues ou d'une ancienne forme** (JSON invalide, champ manquant, `actions` qui n'est pas un tableau) → traitées comme absentes, jamais d'exception → tests tâche 2.
2. **`localStorage` qui lève une exception** (Safari navigation privée, quota plein) à la lecture comme à l'écriture → l'appli continue → tests tâche 2.
3. **Commande `clear` dans la partie rejouée** → le terminal restauré ne montre que ce qui suit le dernier `clear` → test tâche 1/3.
4. **Hydratation** : la page d'accueil et l'écran de mission lisent `localStorage` uniquement côté client, sans différence de rendu serveur/client → e2e tâche 4 (aucune erreur console d'hydratation).
5. **Deux onglets ouverts sur la même mission** : le dernier qui agit écrase la sauvegarde (comportement accepté, pas de crash) — pas de test dédié.

---

### Task 1 : Journal d'actions, transcription et restauration dans MissionRun

**Files:**
- Modify : `src/engine/game/missionRun.ts`
- Create : `src/engine/game/runActions.ts`
- Test : `src/engine/game/missionRun.test.ts` (ajouts)

**Interfaces:**
- Produces (dans `runActions.ts`) :
  - `type RunAction = { type: "cmd"; line: string } | { type: "hint" }`
  - `interface TranscriptEntry { prompt: string; line: string; output: ExecOutput }`
- Produces (dans `MissionRun`) :
  - `actions(): readonly RunAction[]` — chaque `execute(line)` avec une ligne non vide ajoute `{ type: "cmd", line }` ; chaque `requestHint()` qui renvoie un indice ajoute `{ type: "hint" }`.
  - `transcript(): readonly TranscriptEntry[]` — une entrée par `execute`, avec l'invite **avant** exécution.
  - `static restore(def: MissionDefinition, actions: readonly RunAction[], opts?: { clock?: () => Date }): MissionRun` — crée une partie neuve et rejoue les actions dans l'ordre (les actions inconnues sont ignorées).
  - `progress(): { done: number; total: number; captured: boolean }`.

- [ ] **Step 1 : Tests** (mission factice existante du fichier de test) :
  - après `execute('nmap 10.10.0.10')`, `requestHint()`, `execute('')`, `actions()` vaut `[{type:'cmd',line:'nmap 10.10.0.10'},{type:'hint'}]` (la ligne vide n'est pas enregistrée)
  - `transcript()[0]` : `prompt` = `'recrue@kali:~$ '`, `line` = `'nmap 10.10.0.10'`, `output.stdout` contient `80/tcp`
  - `restore(def, run.actions())` : mêmes `objectives()`, même `phase()`, même `hintsUsed()`, même `actions()`, même nombre d'entrées de `transcript()` que la partie d'origine ; un fichier écrit par redirection dans la partie d'origine existe dans la partie restaurée
  - `restore(def, [{ type: 'inconnu' } as never])` ne lève pas d'exception
  - `progress()` : `{ done: 0, total: 2, captured: false }` au départ ; `{ done: 2, total: 2, captured: true }` après scan + submit correct
- [ ] **Step 2 : Lancer** `npx vitest run src/engine/game` → FAIL.
- [ ] **Step 3 : Implémenter.** `restore` appelle `execute` / `requestHint` pour chaque action (le journal et la transcription se reconstruisent naturellement).
- [ ] **Step 4 : Relancer** → PASS ; `npm test`, `npm run typecheck`, `npm run lint`.
- [ ] **Step 5 : Commit** `feat(engine): journal d'actions et restauration d'une partie`.

---

### Task 2 : Module de sauvegarde côté navigateur

**Files:**
- Create : `src/lib/progress/storage.ts`, `src/lib/progress/storage.test.ts`
- Modify : `vitest.config.ts` si besoin pour que `src/lib/**` s'exécute en jsdom (ou injecter un `Storage` factice — choix de l'implémenteur, mais les tests doivent couvrir l'exception levée par `localStorage`)

**Interfaces:**
- Consumes : `RunAction` (tâche 1).
- Produces :
  - `interface SavedRun { version: 1; missionId: string; actions: RunAction[]; done: number; total: number; captured: boolean; startedAt: string; updatedAt: string }` (dates ISO)
  - `interface Completion { version: 1; missionId: string; completedAt: string }`
  - `loadRun(missionId: string): SavedRun | null`
  - `saveRun(run: SavedRun): void`
  - `clearRun(missionId: string): void`
  - `loadCompletion(missionId: string): Completion | null`
  - `markCompleted(missionId: string, at: Date): void` — n'écrase pas une réussite existante (garde la première date)
  - `subscribeProgress(fn: () => void): () => void` — notifié après chaque écriture/effacement dans cet onglet et sur l'événement `storage` (autres onglets) ; sert à `useSyncExternalStore`.
  - Toutes les fonctions acceptent un paramètre optionnel final `storage?: Storage` (défaut : `globalThis.localStorage` s'il existe).

- [ ] **Step 1 : Tests** :
  - `saveRun` puis `loadRun` renvoie l'objet ; clé `cyberlab:v1:run:initiation`
  - `clearRun` → `loadRun` renvoie `null` ; `loadCompletion` inchangé
  - `markCompleted` deux fois avec des dates différentes → garde la première ; clé `cyberlab:v1:done:initiation`
  - JSON invalide, `version: 2`, `actions` non-tableau, `missionId` différent → `loadRun` renvoie `null`
  - un `Storage` dont `getItem`/`setItem` lèvent → `loadRun` renvoie `null`, `saveRun` et `markCompleted` ne lèvent pas
  - absence totale de `localStorage` (paramètre `storage` à `undefined` et global absent) → `null` / aucune exception
  - `subscribeProgress` : la fonction est appelée après `saveRun` et après `clearRun`, plus après désabonnement
- [ ] **Step 2 : Lancer** → FAIL.
- [ ] **Step 3 : Implémenter.**
- [ ] **Step 4 : Relancer** → PASS ; suite complète, typecheck, lint.
- [ ] **Step 5 : Commit** `feat: sauvegarde des parties dans le navigateur`.

---

### Task 3 : Écran de mission — reprise, sauvegarde automatique, « ← Missions » et « Recommencer »

**Files:**
- Modify : `src/components/mission/MissionScreen.tsx`, `src/components/mission/MissionPanel.tsx`, `src/components/terminal/useTerminal.ts`
- Create : `src/components/mission/MissionHeader.tsx`
- Test : `src/components/mission/MissionScreen.test.tsx` (ajouts), `src/components/terminal/Terminal.test.tsx` (ajout)

**Interfaces:**
- Consumes : `MissionRun.restore`, `actions()`, `transcript()`, `progress()` (tâche 1) ; `loadRun`, `saveRun`, `clearRun`, `markCompleted` (tâche 2).
- Produces : `<MissionHeader title: string; onRestart: () => void />` (lien « ← Missions » vers `/`, bouton « Recommencer » à confirmation en deux temps : 1er clic → « Confirmer : tout effacer ? » avec « Oui, recommencer » et « Annuler »).

Comportement :
- `useTerminal(run)` : l'état initial des lignes (et à chaque changement de `run`) est construit à partir de `run.transcript()` — invite + ligne, puis stdout/stderr, en repartant de zéro à chaque entrée dont `output.clear` est vrai. Extraire la conversion sortie → lignes dans une fonction pure exportée `linesFromTranscript(transcript)`.
- `MissionScreen` : au montage **côté client**, `loadRun(missionId)` → `MissionRun.restore(def, saved.actions)` sinon partie neuve. Pour éviter tout écart d'hydratation, rien de dépendant du stockage n'est rendu côté serveur (le terminal et les panneaux s'affichent une fois la partie créée ; un état de chargement minimal est acceptable).
- Après chaque événement de la partie (`subscribe`), si `actions().length > 0` : `saveRun({ version:1, missionId, actions, ...progress(), startedAt (conservé depuis la sauvegarde ou maintenant), updatedAt: maintenant })`. Dès que `phase()` devient `'captured'` : `markCompleted(missionId, new Date())`.
- « Recommencer » (en-tête) et « Rejouer » (débrief, sans confirmation) : `clearRun(missionId)` puis partie neuve (mécanisme `runKey` existant).
- L'en-tête est visible sur desktop et mobile, au-dessus du contenu, dans la hauteur `100dvh` (la page ne doit toujours pas défiler).

- [ ] **Step 1 : Tests (jsdom)** :
  - `linesFromTranscript` : deux commandes dont la seconde est `clear` puis une troisième → seules les lignes de la troisième
  - avec une sauvegarde préparée dans `localStorage` (actions `cat mission.txt`, `nmap 10.10.0.10`) : au rendu, le terminal contient la sortie de `nmap` et les objectifs 1 et 2 sont faits
  - taper `whoami` → `loadRun('initiation').actions` se termine par `{type:'cmd',line:'whoami'}`
  - « Recommencer » → « Oui, recommencer » : terminal vide, `loadRun` renvoie `null` ; « Annuler » ne change rien
  - jouer la solution complète → `loadCompletion('initiation')` non nul ; « Rejouer » → `loadCompletion` toujours non nul, `loadRun` `null`
  - nettoyer `localStorage` entre les tests
- [ ] **Step 2 : Lancer** → FAIL.
- [ ] **Step 3 : Implémenter.**
- [ ] **Step 4 : Relancer** → PASS ; suite complète, typecheck, lint, `npm run e2e` (le test anti-défilement doit rester vert).
- [ ] **Step 5 : Commit** `feat(ui): reprise automatique et bouton Recommencer sur l'écran de mission`.

---

### Task 4 : Page d'accueil — état des missions et actions, tests de bout en bout

**Files:**
- Modify : `src/app/page.tsx`
- Create : `src/components/home/MissionCard.tsx`, `e2e/progression.spec.ts`

**Interfaces:**
- Consumes : `loadRun`, `clearRun`, `loadCompletion`, `subscribeProgress` (tâche 2) ; `missions`.
- Produces : `<MissionCard mission={MissionDefinition} />` (client). La page reste un composant serveur qui rend la liste.

Comportement (lecture du stockage côté client via `useSyncExternalStore` avec `getServerSnapshot` = « aucune donnée » ; tant que non hydraté, la carte affiche l'état « jamais commencée ») :
- jamais commencée : bouton-lien « Commencer » ;
- en cours (sauvegarde non capturée) : badge « En cours · x/y objectifs », « Reprendre » (lien) et « Recommencer » (efface la partie puis navigue vers la mission) ;
- réussie et partie conservée capturée (ou absente) : badge « ✓ Terminée », « Réussie le JJ/MM/AAAA », « Revoir » (lien, seulement si une partie capturée existe) et « Rejouer » (efface la partie puis navigue) ;
- réussie puis recommencée : badge « ✓ Terminée » + « En cours · x/y objectifs », « Reprendre », « Recommencer ».
- Titre, domaine, difficulté et résumé restent affichés. Le titre n'est plus un lien englobant toute la carte (les boutons doivent être distincts et accessibles) ; chaque action ≥ 44 px.

- [ ] **Step 1 : Écrire `e2e/progression.spec.ts`** (projets desktop et mobile ; vider `localStorage` au début de chaque test) :
  - accueil → « Commencer » → taper `cat mission.txt` et `nmap 10.10.0.10` → « ← Missions » → la carte affiche « En cours · 2/5 objectifs »
  - « Reprendre » → le terminal contient `80/tcp` ; les objectifs 1 et 2 sont cochés
  - recharger la page de mission → même état
  - « Recommencer » sur l'écran de mission → « Oui, recommencer » → terminal vide
  - jouer la solution complète → « ← Missions » → « ✓ Terminée » et « Réussie le » visibles → « Revoir » → bandeau « Mission accomplie » → retour → « Rejouer » → terminal vide et la carte, au retour, montre toujours « ✓ Terminée »
  - aucune erreur console contenant `Hydration` pendant le test
- [ ] **Step 2 : Lancer** `npm run e2e` → FAIL.
- [ ] **Step 3 : Implémenter** `MissionCard` et la page.
- [ ] **Step 4 : Relancer** `npm run e2e` → PASS (desktop et mobile) ; `npm test`, typecheck, lint, build.
- [ ] **Step 5 : Commit** `feat(ui): état et actions des missions sur la page d'accueil`.
