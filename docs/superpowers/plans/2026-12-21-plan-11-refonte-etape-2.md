# Plan 11 — Refonte, étape 2 : le monde simulé et le shell

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Le moteur Rust exécute tout le langage du shell actuel (listes, tubes, redirections, variables, substitutions, boucles, scripts bash, changement d'utilisateur) sur un monde complet (fichiers, droits, comptes, processus), avec les mêmes sorties que le moteur TypeScript.

**Architecture:** `shell/` se sépare en syntaxe, développement, session, exécution et interprète ; chacun ne connaît que ceux qui le précèdent. Le monde gagne des fichiers modifiables, des comptes et une table de processus. Le moteur TypeScript reste la référence : corpus enregistré et comparaison aléatoire.

**Tech Stack:** Rust 1.100 (aucune nouvelle dépendance dans `engine` et `missions`), wasm-bindgen, TypeScript et Vitest pour les outils de corpus et l'interface.

**Spec:** `docs/superpowers/specs/2026-12-21-refonte-rust-design.md` ; points reportés : `docs/superpowers/plans/2026-12-21-plan-10-suivi.md` (« Étape 2 »).

## Global Constraints

- Toutes les contraintes globales du plan 10 restent valables (français, couches, `HashMap` interdit, `i64`/`u64`, pas de `unwrap`/`expect`/`panic!` hors tests, fichiers ≤ 400 lignes hors tests, trait seulement à une frontière ou avec deux implémentations, `src/` et `e2e/` intacts).
- Référence du comportement : `src/engine/{world,shell,commands,game}`. Mêmes messages au caractère près, mêmes codes, mêmes événements dans le même ordre, mêmes limites (`shell/limits.ts`, `limits.ts`, `commands/limits.ts`).
- Ce n'est pas une traduction ligne à ligne : pas de classe unique de 800 lignes, pas de compteur global caché, pas d'exception simulée. Un arrêt remonte par `Result`.
- Toute récursion dont le joueur choisit la profondeur est bornée par une limite explicite, jamais par la pile, en natif comme en WebAssembly.
- Une commande pas encore portée arrête toute la ligne avec `(CyberLab) pas encore porté : <quoi>`, même au milieu d'un tube ou d'un script.
- Longueurs de texte comptées en caractères Unicode, sauf les 500 unités UTF-16 d'une ligne. Toute différence acceptée va dans `backend/corpus/DIVERGENCES.md`.
- `backend/corpus/etape-1` reste reproduit à l'identique après chaque tâche.
- Ports : API 4000, interface 5180 ; e2e 4100 et 5273. Ne jamais toucher à 3000, 3123 et 5173.

## Commandes portées à cette étape

Celles du shell lui-même, et celles sans lesquelles comptes, sessions et processus ne se voient pas : `true`, `false`, `:`, `cd`, `pwd`, `export`, `unset`, `env`, `set`, `test`, `[`, `echo`, `printf`, `umask`, `history`, `type`, `which`, `clear`, `id`, `whoami`, `bash`, `sh`, `source`, `.`, `exit`, `su`, `sudo`, `ps`, `kill`.

## Hors de cette étape

Les autres commandes, `man`, `help` et la complétion par Tab (étape 3, elle lit toutes les commandes) ; connexion `ssh` et `ftp`, scripts Python et JavaScript, correction, autres missions (étape 4) ; onglet Code (étape 6).

## Review Focus

1. Script qui se relance lui-même, `bash -c` ou `$(…)` imbriqués, `X=$X$X` en boucle → le message de limite, en moins de 3 s, jamais un arrêt du moteur WebAssembly ni du serveur.
2. Accents et emojis dans `${X#é}`, `${#X}`, `[é-ü]*`, `printf '%-5s'` → même résultat que la référence, hors compte des emojis.
3. Fichier lu et écrit par la même ligne (`cat f > f`, `cat f >> f`, `for` qui réécrit son fichier) → le résultat de bash, comme aujourd'hui.
4. Mot de passe tapé pour `su` ou `sudo` → absent de la transcription et de l'historique des flèches, présent dans le journal ; un mot de passe vide compte comme une action.
5. Ligne arrêtée au milieu (journal des événements plein, limite, shell tué) puis partie rechargée → même monde et même invite qu'avant le rechargement.

---

### Task 1: Référence de l'étape 2

**Files:**
- Create: `tools/corpus/trial/{world,mission}.ts`, `tools/corpus/stage2/*.ts` (scénarios par sujet), `backend/corpus/etape-2/*.json`, `tools/corpus/vfs/{record,random}.ts`, `backend/corpus/etape-2-fichiers/*.json`
- Modify: `tools/corpus/{record,scenario,record.test}.ts`, `tools/corpus/fuzz/` (nouvelles sortes de lignes), `backend/corpus/README.md`, `package.json` si une commande manque

**Interfaces — Produces:**
- Le monde d'essai, décrit une seule fois en données (`backend/corpus/monde-essai.json`), lu par les deux moteurs : 2 machines ; comptes avec mot de passe, sans mot de passe et verrouillé ; `/etc/sudoers` avec `NOPASSWD`, règle par commande, inclusion et ligne invalide ; processus déclarés, dont un relancé par `cron` ; fichier surveillé (`watches`) avec un test nommé, un test de script et une disparition ; scripts prêts (droits, `#!`, binaire).
- Même format `CorpusFile`, avec `mission: "essai"` ; actions `cmd`, `hint`, `interrupt` et `file-write`.
- Un fichier d'opérations sur les fichiers : `{ operations: { name, arguments, who, atMs, result | error }[], tree: { path, kind, ino, owner, group, mode, mtimeMs, size }[] }`.

- [ ] **Step 1:** Scénarios : au moins 200, tirés de `expand`, `executor`, `script`, `session`, `glob`, `arith`, `builtins`, `perm` (`su`, `sudo`, `id`), `system` (`ps`, `kill`) et `missionRun.{files,clock}` (tests actuels), plus une série par ligne de « Review Focus ». Seules les commandes portées à l'étape 1 et ci-dessus y figurent : un test le vérifie.
- [ ] **Step 2:** Au moins 30 suites d'opérations de fichiers (écriture, ajout, création, suppression, renommage, liens, droits, propriétaires, dates, limites de taille et de nombre), enregistrées en appelant directement `Vfs`.
- [ ] **Step 3:** `corpus:fuzz` tire aussi : syntaxe complète sur les commandes portées, scripts de plusieurs lignes, suites `su`/`sudo`/`exit`/`kill`, opérations de fichiers. Le moteur Rust peut encore refuser ; une différence hors refus fait échouer.
- [ ] **Step 4:** `npm test`, `typecheck`, `lint`, `corpus:check` à la racine ; le moteur Rust reproduit toujours `etape-1`. Commit `feat(corpus): monde d'essai et parties de référence de l'étape 2`.

### Task 2: Fichiers et comptes

**Files:**
- Modify: `backend/crates/engine/src/vfs/`, `backend/crates/engine/src/world/{accounts,disk_setup,host,mod}.rs`
- Create: `backend/crates/engine/src/world/{groups,sudoers}.rs` selon le découpage retenu, `backend/crates/missions/tests/files_corpus.rs`

**Interfaces — Produces:**

```rust
/// Qui agit et quand : reçu par toute opération qui modifie le disque.
pub struct Author<'a> { /* who: &Credentials, now_ms: i64 */ }
impl Vfs {   // chacune -> Result<_, VfsError>
    write(path, content, WriteMode /* Replace | Append */, mode, &Author); create_directory; create_directories; touch;
    remove; remove_directory; rename(from, to); symlink; set_mode; set_owner(path, owner, group, follow); set_mtime;
    stat; lstat; list; read; real_path; path_of(ino); steps() -> u64 /* composants parcourus */ }
impl World { host_mut(HostId) -> &mut Host }
impl Host  { files_mut(); users() -> UserDatabase; password_of(user) -> Option<&str> }
pub struct Sudoers;   // read(&Host), rules_for(&Credentials), allows(&Credentials, argv, target)
impl HostBuilder { pub fn account(Account) }   // uid, gid, groupes, dossier, shell et mot de passe facultatifs
```

- [ ] **Step 1:** `files_corpus.rs` rejoue `etape-2-fichiers` : résultat ou erreur de chaque opération, arbre final. Le voir échouer.
- [ ] **Step 2:** Tests portés de `vfs.test.ts`, `perm.test.ts` (monde) et `users.test.ts`, règles de `sudoers` comprises. Les voir échouer.
- [ ] **Step 3:** Implémenter. Place d'un nœud supprimé réutilisée, nombre de nœuds et taille totale tenus à jour, nombre de caractères gardé avec le contenu (un ajout ne recompte pas tout), numéros d'inode jamais réutilisés comme aujourd'hui.
- [ ] **Step 4:** Vérifications habituelles (voir « Vérifications ») ; commit `feat(moteur): fichiers modifiables, comptes et règles sudo`.

### Task 3: Processus

**Files:** Create: `backend/crates/engine/src/world/processes/{mod,table,process,signals,units,cron,logins}.rs` avec leurs tests

**Interfaces — Consumes:** `Host`, `UserDatabase` (Task 2). **Produces:**

```rust
pub struct ProcessTable;   // une par machine : list, spawn(NewProcess) -> Option<Pid>, end(&[Pid]), send_signal(Pid, Signal, &Credentials, now_ms) -> SignalOutcome
pub enum SignalOutcome;    // mêmes cas que `SignalOutcome` de processes.ts
impl World { fn respawn_due(&mut self, …) -> Vec<GameEvent> }   // relances de cron, une fois par pas d'horloge
```

- [ ] **Step 1:** Tests portés des parties « table », « signaux », « unités » et « cron » de `system.test.ts` qui n'ont besoin d'aucune commande. Les voir échouer.
- [ ] **Step 2:** Implémenter : table préparée (noyau, systemd, services), numéros, signaux, unités, relances, connexions enregistrées. Un service dont l'unité est arrêtée n'écoute plus.
- [ ] **Step 3:** Vérifications ; commit `feat(moteur): processus, signaux et services`.

### Task 4: Syntaxe du shell

**Files:** Create: `backend/crates/engine/src/shell/{syntax/{mod,ast,lexer,parser,script_reader}.rs,history.rs,expansion/{arithmetic,pattern,escapes}.rs}` avec leurs tests ; le `lexer.rs` de l'étape 1 disparaît quand la Task 5 branche le nouveau

**Interfaces — Produces:**

```rust
pub(crate) fn parse(text: &str) -> Result<Script, SyntaxError>;        // SyntaxError : message exact de bash ou « (CyberLab) … »
pub(crate) struct ScriptReader;  // next() -> Option<Result<Script, ScriptError { line, near }>>, une commande complète à la fois
pub(crate) struct Script { items: Vec<ListItem /* connecteur, Pipeline */> }   // mots en segments : texte, protégé, "…", paramètre, substitution
pub(crate) struct History;       // expand(line) -> Result<Expanded { line, changed }, HistoryError>, record(line), entries()
pub(crate) fn evaluate(expression: &str, variables: &dyn Fn(&str) -> Option<String>, work: &mut ArithmeticWork) -> Result<i64, ArithmeticError>;
pub(crate) struct Pattern;       // compile, matches, longueur du préfixe et du suffixe pour ${X#…} et ${X%…}, étapes comptées
```

- [ ] **Step 1:** Tests portés de `lexer`, `parser`, `ast`, `glob`, `arith` (dans `expand.test.ts`) et de l'historique, avec `HISTORY_HINT`. Les voir échouer.
- [ ] **Step 2:** Implémenter ces modules sans dépendance vers le monde, la session ni les commandes. `cat a | "b` donne la même erreur que la référence.
- [ ] **Step 3:** Vérifications ; commit `feat(moteur): syntaxe complète du shell`.

### Task 5: Développement et exécution

**Files:** Create: `backend/crates/engine/src/shell/{expansion/{mod,braces,tilde,parameters,fields,globbing}.rs,execution/{mod,line,pipeline,command,redirection,stream,for_loop}.rs,session/{mod,environment}.rs}`, `backend/crates/engine/src/commands/{builtins/,programs.rs}` ; Modify: `commands/{mod,context,registry}.rs`, `limits.rs`, `game/run.rs`

**Interfaces — Consumes:** Task 2 (`Vfs`, `Author`), Task 4. **Produces:**

```rust
/// Ce que le développement des mots demande à l'exécution ; les tests en ont une version simple.
pub(crate) trait ExpansionScope { variable; set_variable; parameters; last_status; substitute(source) -> Result<String, Stop>; files; … }
/// Raison d'arrêter plus que la commande en cours ; remplace l'usage direct d'`Interruption` dans le shell.
pub(crate) enum Stop { Interrupted(Interruption), LimitReached(…), Expansion(…), Unported(…), ShellClosed, ScriptStopped(…) }
pub(crate) struct Environment;   // variables dans l'ordre d'ajout (celui d'`env`), exportées ou non
impl CommandContext { stdin(), stdin_is_terminal(), is_alone_on_line(), is_in_subshell(), environment_mut(), last_status(), … }
```

`Interruption` reste ce que les commandes rendent ; y ajouter seulement les cas qu'une commande déclenche.

- [ ] **Step 1:** Le corpus `etape-2` (sujets : développement, exécution, commandes internes) est rejoué par `backend/crates/missions/tests/corpus.rs` avec la mission d'essai (option de compilation `testing` du crate `missions`, partagée avec `examples/fuzz.rs`). Le voir échouer. Tests portés de `expand`, `executor` et `builtins`.
- [ ] **Step 2:** Implémenter l'ordre de bash : accolades, tilde, paramètres, découpage, motifs ; puis redirections, puis affectations. Un maillon de tube est un sous-shell. Les erreurs précèdent la sortie à l'écran, la suivent dans un fichier.
- [ ] **Step 3:** Commandes `true`, `false`, `:`, `cd`, `pwd`, `export`, `unset`, `env`, `set`, `test`, `[`, `echo`, `printf`, `umask`, `history`, `type`, `which`, `clear`, `id`, `whoami` ; programmes désignés par leur chemin.
- [ ] **Step 4:** Travail de la ligne compté comme la référence (événements gardés, composants de chemin, texte), partagé par les commandes et scripts qu'elle lance. Budget lu dans chaque boucle dont le joueur choisit la longueur.
- [ ] **Step 5:** `corpus:fuzz` sans différence hors refus sur 20 000 parties ; vérifications ; commits par sujet.

### Task 6: Scripts bash et fichiers du joueur

**Files:** Create: `backend/crates/engine/src/shell/execution/script.rs`, `backend/crates/engine/src/commands/bash.rs`, `backend/crates/engine/src/game/player_files.rs`, `backend/crates/engine/src/world/watches.rs` ; Modify: `game/{run,journal}.rs`

**Interfaces — Consumes:** Task 5. **Produces:**

```rust
impl MissionRun { write_file(&mut self, path: &str, content: &str) -> FileWriteOutcome; script_file(&self, path: &str) -> Option<&str> }
```

- [ ] **Step 1:** Scénarios `etape-2` des scripts et des fichiers rejoués et vus en échec ; tests portés de `script.test.ts` et `missionRun.files.test.ts`.
- [ ] **Step 2:** `bash f`, `sh f`, `bash -c`, `bash < f`, `./f`, `source f`, `. f` ; numéros de ligne dans les messages ; `script_run` et `script_ended` ; fichiers surveillés testés en fin de ligne et de script ; `set -e`, `read`, `shift`… arrêtent le script comme aujourd'hui.
- [ ] **Step 3:** Action `file-write` : mêmes règles, fusion de deux écritures à la suite, tout appliqué au rejeu.
- [ ] **Step 4:** Test : un script qui se relance, `bash -c` imbriqués et 64 niveaux de substitutions donnent leur message en natif avec la pile du fil de rejeu du serveur, et en WebAssembly. Vérifications ; commit `feat(moteur): scripts bash et fichiers du joueur`.

### Task 7: Changer d'utilisateur, tuer un processus

**Files:** Create: `backend/crates/engine/src/shell/session/{frame,modes}.rs`, `backend/crates/engine/src/commands/{su,sudo,exit,ps,kill}.rs` (dossiers si plus de 400 lignes)

**Interfaces — Consumes:** Tasks 2, 3, 5, 6. **Produces:**

```rust
pub(crate) struct Session;       // pile de shells ouverts ; une commande garde le sien jusqu'à sa fin
pub(crate) trait Mode { prompt(); is_masked(); handle(line, …) -> …; interrupt(…) -> … }   // programme qui lit les lignes tapées
impl MissionRun { interrupt(&mut self) -> ExecOutput; history(&self) -> &[String] }
```

- [ ] **Step 1:** Scénarios `su`, `sudo`, `exit`, `ps`, `kill`, `interrupt` rejoués et vus en échec ; tests portés de `perm.test.ts`, `session.test.ts` et `system.test.ts` pour ces commandes, et de `missionRun.clock.test.ts`.
- [ ] **Step 2:** Implémenter. Fermer un shell ferme ses processus ; tuer le shell arrête la ligne et tout ce qu'elle a lancé ; `sudo commande` impose une identité le temps de la commande ; cron relance au début de la ligne.
- [ ] **Step 3:** Première commande qui en lance une autre (`sudo`) : limite d'imbrication, coût par lancement, commandes internes introuvables, « pas encore porté » quand la commande existe sans être portée.
- [ ] **Step 4:** Mot de passe absent de la transcription et de `history()`, saisie vide journalisée. `corpus:fuzz` sans différence sur 20 000 parties ; vérifications ; commit `feat(moteur): sessions, su, sudo et processus`.

### Task 8: Navigateur et mesures

**Files:** Modify: `backend/crates/engine-wasm/`, `backend/scripts/generate-types.sh`, `frontend/src/{domain,application,infrastructure,presentation}/`, `frontend/e2e/`, `frontend/mesures/` ; Create: `docs/superpowers/plans/2026-12-21-plan-11-mesures.md`

- [ ] **Step 1:** `GameSession` : `interrupt()`, `history()`, `writeFile(path, content)`, `scriptFile(path)`. Corpus `etape-1` et `etape-2` rejoués en WebAssembly ; Review Focus 1 aussi.
- [ ] **Step 2:** Constantes partagées générées avec les types (longueur d'une ligne, nom de l'en-tête du joueur) ; les copies écrites à la main disparaissent.
- [ ] **Step 3:** Interface : flèches alimentées par `history()`, saisie masquée, Ctrl+C transmis au programme en cours, écran vidé par `clear`. e2e sur les trois appareils : une ligne avec tube, redirection et boucle ; `su` avec mot de passe puis `exit` ; rechargement au milieu d'un shell ouvert.
- [ ] **Step 4:** Mesures avec la méthode de l'étape 1 : mêmes lignes qu'à l'étape 1, puis un tube de trois commandes, une boucle de 100 tours et un script de 50 lignes ; temps du rejeu de 200 actions ; poids du module et nouvelle projection du moteur entier. Conclusion « continuer » ou « revoir » selon les deux points d'arrêt.
- [ ] **Step 5:** Toutes les suites, racine comprise ; commit `feat(refonte): shell complet dans le navigateur et mesures`.

## Vérifications

À la fin de chaque tâche : `cargo test --workspace`, `cargo clippy --workspace --all-targets --all-features -- -D warnings`, `cargo fmt --check`, `cargo check` wasm32 sur `engine`, `missions` et `engine-wasm`, `generate-types.sh --check`, `npm run corpus:check`, et `corpus:fuzz` (5 000 parties au moins). Les suites de l'interface et de la racine quand elles sont touchées.
