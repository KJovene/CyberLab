# Plan 12 — Refonte, étape 3 : les commandes

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Le moteur Rust exécute 72 des 78 commandes qui lui manquent, avec leur manuel et la complétion par Tab, et donne exactement les mêmes résultats que le moteur TypeScript.

**Architecture:** Une commande est un type qui implémente `Command`, dans son fichier (ou son dossier au-delà de 400 lignes), plus une ligne au registre. Ce que plusieurs commandes partagent a son propre module : entrées de texte, expressions régulières, parcours de dossiers, commandes lancées par une autre. Le moteur TypeScript reste la référence : corpus enregistré et comparaison aléatoire.

**Tech Stack:** Rust 1.100 (aucune nouvelle dépendance dans `engine` et `missions`), wasm-bindgen, TypeScript et Vitest pour les outils de corpus et l'interface.

**Spec:** `docs/superpowers/specs/2026-12-21-refonte-rust-design.md` ; points reportés : `docs/superpowers/plans/2026-12-21-plan-11-suivi.md` (« Étape 3 »).

## Global Constraints

- Toutes les contraintes globales des plans 10 et 11 restent valables (français, couches, `HashMap` interdit, `i64`/`u64`, pas de `unwrap`/`expect`/`panic!` hors tests, fichiers ≤ 400 lignes hors tests, trait seulement à une frontière ou avec deux implémentations, `src/` et `e2e/` de la racine intacts, `unsafe` interdit).
- Référence : `src/engine/commands` et `src/engine/shell/complete.ts`. Mêmes messages au caractère près, mêmes codes, mêmes événements dans le même ordre, mêmes manuels, mêmes limites (`commands/limits.ts`, constantes d'`awk`, `sed`, `grep`, `find`, `xargs`).
- Pas une traduction ligne à ligne : pas de fichier `textutils` de 1 600 lignes, pas d'exception simulée. Un arrêt remonte par `Result`.
- Une ligne finit en moins de 3 s et n'arrête jamais le moteur. Le travail que la référence compte est compté pareil, unité pour unité (P11-R6). Celui qu'elle ne compte pas passe par `charge_uncounted`, à un prix mesuré (P11-R18), donné par le code qui fait le travail (P11-R19).
- Aucune commande ne construit d'avance la liste complète d'une arborescence ni une sortie plus longue que la limite. Mémoire d'une ligne ≤ 64 Mo.
- Longueurs en caractères Unicode. Toute différence acceptée va dans `backend/corpus/DIVERGENCES.md`, avec sa raison. Sont acceptés d'avance par la conception : le compte des emojis, le moment exact où une recherche de motif abusive s'arrête, et le seuil de refus d'un motif démesuré.
- `etape-1`, `etape-2`, `etape-2-fichiers` et `etape-2-monde` restent reproduits à l'identique, et leurs fichiers ne changent pas.
- Ports : API 4000, interface 5180 ; e2e 4100 et 5273. Ne jamais toucher à 3000, 3123 et 5173.
- Le dépôt est public : aucun nom, e-mail ni chemin personnel.

## Hors de cette étape

`ssh`, `ftp`, `nc`, `python`, `python3` et `node` (étape 4, avec les services et les scripts) restent « pas encore porté ». Correction et missions : étape 4. Onglet Code : étape 6.

## Review Focus

1. Un fichier à la fois lu et écrit : `sort f > f`, `sort -o f f`, `tee f < f`, `sed -i` sur un lien, `cp f f`, `mv d d/x`, `cp -r d d/x` → le résultat de la référence, jamais un fichier à moitié écrit (Tasks 3, 4, 7).
2. Dossiers en boucle par lien, dossier interdit au milieu, dossier de 5 000 fichiers, 200 niveaux : `rm -r`, `cp -r`, `ls -R`, `du`, `tree`, `find` → tous finissent, avec les mêmes messages, et `rm -r` ne suit jamais un lien (Tasks 4, 6, 8).
3. Texte sans fin de ligne, `\r\n`, vide, avec un octet nul, accent coupé par `cut -b`, `head -c`, `xxd` ou `split -b` → même texte que la référence (Tasks 2, 3).
4. Motif coûteux ou qui ne consomme rien : `(a*)*b`, `x*` avec `s///g`, `gsub(/x*/, "-")`, `grep -o ''`, sur 1 Mio → même résultat ou même message, jamais plus de 3 s (Tasks 5, 7, 9).
5. Tab à un mauvais moment : pendant un mot de passe, dans un dossier interdit, au milieu d'un mot entre guillemets, avec 500 réponses → rien ne fuit, rien ne se bloque, la ligne tapée n'est jamais perdue (Task 12).

---

### Task 1: Référence de l'étape 3

**Files:**
- Create: `backend/corpus/monde-atelier.json`, `tools/corpus/stage3/*.ts` (un fichier par famille), `backend/corpus/etape-3/*.json`, `tools/corpus/fuzz/lines/{text,files,search,system,network,manual}.ts`
- Modify: `tools/corpus/{record,scenario,ported,record.test}.ts`, `tools/corpus/trial/*.ts` (le monde devient un paramètre), `tools/corpus/fuzz/*`, `backend/crates/missions/src/testing/`, `backend/crates/missions/examples/fuzz.rs`, `backend/corpus/README.md`

**Interfaces — Produces:**
- Mission « atelier » (`"mission": "atelier"`), lue par les deux moteurs dans `monde-atelier.json` : textes variés (accents, emoji, `\r\n`, sans fin de ligne, vide, octet nul, colonnes, journaux, CSV) ; arborescence avec liens, boucle, dossier interdit, droits et dates variés ; unités actives, arrêtées et en échec ; connexions passées ; crontab de deux comptes ; deux interfaces réseau et des ports à l'écoute. `monde-essai.json` ne change pas.
- `workshop(name, covers, actions, startedAt?)` dans `scenario.ts`, à côté de `trial`.
- `final` d'un fichier de l'étape 3 contient aussi `history`, `masked`, `processes` et `variables` (P11-R28).
- `corpus:fuzz --only famille[,famille]` ne tire que ces lignes ; `ported.ts` donne la liste des commandes portées.

- [ ] **Step 1:** Au moins 350 scénarios, tirés de tous les tests actuels de `src/engine/commands/*.test.ts` (hors `ssh`, `ftp`, `nc`), `complete.test.ts` et `help.test.ts`, plus au moins un par ligne de « Review Focus » et un par limite. Chaque option documentée dans un manuel apparaît dans au moins un scénario : un test le vérifie, et cite les options manquantes.
- [ ] **Step 2:** Lignes tirées au sort par famille : options valides, groupées, inconnues ou sans valeur, opérandes absents, tubes de deux ou trois commandes, redirections vers un fichier relu ensuite.
- [ ] **Step 3:** Combler P11-R28 dans les tirages : écriture refusée, deux enregistrements de suite, `passwd`, `group`, `sudoers` et crontab modifiés, rappels autres que `!!`, expiration de `sudo`, journal d'événements plein. La comparaison regarde aussi historique, saisie masquée, processus et variables.
- [ ] **Step 4:** Le moteur Rust répond « pas encore porté » aux scénarios de l'étape 3 ; le test du corpus les compte et compare tous ceux dont chaque commande est portée. Aucun scénario ne peut être sauté sans être compté.
- [ ] **Step 5:** `npm test`, `typecheck`, `lint`, `corpus:check` ; commit `feat(corpus): monde atelier et parties de référence de l'étape 3`.

### Task 2: Entrées de texte et premières commandes

**Files:** Create: `backend/crates/engine/src/commands/text/{mod,inputs,bytes,count,escapes}.rs`, `commands/{head,tail,wc,nl,rev,tee,seq,base64,tr,cut,paste}.rs` ; Modify: `commands/{registry,cat/mod,text_output}.rs`, `frontend/mesures/`

**Interfaces — Produces:**

```rust
pub(super) struct TextInput { pub name: String, pub content: SharedText, pub path: Option<String> }   // path : absent pour l'entrée standard
pub(super) struct ReadInputs { pub inputs: Vec<TextInput>, pub errors: Vec<String>, pub failed: bool, pub exhausted: bool }
/// Fichiers lus avec l'identité du shell, `-` pour l'entrée standard ; `Err` : réponse de la commande (trop de fichiers).
pub(super) fn read_inputs(files: &[&str], policy: &ReadPolicy, context: &mut CommandContext<'_>) -> Result<Result<ReadInputs, CommandResult>, Interruption>;
pub(super) struct ReadPolicy { pub command: &'static str, pub stops_at_first_error: bool, pub error: fn(&str, &str, VfsError) -> String }
pub(super) fn lines(text: &str) -> impl Iterator<Item = &str>;      // sans la fin de ligne finale
pub(super) fn from_bytes(bytes: &[u8]) -> String;                   // octets invalides : U+FFFD, comme TextDecoder
pub(super) fn parse_count(text: &str) -> Option<u64>;               // `10`, `1K`, `2MB`, `3b`
pub(super) fn unescape(text: &str) -> String;                       // printf, tr, paste -d
```

`SharedText` désigne le type de texte partagé déjà employé par le shell ; ne pas en créer un second.

- [ ] **Step 1:** Tests portés de `text.test.ts` et `textutils.test.ts` pour ces commandes ; scénarios `etape-3` correspondants vus en échec.
- [ ] **Step 2:** Implémenter. `tail -f` répond comme la référence. `cat` emploie `read_inputs` si cela ne change ni ses comptes ni ses messages.
- [ ] **Step 3:** Review Focus 3 : un test par commande qui coupe des octets.
- [ ] **Step 4:** Refaire les mesures de l'étape 2 (première commande, affichage compris, poids du module). Réduire le coût du premier appel : préparer les fonctions du shell pendant l'ouverture de la mission, sans retarder l'affichage de l'invite. Objectif : premier appel ≤ 25 ms au processeur ralenti 6 fois ; sinon, noter ce qui a été essayé.
- [ ] **Step 5:** Vérifications (voir la fin) ; commits par sujet.

### Task 3: Trier, comparer, découper

**Files:** Create: `commands/{sort,uniq,comm,column,strings,xxd,split,diff}/` ou `.rs`, `commands/checksums/{mod,md5,sha1,sha256}.rs`

**Interfaces — Consumes:** Task 2.

- [ ] **Step 1:** Tests portés de `textutils.test.ts` et `diff.test.ts` ; sommes de contrôle vérifiées sur les vecteurs publiés (RFC 1321, FIPS 180-4), sur 0, 55, 56, 63, 64 et 65 octets. Scénarios vus en échec.
- [ ] **Step 2:** Implémenter. `sort` : ordre de la référence (options `-n -r -u -k -t -f -h -o` et toutes celles qu'elle prend), tri stable, comparaisons comptées comme elle. Review Focus 1 pour `sort -o`.
- [ ] **Step 3:** Vérifications ; commit `feat(moteur): tri, comparaison et sommes de contrôle`.

### Task 4: Créer, copier, déplacer, supprimer

**Files:** Create: `commands/files/{mod,paths}.rs`, `commands/{ls,touch,mkdir,rm,rmdir,cp,mv,ln}/` ou `.rs`, `vfs/walk.rs`

**Interfaces — Produces:**

```rust
/// Parcours en profondeur, dans l'ordre de `list`, sans suivre les liens ; l'appelant décide à chaque élément.
pub(crate) enum Visit { Continue, SkipChildren, Stop }
pub(crate) struct TreeWalk;   // new(root, options) ; next(&Vfs, &Credentials) -> Option<WalkEntry { path, shown, depth, status, error }>
pub(super) fn shown_path(directory: &str, name: &str) -> String;     // `d/` + `f` → `d/f`
pub(super) fn trailing_slash_error(written: &str, path: &str, context: &CommandContext<'_>) -> Option<VfsError>;
```

`TreeWalk` ne garde que les dossiers ouverts, jamais la liste des fichiers. Il compte ses pas là où la référence les compte.

- [ ] **Step 1:** Tests portés de `files.test.ts`, `files.review.test.ts` et `fs.test.ts` (`ls`) ; scénarios vus en échec.
- [ ] **Step 2:** Implémenter. Droits, `umask`, dates et propriétaires après copie comme la référence ; un message par erreur et la suite traitée. Review Focus 1 et 2 : un test par ligne.
- [ ] **Step 3:** Écrire dans `passwd`, `group`, `shadow` ou `sudoers` par `cp`, `mv`, `rm`, `ln -s` et `( … )` : `id`, `su` et `sudo` relisent aussitôt (scénarios demandés par le suivi du plan 11).
- [ ] **Step 4:** Vérifications ; commit `feat(moteur): commandes de fichiers`.

### Task 5: Expressions régulières et `grep`

**Files:** Create: `backend/crates/engine/src/regex/{mod,posix,class,program,search}.rs`, `commands/grep/{mod,options,output}.rs`

**Interfaces — Produces:**

```rust
pub(crate) enum Syntax { Basic, Extended, Fixed }
pub(crate) struct RegexOptions { pub ignores_case: bool, pub whole_word: bool, pub whole_line: bool }
pub(crate) struct Regex;       // compile(patterns: &[&str], Syntax, RegexOptions) -> Result<Regex, RegexError> ; size() -> u64
pub(crate) struct RegexError;  // message de grep, sans son préfixe
pub(crate) struct Match { pub start: usize, pub end: usize, pub groups: Vec<Option<(usize, usize)>> }
/// Recherches comptées d'une commande (`sed`, `awk`, `grep -o`) : même prix que `RegexMeter` de la référence.
pub(crate) struct RegexMeter;  // find(&Regex, text, from, with_groups, context) -> Result<Option<Match>, RegexStop>
pub(crate) enum RegexStop { LineTooCostly, WorkExhausted, Interrupted(Interruption) }
```

La référence passe par `re2js` : syntaxe GNU traduite vers RE2, correspondance la plus à gauche puis la plus longue. Ici, un petit moteur propre au projet, en temps linéaire et sans retour arrière : analyse, programme d'instructions, simulation parallèle des états. La taille du programme suit les règles de RE2 (simplification des répétitions comprise), car elle entre dans les prix et dans la limite de 300.

- [ ] **Step 1:** Tests portés de `grep.test.ts`, et table des messages d'erreur de `regex.ts`. Outil de comparaison : 20 000 motifs tirés au sort × textes, dans les trois syntaxes, contre `compileGrep` de la référence (bornes, groupes, taille, message). Le voir échouer.
- [ ] **Step 2:** Implémenter `regex`. Classes `\w`, `[:alpha:]`, insensibilité à la casse et bords de mot de `re2js`, y compris hors ASCII.
- [ ] **Step 3:** Vitesse : chaque recherche permise par les limites reste sous 500 ms en WebAssembly sur ce PC. Si la simulation ne suffit pas, garder les ensembles d'états déjà vus (automate construit à la demande, mémoire bornée à 2 Mo).
- [ ] **Step 4:** `grep` complet, récursif compris (`TreeWalk`). Review Focus 4 pour `grep -o`.
- [ ] **Step 5:** 20 000 motifs sans différence hors divergences acceptées d'avance ; vérifications ; commits `feat(moteur): expressions régulières` et `feat(moteur): grep`.

### Task 6: Voir les fichiers et leurs droits

**Files:** Create: `commands/{tree,du,df,stat,realpath,basename,dirname,file,chmod,chown,chgrp,groups}/` ou `.rs`, `commands/files/mode.rs`

**Interfaces — Consumes:** Task 4. **Produces:** `pub(crate) fn apply_mode(spec: &str, old: u32, is_directory: bool, umask: u32) -> Option<u32>;` (employé aussi par `mkdir -m`, `umask` et `find -perm` ; une seule version dans le moteur).

- [ ] **Step 1:** Tests portés de `fileinfo.test.ts`, `perm.test.ts` (ces commandes) et `files.review.test.ts` ; scénarios vus en échec.
- [ ] **Step 2:** Implémenter. Review Focus 2 pour `du` et `tree`. `chmod` et `chown` sur les fichiers de comptes : même preuve qu'à la Task 4.
- [ ] **Step 3:** Vérifications ; commit `feat(moteur): informations et droits des fichiers`.

### Task 7: `sed`

**Files:** Create: `commands/sed/{mod,script,parser,runner,substitution}.rs`

**Interfaces — Consumes:** Tasks 2, 4, 5.

- [ ] **Step 1:** Tests portés de `sed.test.ts` et `sed.review.test.ts` ; scénarios vus en échec.
- [ ] **Step 2:** Implémenter : adresses, commandes, étiquettes, espace de réserve, `-n -e -f -E -s -i[SUFFIXE]`, bornes de boucle de la référence. Review Focus 1 (`-i`) et 4 (`s///g`).
- [ ] **Step 3:** Vérifications ; commit `feat(moteur): sed`.

### Task 8: `find` et `xargs`

**Files:** Create: `commands/child.rs`, `commands/find/{mod,parser,expression,actions}.rs`, `commands/xargs/{mod,items}.rs`

**Interfaces — Consumes:** Tasks 4, 6. **Produces:**

```rust
pub(super) enum ChildOutcome { Ran(CommandResult), Missing, WorkExhausted, TooDeep }
impl CommandContext<'_> { pub(super) fn run_child(&mut self, words: &[String]) -> Result<ChildOutcome, Interruption>; }   // programme à part : entrée vide, jamais interactif, 8 niveaux
```

- [ ] **Step 1:** Tests portés de `find.test.ts` et `xargs.test.ts` ; scénarios vus en échec.
- [ ] **Step 2:** Implémenter. `find` évalue pendant le parcours, sans liste préalable ; `-delete`, `-exec … \;`, `-exec … +`. `sudo` emploie `run_child` si ses règles sont les mêmes, sinon le commentaire de `child.rs` dit la différence.
- [ ] **Step 3:** Scénario du suivi : shell tué par `find -exec kill` ou `xargs kill`, aussi pendant une demande de mot de passe. Imbrication de 9 niveaux, en natif et en WebAssembly.
- [ ] **Step 4:** Vérifications ; commit `feat(moteur): find et xargs`.

### Task 9: `awk`

**Files:** Create: `commands/awk/{mod,lexer,parser,ast,interpreter,fields,value,functions,format}.rs` (dossiers au-delà de 400 lignes) ; Modify: `commands/builtins/printf/` (mise en forme des nombres partagée)

**Interfaces — Consumes:** Tasks 2, 5.

- [ ] **Step 1:** Tests portés d'`awk.test.ts` et `awk.review.test.ts` ; scénarios vus en échec. Comparaison de 1 000 000 de nombres écrits par `print`, `%d`, `%e`, `%f` et `%g` avec la référence.
- [ ] **Step 2:** Implémenter avec les limites de la référence : 1 000 000 d'instructions, 1 Mio par chaîne, 100 000 éléments, 65 536 caractères de programme. Ordre de `for (k in t)` : celui d'insertion. Récursion de l'analyse et de l'évaluation bornée par une limite explicite, éprouvée avec la pile du serveur et en WebAssembly.
- [ ] **Step 3:** Review Focus 4 (`gsub`). Vérifications ; commit `feat(moteur): awk`.

### Task 10: Processus et services

**Files:** Create: `commands/{pgrep,systemctl,journalctl,crontab,uname,hostname}/` ou `.rs`, `commands/not_simulated.rs` (`top`, `htop`, `watch`, `whereis`)

**Interfaces — Consumes:** Task 5 (motif de `pgrep`), `ProcessTable` de l'étape 2.

- [ ] **Step 1:** Tests portés de `system.test.ts` pour ces commandes ; scénarios vus en échec.
- [ ] **Step 2:** Implémenter. `pkill` du shell courant suit le chemin de `kill` ; un service arrêté n'écoute plus ; `crontab` écrit le même fichier que la référence et `cron` relance d'après lui. `world/processes/cron.rs` ne recopie plus les chemins de chaque processus en attente.
- [ ] **Step 3:** Vérifications ; commit `feat(moteur): processus et services`.

### Task 11: Dates, connexions et réseau local

**Files:** Create: `commands/{date,uptime,who,w,last,ss,ip,ifconfig,ping}/` ou `.rs`, `backend/crates/engine/src/calendar.rs`

**Interfaces — Produces:** `calendar` : jour, mois, semaine ISO et texte d'une heure du monde (UTC et décalages) ; `ps`, `ls`, `stat` et `nmap` emploient ces mêmes fonctions. `netstat` partage son code avec `ss`.

- [ ] **Step 1:** Tests portés de `system.test.ts`, `date` et `net/ping.test.ts` ; dates de 1970 à 9999, années bissextiles, semaine 53. Scénarios vus en échec.
- [ ] **Step 2:** Implémenter ; supprimer les doublons de calcul de date du moteur.
- [ ] **Step 3:** Vérifications ; commit `feat(moteur): dates, connexions et réseau local`.

### Task 12: Manuel, pagination et complétion

**Files:** Create: `commands/{help,man,pager}.rs`, `commands/families.rs`, `backend/crates/engine/src/shell/completion.rs` ; Modify: `game/run.rs`, `engine-wasm/src/lib.rs`, `frontend/src/{domain,application,infrastructure,presentation}/`, `frontend/e2e/`

**Interfaces — Produces:**

```rust
pub struct Completion { pub replacement: String, pub suggestions: Vec<String> }
impl MissionRun { complete(&self, line: &str) -> Completion; apply_completion(&self, line: &str, candidate: &str) -> String }
```

`GameSession.complete(line)` et `GameSession.applyCompletion(line, candidate)` en TypeScript.

- [ ] **Step 1:** Tests portés de `help.test.ts` et `complete.test.ts`. Un test vérifie que chaque commande est dans une seule famille et que `man` donne, pour les 112 pages, le texte exact de la référence (les six commandes de l'étape 4 comprises : leur page existe avant elles).
- [ ] **Step 2:** Implémenter. Aucune complétion pendant un mot de passe. Compléter ne modifie ni le monde, ni le journal, ni les événements.
- [ ] **Step 3:** Interface : Tab et puces de l'application actuelle (`src/components/terminal/`), mêmes textes et même nombre de puces. e2e sur les trois appareils : Tab unique, Tab avec puces, clic sur une puce. Review Focus 5.
- [ ] **Step 4:** Vérifications, interface comprise ; commit `feat(refonte): manuel et complétion`.

### Task 13: Limites et mesures

**Files:** Modify: `backend/crates/engine-wasm/tests/limits.mjs`, prix des commandes, `backend/corpus/DIVERGENCES.md`, `backend/README.md` ; Create: `docs/superpowers/plans/2026-12-24-plan-12-mesures.md`

- [ ] **Step 1:** Mesure systématique (P11-R18) : temps par unité comptée de chaque commande de l'étape, sur tous les genres de textes et de dossiers permis, en natif et en WebAssembly. Corriger les prix, dans les deux sens.
- [ ] **Step 2:** `limits.mjs` : au moins une ligne abusive par commande ; toutes sous 3 s, mémoire ≤ 64 Mo. Les mêmes parties se rejouent sur le serveur dans son budget.
- [ ] **Step 3:** `corpus:fuzz` : 50 000 parties sans différence, toutes familles, réparties en lots parallèles si la machine le permet.
- [ ] **Step 4:** Mesures avec la méthode de l'étape 2, plus un `grep -r`, un `sort` de 10 000 lignes et un programme `awk` ; poids du module et projection du moteur entier. Conclusion « continuer » ou « revoir » selon les deux points d'arrêt (50 ms de calcul au processeur ralenti 6 fois, 3 Mo compressés).
- [ ] **Step 5:** Toutes les suites, racine comprise ; commit `docs(refonte): mesures de l'étape 3`.

## Ordre et parallélisme

1, puis 2, seules. Ensuite, deux tâches au plus à la fois, chacune dans sa copie du dépôt, sur le disque E : 3 et 4 ; 5 et 6 ; 7 et 8 ; 9 et 10 ; 11 ; 12 ; 13. Les compilations et suites lourdes passent l'une après l'autre (verrou commun).

## Vérifications

À la fin de chaque tâche : `cargo test --workspace`, `cargo clippy --workspace --all-targets --all-features -- -D warnings`, `cargo fmt --check`, `cargo check` wasm32 sur `engine`, `missions` et `engine-wasm`, `generate-types.sh --check`, `npm run corpus:check`, et `corpus:fuzz` (5 000 parties au moins, dont 2 000 sur la famille de la tâche). Les suites de l'interface et de la racine quand elles sont touchées.
