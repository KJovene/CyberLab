# CyberLab — Plan 4 : comptes, sauvegarde des parties, reprise, XP et rangs

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Comptes utilisateurs ; chaque partie est sauvegardée sur le serveur après chaque action, reprise à l'identique, recommençable ; XP, rangs et déblocage des missions ; tableau de bord sur l'accueil.

**Architecture:** `MissionRun` enregistre les actions du joueur et sait rejouer une partie (`restore`). Le **serveur rejoue lui-même** les actions reçues pour calculer l'état (jamais de confiance dans un état envoyé par le client). Better Auth (e-mail + mot de passe) avec Drizzle ORM sur SQLite (`better-sqlite3`). Les pages lisent la progression côté serveur et la passent aux composants clients (pas d'écart d'hydratation). Les écritures passent par des route handlers JSON validés par zod.

**Tech Stack:** Next.js 16 (App Router, `proxy.ts`) · Better Auth · Drizzle ORM + drizzle-kit · better-sqlite3 · zod · Vitest · Playwright.

**Spec:** `docs/superpowers/specs/2026-12-08-comptes-progression-design.md` (complète `docs/superpowers/specs/2026-12-08-cyberlab-design.md` §7.1, §7.7, §7.8, §11)

## Global Constraints

- Code serveur dans `src/server/` (jamais importé par un composant client) ; `src/engine/` reste pur.
- Base SQLite : chemin via `DATABASE_URL` (défaut `file:./data/cyberlab.db`), dossier `data/` ignoré par git ; secret via `BETTER_AUTH_SECRET` ; URL via `BETTER_AUTH_URL` (défaut `http://localhost:3000`) ; tout documenté dans `.env.example`. Aucun secret dans le dépôt.
- Migrations drizzle-kit commitées dans `drizzle/` ; appliquées automatiquement au démarrage du serveur (`instrumentation.ts`) et via `npm run db:migrate`.
- Mot de passe : 10 caractères minimum ; pseudo 3–24 caractères `[A-Za-z0-9_-]` ; messages d'erreur en français, précis, sans révéler si un e-mail existe déjà (« Impossible de créer le compte avec ces informations. » est acceptable pour un e-mail déjà pris).
- Toutes les pages sauf `/connexion` et `/inscription` exigent une session (redirection vers `/connexion?retour=<chemin>`). Toutes les routes `/api/*` (hors `/api/auth/*`) renvoient 401 JSON sans session.
- Le serveur ne fait jamais confiance à `done/total/captured/xp` envoyés par le client : il rejoue les actions avec le moteur.
- Limites : 2 000 actions par partie, 500 caractères par commande ; au-delà → 413/400 avec message français.
- XP : `round(base × max(0.5, 1 − 0.1 × indices))` pour la meilleure partie capturée ; `+ round(0.25 × base)` par chemin supplémentaire (union des chemins de toutes les parties, le premier chemin ne compte pas) ; bonus de correction : 0 dans ce plan (plan 5). Rangs : Recrue 0, Apprenti 150, Analyste 400, Pentesteur 800, Expert 1500.
- Interface en français, tutoiement ; jetons et composants `src/components/ui/` du plan 2 ; cibles ≥ 44 px ; la page de mission ne défile pas.

## Review Focus

1. **Accès aux données d'un autre utilisateur** (IDOR) : toute lecture/écriture filtre par `userId` de la session, jamais par un identifiant fourni par le client → tests tâche 3.
2. **Corps de requête invalide ou malveillant** (JSON cassé, action inconnue, missionId inexistant, 10 000 actions, commande de 10 Ko) → 400/404/413 propres, rien d'écrit → tests tâche 3.
3. **Réseau coupé pendant une partie** : la partie continue localement, l'indicateur « Sauvegarde impossible » apparaît, la sauvegarde suivante renvoie toute la liste d'actions (idempotent) → test tâche 4.
4. **Session expirée pendant une partie** : la sauvegarde reçoit 401 → message « Ta session a expiré — reconnecte-toi » avec lien de connexion qui ramène à la mission → test tâche 4.
5. **Double soumission / double clic sur « Recommencer »** et deux onglets : pas d'erreur, dernier écrit gagne → test tâche 3 (DELETE idempotent).

---

### Task 1 : Moteur — journal d'actions, restauration, score, rangs, déblocage

**Files:**
- Create : `src/engine/game/runActions.ts`, `src/engine/game/scoring.ts`, `src/engine/game/scoring.test.ts`
- Modify : `src/engine/game/missionRun.ts`, `src/engine/game/missionTypes.ts`, `src/engine/game/missionRun.test.ts`, `src/missions/00-initiation/mission.ts`

**Interfaces:**
- Produces :
  - `type RunAction = { type: "cmd"; line: string } | { type: "hint" }` ; `interface TranscriptEntry { prompt: string; line: string; output: ExecOutput }`
  - `MissionRun.actions(): readonly RunAction[]` (ligne vide non enregistrée ; un indice seulement s'il a été donné) ; `MissionRun.transcript(): readonly TranscriptEntry[]` (invite d'avant exécution) ; `static MissionRun.restore(def, actions, opts?): MissionRun` (actions inconnues ignorées) ; `MissionRun.progress(): { done: number; total: number; captured: boolean }`.
  - `MissionDefinition.requires?: string[]` (ids des missions à réussir avant).
  - `scoring.ts` : `RANKS: readonly { id: "recrue" | "apprenti" | "analyste" | "pentesteur" | "expert"; label: string; minXp: number }[]` ; `runBaseXp(base: number, hintsUsed: number): number` ; `missionXp(input: { base: number; bestBaseXp: number; pathsFound: number; fixValidated: boolean }): number` (bonus de correction = 0 pour l'instant, paramètre conservé pour le plan 5) ; `rankFor(totalXp: number): { current: Rank; next: Rank | null; progress: number /* 0..1 vers le suivant */ }` ; `isUnlocked(def: { requires?: string[] }, completedIds: ReadonlySet<string>): boolean`.

- [ ] **Step 1 : Tests** :
  - journal : `execute('nmap 10.10.0.10')`, `requestHint()`, `execute('')` → `actions()` = `[{type:'cmd',line:'nmap 10.10.0.10'},{type:'hint'}]` ; `transcript()[0].prompt` = `'recrue@kali:~$ '`
  - `restore` reproduit `objectives()`, `phase()`, `hintsUsed()`, `pathsAchieved()`, `actions()`, nombre d'entrées de `transcript()`, et un fichier créé par redirection ; `restore(def, [{type:'x'} as never])` ne lève pas
  - `progress()` initial `{done:0,total:N,captured:false}` ; après la solution de l'initiation `{done:5,total:5,captured:true}`
  - `runBaseXp(100, 0)` = 100 ; `(100, 3)` = 70 ; `(100, 9)` = 50 ; `missionXp({base:100,bestBaseXp:70,pathsFound:3,fixValidated:false})` = 120 ; `pathsFound: 0` → `bestBaseXp` seul
  - `rankFor(0)` → Recrue, next Apprenti, progress 0 ; `rankFor(149)` → Recrue ; `rankFor(150)` → Apprenti ; `rankFor(1500)` → Expert, next null, progress 1 ; `rankFor(275)` → progress 0.5
  - `isUnlocked({}, new Set())` true ; `isUnlocked({requires:['initiation']}, new Set())` false ; avec `'initiation'` → true
- [ ] **Step 2 : Lancer** → FAIL. **Step 3 : Implémenter.** **Step 4 : Relancer** → PASS ; suite, typecheck, lint.
- [ ] **Step 5 : Commit** `feat(engine): journal d'actions, restauration, score et rangs`.

---

### Task 2 : Base de données, authentification et pages de connexion

**Files:**
- Create : `src/server/db/{client.ts,schema.ts}`, `drizzle.config.ts`, `drizzle/` (migration générée), `src/server/auth.ts`, `src/app/api/auth/[...all]/route.ts`, `src/lib/auth-client.ts`, `src/server/session.ts`, `src/proxy.ts` (ou l'emplacement exigé par Next 16), `instrumentation.ts`, `src/app/(auth)/connexion/page.tsx`, `src/app/(auth)/inscription/page.tsx`, `src/components/auth/AuthForm.tsx`, tests `src/server/auth.test.ts`, `src/components/auth/AuthForm.test.tsx`
- Modify : `package.json` (scripts `db:generate`, `db:migrate`), `.env.example`, `.gitignore` (`data/`), `vitest.config.ts` si besoin (projet `server` en environnement node)

**Interfaces:**
- Produces :
  - `getDb(): BetterSQLite3Database<typeof schema>` (singleton ; `DATABASE_URL` ; crée le dossier parent) ; `createTestDb(): { db; close() }` (base `:memory:` migrée, pour les tests)
  - `schema.ts` : tables Better Auth (`user` avec champ supplémentaire `username` unique, `session`, `account`, `verification`) + `missionRuns` (`userId`, `missionId`, `actions` JSON texte, `done`, `total`, `captured` booléen, `hintsUsed`, `startedAt`, `updatedAt` ; clé primaire `(userId, missionId)`) + `missionProgress` (`userId`, `missionId`, `firstCompletedAt`, `bestBaseXp`, `pathsFound` JSON texte, `fixValidated` booléen ; clé `(userId, missionId)`).
  - `auth` (instance Better Auth : e-mail/mot de passe, `minPasswordLength: 10`, champ `username`, limitation de débit activée, cookies `httpOnly`/`sameSite=lax`/`secure` en production) ; `createAuth(db)` pour les tests.
  - `getCurrentUser(): Promise<{ id: string; username: string; email: string } | null>` (lit la session depuis les en-têtes de la requête) ; `requireUser()` → redirige vers `/connexion?retour=…` si absent.
  - Pages : `/inscription` (pseudo, e-mail, mot de passe, confirmation), `/connexion` (e-mail, mot de passe) ; après succès → `retour` (validé : chemin interne commençant par `/`, sinon `/`) ; lien croisé entre les deux pages ; présentation sobre avec jetons du plan 2.
  - Bouton de déconnexion réutilisable `<SignOutButton />` (client).

- [ ] **Step 1 : Tests** :
  - serveur (base mémoire) : inscription valide → utilisateur créé avec `username` ; mot de passe de 9 caractères → refus ; pseudo invalide (`a`, `nom avec espace`) → refus ; même e-mail deux fois → refus ; connexion avec bon mot de passe → session ; mauvais mot de passe → refus ; le mot de passe n'est pas stocké en clair (aucune colonne ne contient la valeur)
  - `AuthForm` (jsdom, client d'auth simulé) : messages d'erreur français affichés sous le formulaire ; bouton désactivé pendant l'envoi ; `retour` externe (`https://evil.example`) remplacé par `/`
  - (e2e couvert tâche 5)
- [ ] **Step 2 : Lancer** → FAIL. **Step 3 : Implémenter** (lire la doc Better Auth pour Next.js et l'adaptateur Drizzle de la version installée ; lire la doc Next 16 sur `proxy`/middleware et `instrumentation`). **Step 4 : Relancer** → PASS ; suite, typecheck, lint, build.
- [ ] **Step 5 : Commit** `feat: comptes utilisateurs (inscription, connexion, session)`.

---

### Task 3 : Service de progression et API

**Files:**
- Create : `src/server/progress.ts`, `src/server/progress.test.ts`, `src/app/api/missions/[id]/run/route.ts`, `src/app/api/missions/[id]/run/route.test.ts`

**Interfaces:**
- Consumes : `MissionRun.restore`, `progress()`, `pathsAchieved()`, `hintsUsed()`, `runBaseXp`, `missionXp`, `rankFor`, `isUnlocked` (tâche 1) ; `getDb`, tables, `getCurrentUser` (tâche 2) ; `getMission`, `missions`.
- Produces (`progress.ts`, toutes les fonctions prennent `db` en premier paramètre pour les tests) :
  - `saveRun(db, userId, missionId, actions: RunAction[], now: Date): Promise<SavedRunState>` — rejoue, enregistre la partie, et si capturée met à jour `missionProgress` (première date, `bestBaseXp = max`, `pathsFound` = union) ; `SavedRunState = { done; total; captured; hintsUsed; xpEarned: number /* XP totale de la mission après cette sauvegarde */ }`
  - `getRun(db, userId, missionId): Promise<{ actions: RunAction[]; startedAt: string } | null>`
  - `clearRun(db, userId, missionId): Promise<void>` (idempotent ; ne touche pas `missionProgress`)
  - `getDashboard(db, userId): Promise<Dashboard>` — `Dashboard = { totalXp; rank: ReturnType<typeof rankFor>; missions: { id; title; domain; difficulty; summary; order; unlocked: boolean; state: "nouvelle" | "en-cours" | "terminee"; run: { done; total; captured } | null; completedAt: string | null; xp: number }[] }`
  - Validation zod : `RunActionsSchema` (tableau ≤ 2 000 ; `cmd.line` ≤ 500 caractères).
  - Route `GET /api/missions/[id]/run` → `{ actions, startedAt } | null` ; `PUT` (corps `{ actions }`) → `SavedRunState` ; `DELETE` → 204. 401 sans session, 404 mission inconnue, 403 si la mission n'est pas débloquée, 400 corps invalide, 413 trop d'actions.

- [ ] **Step 1 : Tests** (base mémoire, deux utilisateurs) :
  - `saveRun` avec les deux premières commandes de l'initiation → `{done:2,total:5,captured:false}` ; `getRun` renvoie les actions
  - solution complète avec 1 indice → `captured: true`, `missionProgress.bestBaseXp` = 90, `xpEarned` = 90 ; nouvelle partie sans indice → `bestBaseXp` 100 ; puis partie avec 3 indices → reste 100
  - `clearRun` → `getRun` null, `missionProgress` conservé ; deux `clearRun` de suite sans erreur
  - l'utilisateur B ne voit pas la partie de A (`getRun(db, B, …)` null) ; `getDashboard(B)` : XP 0
  - un client qui envoie `{ actions, captured: true, xp: 9999 }` n'obtient rien de plus (seules les actions comptent)
  - `getDashboard` : initiation `unlocked: true`, état correct selon partie/réussite ; une mission factice `requires: ['initiation']` (registre injecté ou paramètre) est `unlocked: false` puis `true` après réussite
  - route : 401 sans session ; 400 JSON invalide ; 400 action inconnue ; 413 pour 2 001 actions ; 404 `/api/missions/inexistante/run` ; PUT puis GET aller-retour ; DELETE → 204
- [ ] **Step 2 : Lancer** → FAIL. **Step 3 : Implémenter.** **Step 4 : Relancer** → PASS ; suite, typecheck, lint.
- [ ] **Step 5 : Commit** `feat: sauvegarde des parties et progression côté serveur`.

---

### Task 4 : Écran de mission — reprise, sauvegarde automatique, Recommencer

**Files:**
- Modify : `src/app/missions/[id]/page.tsx`, `src/components/mission/{MissionScreen.tsx,MissionHeader.tsx,MissionPanel.tsx}`, `src/components/terminal/useTerminal.ts`
- Create : `src/components/mission/useRunSync.ts`, `src/components/mission/SaveStatus.tsx`, `src/components/mission/RestartButton.tsx`, tests à côté

**Interfaces:**
- Consumes : `MissionRun.restore/actions/transcript`, API de la tâche 3, `requireUser`, `getRun`, `isUnlocked` (via `getDashboard` ou équivalent).
- Produces :
  - La page serveur exige une session, renvoie 404 si la mission n'existe pas, redirige vers `/` si elle est verrouillée, lit la partie sauvegardée et rend `<MissionScreen missionId initialActions={RunAction[]} />`.
  - `useTerminal(run)` construit ses lignes initiales depuis `run.transcript()` via la fonction pure exportée `linesFromTranscript(transcript)` (repart de zéro après chaque entrée `clear`, applique `MAX_TERMINAL_LINES`).
  - `useRunSync(run, missionId): { status: "idle" | "saving" | "saved" | "error" | "expired" }` — après chaque événement, si `run.actions().length > 0`, envoie `PUT` avec **toute** la liste (sérialisé : une requête à la fois, la plus récente gagne) ; `401` → `expired`.
  - `<SaveStatus status />` : rien en `idle`/`saved` (ou « Sauvegardé » discret), « Sauvegarde impossible — nouvel essai à ta prochaine commande » en `error`, « Ta session a expiré — reconnecte-toi » + lien `/connexion?retour=/missions/<id>` en `expired`. `role="status"`.
  - `<RestartButton onConfirm />` : 1er clic → « Tout effacer et recommencer ? » avec « Oui, recommencer » et « Annuler » ; placé dans l'emplacement `actions` de `MissionHeader`.
  - « Recommencer » et « Rejouer » : `DELETE` puis partie neuve (mécanisme de clé existant).

- [ ] **Step 1 : Tests (jsdom, `fetch` simulé)** :
  - `linesFromTranscript` avec `clear` au milieu → seules les lignes postérieures
  - rendu avec `initialActions` = `cat mission.txt`, `nmap 10.10.0.10` → le terminal contient `80/tcp`, objectifs 1 et 2 faits
  - taper `whoami` → un `PUT` dont le corps contient les 3 actions
  - `fetch` qui rejette → statut « Sauvegarde impossible » ; la commande suivante renvoie la liste complète et le statut redevient normal
  - `PUT` → 401 → message d'expiration avec lien `retour`
  - Recommencer → Oui → `DELETE` envoyé, terminal vide ; Annuler → rien
- [ ] **Step 2 : Lancer** → FAIL. **Step 3 : Implémenter.** **Step 4 : Relancer** → PASS ; suite, typecheck, lint, `npm run e2e` (les tests e2e existants devront s'authentifier : ajouter une fixture Playwright qui crée un compte de test unique par test via l'API Better Auth et réutilise le cookie ; adapter les specs existantes sans affaiblir leurs assertions).
- [ ] **Step 5 : Commit** `feat(ui): reprise automatique et Recommencer sur l'écran de mission`.

---

### Task 5 : Tableau de bord (accueil) et parcours complet de bout en bout

**Files:**
- Modify : `src/app/page.tsx`
- Create : `src/components/home/{PlayerSummary.tsx,MissionCard.tsx}`, `src/components/home/MissionCard.test.tsx`, `e2e/progression.spec.ts`

**Interfaces:**
- Consumes : `getDashboard`, `requireUser`, `SignOutButton`, composants UI.

Comportement :
- En-tête : « CyberLab » (mono), pseudo, bouton « Se déconnecter ».
- `PlayerSummary` : rang actuel, XP totale, barre de progression vers le rang suivant (`role="progressbar"` avec `aria-valuenow`), « Encore N XP pour devenir <rang> » (ou « Rang maximal atteint »).
- `MissionCard` selon l'état (ordre des missions = `order`) :
  - verrouillée : « Réussis d'abord : <titre de la mission requise> », aucune action ;
  - nouvelle : « Commencer » ;
  - en cours : « En cours · x/y objectifs », « Reprendre », « Recommencer » (confirmation en deux temps, `DELETE` puis navigation) ;
  - terminée : « ✓ Terminée le JJ/MM/AAAA », XP gagnée, « Revoir » (si la partie capturée existe encore) et « Rejouer » ; si une nouvelle partie est en cours, « Reprendre » / « Recommencer » à la place de « Revoir » / « Rejouer » en gardant le badge « ✓ Terminée ».
- `e2e/progression.spec.ts` (desktop et mobile) :
  - visiter `/` sans session → redirigé vers `/connexion` ; s'inscrire → accueil avec « Recrue », 0 XP, initiation « Commencer »
  - Commencer → `cat mission.txt`, `nmap 10.10.0.10` → « ← Missions » → « En cours · 2/5 objectifs »
  - Reprendre → `80/tcp` visible, objectifs 1–2 faits ; recharger la page → même état
  - se déconnecter, se reconnecter → la partie est toujours « En cours · 2/5 »
  - Reprendre → finir la mission → débrief → « ← Missions » → « ✓ Terminée », 100 XP, barre de rang avancée
  - Revoir → bandeau « Mission accomplie » ; Rejouer → terminal vide ; l'accueil garde « ✓ Terminée » et 100 XP
  - aucune erreur console `Hydration`
- [ ] **Step 1 : Tests** (`MissionCard` dans chaque état en jsdom ; puis la spec e2e). **Step 2 : Lancer** → FAIL.
- [ ] **Step 3 : Implémenter.** **Step 4 : Relancer** → PASS (desktop, mobile, tablet) ; suite, typecheck, lint, build.
- [ ] **Step 5 : Commit** `feat(ui): tableau de bord avec rang, XP et état des missions`.
