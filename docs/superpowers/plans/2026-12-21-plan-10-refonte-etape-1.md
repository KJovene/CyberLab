# Plan 10 — Refonte, étape 1 : une mission jouable de bout en bout

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Jouer « Premier contact » par son chemin de solution dans le nouveau frontend, avec le moteur Rust en WebAssembly, et la sauvegarder sur le nouveau serveur Rust avec un compte créé par l'application actuelle.

**Architecture:** Un workspace Cargo `backend/` dont les crates matérialisent les couches, et un projet Vite `frontend/` en quatre dossiers-couches. Le moteur TypeScript actuel enregistre un corpus de parties ; le moteur Rust doit le reproduire en natif et en WebAssembly.

**Tech Stack:** Rust 1.100, axum, tokio, sqlx (SQLite), serde, thiserror, scrypt, wasm-bindgen, ts-rs ; Vite, React 19, React Router, TypeScript strict, Tailwind v4, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-21-refonte-rust-design.md`

## Global Constraints

- Interface, messages et commentaires de code en français (tutoiement pour le joueur) ; identifiants de code en anglais.
- Le code actuel (`src/`, `e2e/`, `package.json` racine) continue de fonctionner : `npm test`, `typecheck` et `lint` à la racine restent verts et ignorent `backend/` et `frontend/`.
- Dépendances entre crates : `missions` → `engine` ; `engine-wasm` → `engine`, `missions` ; `application` → `engine`, `missions` ; `infrastructure` → `application`, `engine`, `missions` ; `api` → toutes sauf `engine-wasm`. Aucune autre.
- Dépendances frontend : `presentation` et `infrastructure` → `application`, `domain` ; `application` → `domain` ; assemblage dans `main.tsx` seulement.
- `engine` et `missions` : ni heure réelle, ni disque, ni réseau, ni hasard ; `HashMap` et `HashSet` interdits (clippy `disallowed-types`) ; calculs simulés en `i64`/`u64`, jamais `usize`.
- `unsafe_code = "forbid"` dans tous les crates sauf `engine-wasm` (`deny`, code généré par `wasm-bindgen` seulement). Pas de `unwrap`, `expect` ni `panic!` hors tests (lints clippy).
- Un trait seulement s'il marque une frontière de couche ou a au moins deux implémentations. Champs privés, dépendances reçues par le constructeur. Fichiers écrits à la main ≤ 400 lignes hors tests.
- Mêmes chemins, statuts et messages d'erreur que les routes actuelles de `src/app/api/`.
- Ce qui n'est pas porté répond explicitement `(CyberLab) pas encore porté : <quoi>` ; jamais un résultat approché.
- Corpus reproduit à l'identique, en natif et en WebAssembly ; toute différence acceptée est notée dans `backend/corpus/DIVERGENCES.md`.
- Ne jamais arrêter les serveurs sur 3000 et 3123. Ports de développement : API 4000, Vite 5173 ; e2e : API 4100, Vite 5273.
- Commits avec `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Hors de cette étape

Correction, scripts Python/JS et bash, onglet Code, autres commandes et syntaxe du shell, inscription, limitation des essais, processus de rejeu séparé (le rejeu tourne dans un fil dédié, avec le budget de 3 s), pages Accueil, Missions, Atelier et Paramètres, image Docker. Rien de cette étape n'est mis en ligne.

## Review Focus

1. Partie enregistrée contenant des actions non portées (`script`, `fix-edit`) ou d'un type inconnu → conservées telles quelles dans le journal et renvoyées au client, jamais perdues à la sauvegarde suivante.
2. Accents, apostrophes et emojis dans une ligne ou un formulaire (`curl -d "user=é&pass=🔑"`) → même sortie en natif, en WebAssembly et dans le corpus ; aucune coupure au milieu d'un caractère.
3. Réseau coupé ou serveur en 503 pendant une sauvegarde → la partie reste jouable, l'état « non enregistré » est visible et la sauvegarde repart seule.
4. Session expirée pendant une partie → message avec lien de connexion, retour sur la mission, aucune action perdue tant que l'onglet reste ouvert.
5. Le moteur s'arrête sur une erreur interne (trap WebAssembly) → instance neuve, partie restaurée depuis le journal, message affiché ; la ligne fautive n'est pas rejouée en boucle.

---

### Task 1: Corpus de référence et base d'essai

**Files:**
- Create: `tools/corpus/{record,scenarios,fixtureDb}.ts`, `tools/corpus/record.test.ts`, `backend/corpus/etape-1/*.json`, `backend/corpus/README.md`, `backend/corpus/DIVERGENCES.md`, `backend/fixtures/legacy.db`
- Modify: `package.json` (scripts `corpus`, `corpus:check`, `fixture:db`), `tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`, `.dockerignore`

**Interfaces — Produces:** un fichier JSON par scénario :

```ts
type CorpusFile = {
  version: 1; name: string; mission: string; startedAt: string;            // ISO 8601
  steps: { action: SavedAction; output: ExecOutput | HintOutput | null;    // null : action sans sortie
           prompt: string; events: GameEvent[] }[];                         // invite après l'action, événements ajoutés
  final: { done: number; total: number; captured: boolean; hintsUsed: number; paths: string[];
           objectives: { id: string; done: boolean; current: boolean }[]; xp: number; actions: SavedAction[] };
};
type HintOutput = { objectiveLabel: string; level: number; text: string } | null;
```

- [ ] **Step 1:** `record.test.ts` : enregistrer deux fois un scénario donne le même JSON ; chaque fichier de `backend/corpus/etape-1` est à jour (régénéré en mémoire et comparé) ; la solution de l'initiation finit avec `captured: true`, 5/5 objectifs et le chemin `commentaire-html`.
- [ ] **Step 2:** `scenarios.ts` : au moins 60 scénarios de l'initiation limités aux commandes `cat`, `nmap`, `curl`, `submit`, `hint` et à la syntaxe portée (mots, guillemets simples et doubles, échappements). Y mettre : la solution, les trois indices de chaque objectif, chaque option et chaque erreur de ces commandes prises dans leurs tests actuels, `--help` de chacune, commande inconnue, ligne vide, ligne de 500 caractères, accents et emojis, mauvais flag, flag soumis deux fois, action de type inconnu au milieu.
- [ ] **Step 3:** `fixtureDb.ts` crée `legacy.db` avec les migrations `drizzle/` et `createAuth` : comptes d'essai `alice@example.test` (mot de passe `Corpus-Etape1!`) et `zoe@example.test` (mot de passe `Pâte-à-crêpes-①`, qui exige la normalisation NFKC), une partie d'initiation à moitié faite pour Alice, une partie contenant une action de type inconnu pour Zoé, une progression acquise. Le secret utilisé est le secret public de test.
- [ ] **Step 4:** `npm test`, `npm run typecheck`, `npm run lint` verts ; commit `feat(corpus): enregistrement des parties de référence`.

### Task 2: Workspace Rust et socle du moteur

**Files:**
- Create: `backend/{Cargo.toml,clippy.toml,rust-toolchain.toml,.gitignore,README.md}`, `backend/crates/engine/src/{lib.rs,clock.rs,events/,vfs/,world/}` avec leurs tests ; crates vides `missions`, `application`, `infrastructure`, `api`, `engine-wasm` ; `backend/crates/engine/tests/architecture.rs`

**Interfaces — Produces (crate `cyberlab_engine`) :**

```rust
pub struct SimClock;            // new(start_ms: i64), now_ms() -> i64, rewind(steps: u64) ; pas de 1000 ms
pub enum GameEvent;             // toutes les variantes de src/engine/events/eventLog.ts ; serde tag "type", champs en camelCase
pub struct EventLog;            // emit(GameEvent), all() -> &[GameEvent], is_full() -> bool ; mêmes règles de fusion et de plafond
pub struct Credentials;         // uid, gid, groups, user
pub struct Vfs;                 // resolve, read, write, list, stat — opérations utiles à cette étape
pub enum VfsError;              // message() : mêmes textes que vfsMessage
pub struct Host;  pub struct HostId(u32);
pub struct World;               // hosts, attacker() -> HostId, clock() ; resolve_host(target, from) -> Option<HostId>
pub trait Service {             // port, name, version, fn handle_http(&self, &HttpRequest, &mut ServiceContext) -> Option<HttpResponse>
}
```

- [ ] **Step 1:** `architecture.rs` lit `cargo metadata` et échoue si un crate dépend d'un autre hors de la liste des contraintes, ou si `engine`/`missions` dépendent de `tokio`, `sqlx`, `axum`, `rand` ou `chrono` avec l'horloge système.
- [ ] **Step 2:** Tests portés des fichiers actuels pour ce qui est repris : `eventLog.test.ts` (fusion, plafond `MAX_EVENTS`, événements protégés), `clock`, résolution de chemins, lecture et droits de `vfs.test.ts`, `network.test.ts`. Les voir échouer.
- [ ] **Step 3:** Implémenter. Le monde possède les machines dans un `Vec`, désignées par `HostId` ; les nœuds de fichiers sont dans une arène, désignés par numéro : ni `RefCell` partagé, ni référence croisée. Préparer les machines comme `prepareWorld` pour ce que le corpus lit (`/etc/passwd`, `/etc/group`, droits de `/etc/shadow`).
- [ ] **Step 4:** `cargo test --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo fmt --check` verts ; commit `feat(moteur): workspace Rust, monde simulé et journal d'événements`.

### Task 3: Commandes, partie et mission « Premier contact »

**Files:**
- Create: `backend/crates/engine/src/{shell/,commands/{mod,cat,nmap,curl,game,manual}.rs,services/http.rs,game/{mission,run,journal,objectives,scoring,actions}.rs}`, `backend/crates/missions/src/{lib.rs,registry.rs,catalogue/,initiation/}`, `backend/crates/missions/tests/corpus.rs`

**Interfaces — Produces :**

```rust
pub trait Command { fn name(&self) -> &'static str; fn summary(&self) -> &'static str; fn manual(&self) -> &Manual;
                    fn run(&self, ctx: &mut CommandContext<'_>) -> CommandResult; }
pub struct CommandRegistry;     // with_defaults(), register(Box<dyn Command>), get(&str)
pub struct ExecOutput;          // stdout, stderr, exit_code, clear, masked?, chunks? — même JSON qu'aujourd'hui
pub enum RunAction;             // les 8 types connus
pub enum SavedAction { Known(RunAction), Foreign(serde_json::Value) }
pub trait Mission { fn id(&self) -> &'static str; fn flag(&self) -> &str; fn base_xp(&self) -> u32;
                    fn objectives(&self) -> &[Objective]; fn paths(&self) -> &[FlagPath];
                    fn create_world(&self, clock: SimClock) -> World; }
pub struct MissionRun;          // new(&'static dyn Mission, started_at_ms), restore(…, actions, budget: &dyn Budget) -> Result<Self, ReplayError>,
                                // execute(&str) -> ExecOutput, request_hint() -> Option<Hint>, prompt(), state() -> RunState (XP comprise),
                                // actions() -> &[SavedAction], transcript() -> &[TranscriptEntry] (facultatif : le rejeu serveur ne le garde pas)
pub trait Budget { fn exhausted(&self) -> bool; }                          // moteur : consulté ; horloge réelle : hors du moteur
// missions
pub fn registry() -> &'static MissionRegistry;                             // get(id), all(), card(id) -> MissionCard (titre, thématique, niveau, format, étiquettes, résumé, briefing, périmètre)
```

- [ ] **Step 1:** `corpus.rs` rejoue chaque fichier de `backend/corpus/etape-1` et compare sortie, invite, événements et état final ; l'échec montre le scénario, l'étape et la différence. Le voir échouer.
- [ ] **Step 2:** Tests unitaires : une action étrangère reste à sa place dans `actions()` (Review Focus 1) ; `restore(actions())` redonne le même état ; budget épuisé → `ReplayError::Budget` ; ligne avec `|`, `>`, `$`, `*` ou `;` non protégé → message « pas encore porté » et aucun événement ; calcul d'XP repris de `scoring.test.ts`.
- [ ] **Step 3:** Implémenter jusqu'au corpus vert. `submit` et `hint` passent par un objet `Game` reçu dans le contexte, pas par `MissionRun` ; `MissionRun` délègue au journal (`Journal`) et aux objectifs (`ObjectiveTracker`).
- [ ] **Step 4:** Mêmes vérifications que Task 2, step 4 ; commit `feat(moteur): commandes de base et mission « Premier contact »`.

### Task 4: Moteur dans le navigateur

**Files:**
- Create: `backend/crates/engine-wasm/src/{lib.rs,session.rs,dto.rs}`, `backend/scripts/build-wasm.sh`, `backend/scripts/generate-types.sh`, `backend/crates/engine-wasm/tests/parity.mjs`, `frontend/src/domain/generated/*.ts`

**Interfaces — Produces (JavaScript) :**

```ts
class GameSession {
  static create(missionId: string, startedAt: string): GameSession;
  static restore(missionId: string, startedAt: string, actions: SavedAction[]): GameSession;
  execute(line: string): ExecOutput;
  requestHint(): Hint | null;
  prompt(): string;
  state(): RunState;            // objectifs, phase, progression, chemins, indices utilisés, XP
  actions(): SavedAction[];
  transcript(): TranscriptEntry[];
  free(): void;
}
```

- [ ] **Step 1:** `parity.mjs` (Node, `node --test`) rejoue tout le corpus par `GameSession` et compare comme en natif ; un second test vérifie qu'un identifiant de mission inconnu lève une erreur lisible. Les voir échouer.
- [ ] **Step 2:** Implémenter la façade : conversion et délégation seulement, aucune règle de jeu. Types générés par `ts-rs` dans `frontend/src/domain/generated/`, sans `bigint` ; `generate-types.sh --check` échoue s'ils ne sont pas à jour.
- [ ] **Step 3:** `build-wasm.sh` produit le module optimisé pour le poids (`opt-level = "z"`, LTO, `wasm-opt`) et affiche sa taille brute et compressée ; noter les valeurs dans le rapport.
- [ ] **Step 4:** Commit `feat(moteur): module WebAssembly et types partagés`.

### Task 5: Serveur

**Files:**
- Create: `backend/crates/application/src/{domain/,ports/,use_cases/}`, `backend/crates/infrastructure/src/{sqlite/,password.rs,clock.rs,replay.rs}`, `backend/crates/infrastructure/migrations/0001_base.sql`, `backend/crates/api/src/{main.rs,composition.rs,config.rs,routes/,session.rs,security.rs,errors.rs}`, tests dans chaque crate

**Interfaces — Produces :**

```rust
// ports (application)
pub trait UserRepository; pub trait SessionRepository; pub trait PasswordHasher; pub trait Clock; pub trait TokenGenerator;
pub trait RunRepository { /* find, delete, commit(RunCommit) -> Result<SavedState, CommitError> : partie et progression, une transaction */ }
pub trait ReplayRunner { /* async replay(ReplayInput) -> Result<ReplayOutcome, ReplayFailure> */ }
// cas d'usage : Login, Logout, CurrentSession, LoadRun, SaveRun, ResetRun, ListMissions — chacun une structure avec `execute`
```

Routes : `GET /api/health` ; `POST /api/auth/connexion` `{ email, password }` → 200 `{ user }` ou 401 ; `POST /api/auth/deconnexion` → 204 ; `GET /api/session` → 200 ou 401 ; `GET /api/missions` ; `GET|PUT|DELETE /api/missions/:id/run`.

- [ ] **Step 1:** Tests de contrat des dépôts, exécutés sur la version en mémoire et sur SQLite ; tests des cas d'usage sur les versions en mémoire, dont : partie recommencée pendant le rejeu → rien n'est écrit ; progression jamais diminuée ; action étrangère conservée.
- [ ] **Step 2:** Tests HTTP sur une copie de `legacy.db` : Alice et Zoé se connectent avec leur mot de passe ; mauvais mot de passe et compte inconnu → même réponse 401, vérification scrypt faite dans les deux cas ; cookie `cyberlab.session_token` `HttpOnly; SameSite=Lax; Max-Age=604800`, et `Secure` avec préfixe `__Secure-` sauf pour `http://localhost` ; `Origin` étranger → 403, absent → accepté ; `GET /api/session` ne prolonge pas la session ; `PUT run` rejoue et ignore tout résultat annoncé ; mêmes statuts et messages que `src/app/api/missions/[id]/run/route.test.ts` (400, 401, 404, 409, 413, 422, 429).
- [ ] **Step 3:** Implémenter. Première migration : `CREATE TABLE IF NOT EXISTS` au schéma actuel, puis suppression des sessions. Jeton de 32 octets aléatoires, seule son empreinte SHA-256 en base. scrypt et rejeu dans un fil bloquant. `PUBLIC_URL` et `DATABASE_URL` validées au démarrage. En-têtes de `src/lib/security-headers.ts`, plus COOP et COEP.
- [ ] **Step 4:** Mêmes vérifications que Task 2, step 4 ; commit `feat(serveur): connexion et sauvegarde vérifiée des parties`.

### Task 6: Frontend

**Files:**
- Create: `frontend/{package.json,vite.config.ts,tsconfig.json,eslint.config.js,index.html,vitest.config.ts,README.md}`, `frontend/src/{main.tsx,domain/,application/,infrastructure/,presentation/}` avec tests

**Interfaces — Produces :**

```ts
// application/ports
interface GameEngine { load(): Promise<void>; create(missionId: string, startedAt: string): GameSessionPort;
                       restore(missionId: string, startedAt: string, actions: SavedAction[]): GameSessionPort; reset(): Promise<void>; }
interface RunGateway { load(missionId: string): Promise<SavedRun | null>; save(missionId: string, startedAt: string, actions: SavedAction[]): Promise<SaveResult>; reset(missionId: string): Promise<void>; }
interface SessionGateway { current(): Promise<User | null>; login(email: string, password: string): Promise<LoginResult>; logout(): Promise<void>; }
// application
class RunSynchronizer { constructor(gateway: RunGateway, timer: Timer); /* schedule, flush, subscribe, status */ }
class MissionPlayer { constructor(engine: GameEngine, sync: RunSynchronizer); /* open, execute, hint, restart, subscribe, snapshot */ }
```

- [ ] **Step 1:** Projet Vite avec proxy `/api` vers le port 4000 et en-têtes COOP/COEP ; règle ESLint des couches, prouvée par un import interdit dans un test de la configuration.
- [ ] **Step 2:** Tests sans React : `RunSynchronizer` (cas de `MissionScreen.sync.test.tsx` : une sauvegarde à la fois, reprise après 503 et coupure, 401, 409, 422 ; Review Focus 3 et 4) ; `MissionPlayer` (Review Focus 5 : un moteur factice qui lève une erreur interne est rechargé, la partie restaurée sans la ligne fautive).
- [ ] **Step 3:** Implémenter les couches ; reprendre depuis `src/` les jetons et les 13 thèmes, le terminal, l'en-tête, les objectifs, les indices, l'ordre de mission, l'état de sauvegarde et le formulaire de connexion, sans changement visuel. Pages : `/connexion`, `/missions/:id`, introuvable ; `/` renvoie vers `/missions/initiation` pendant cette étape. Le module WebAssembly est chargé à l'ouverture d'une mission seulement.
- [ ] **Step 4:** Tests de composants repris pour les composants portés ; `npm test`, `typecheck`, `lint`, `build` dans `frontend/` ; commit `feat(frontend): connexion et mission jouable avec le moteur Rust`.

### Task 7: Essai de bout en bout et mesures

**Files:**
- Create: `frontend/e2e/{premier-contact,sauvegarde}.spec.ts`, `frontend/playwright.config.ts`, `docs/superpowers/plans/2026-12-21-plan-10-mesures.md`
- Modify: `README.md` (section « Refonte en cours »)

- [ ] **Step 1:** e2e (ordinateur, iPhone, iPad) contre l'API et une copie de `legacy.db` : connexion d'Alice, reprise de sa partie à moitié faite, fin par la solution, « Mission accomplie », rechargement → toujours accomplie ; indice demandé et conservé ; réseau coupé puis rétabli → sauvegarde faite ; session supprimée pendant la partie → lien de connexion puis retour sur la mission.
- [ ] **Step 2:** Mesures sur le build de production, médiane de 20 essais dans Chromium au processeur ralenti 6 fois : chargement et compilation du module, durée de chaque commande de la solution, reprise d'une partie de 200 actions ; poids du module brut et compressé, part du code et part du contenu.
- [ ] **Step 3:** Comparer aux points d'arrêt de la conception (50 ms par commande simple ; 3 Mo compressés pour le moteur entier, projection expliquée) et aux mêmes mesures sur l'application actuelle ; conclure par « continuer » ou « revoir ».
- [ ] **Step 4:** Toutes les suites, racine comprise ; commit `test(refonte): premier contact de bout en bout et mesures`.
