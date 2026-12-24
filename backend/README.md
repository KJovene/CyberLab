# Backend de CyberLab

Moteur de jeu et serveur, en Rust. Le moteur est compilé deux fois : en natif, pour vérifier les parties sur le
serveur, et en WebAssembly, pour jouer dans le navigateur. Les deux doivent donner exactement les mêmes résultats.

Refonte en cours : tant qu'elle n'est pas finie, l'application en service est celle de `../src`. Conception :
[`docs/superpowers/specs/2026-12-21-refonte-rust-design.md`](../docs/superpowers/specs/2026-12-21-refonte-rust-design.md).

## Couches

Un crate par couche, dans `crates/`. Il ne peut dépendre, dans le projet, que des crates de la dernière colonne ;
`crates/engine/tests/architecture.rs` le vérifie.

| Crate | Rôle | Dépend de |
|---|---|---|
| `engine` | règles du jeu : monde simulé, événements, commandes, partie | rien |
| `missions` | contenu des missions et catalogue | `engine` |
| `engine-wasm` | façade du moteur pour le navigateur | `engine`, `missions` |
| `application` | comptes, parties, progression : cas d'usage et ports | `engine`, `missions` |
| `infrastructure` | implémentation des ports : SQLite, mots de passe, rejeu | `application`, `engine`, `missions` |
| `api` | routes HTTP et assemblage | toutes, sauf `engine-wasm` |

## Règles

- `engine` et `missions` donnent toujours le même résultat : ni heure réelle, ni disque, ni réseau, ni hasard, ni fil
  d'exécution. L'heure vient de `SimClock`. Les nombres simulés ont une taille fixe (`i64`, `u32`…), jamais `usize`.
  Clippy refuse ces accès (`crates/engine/clippy.toml`), et toute bibliothèque extérieure doit être inscrite dans
  `crates/engine/tests/architecture.rs`.
- `HashMap` et `HashSet` sont refusés par clippy : leur ordre de parcours change. Utiliser `BTreeMap` et `BTreeSet`.
- Ni `unwrap`, ni `expect`, ni `panic!` hors des tests, ni `todo!`, `unimplemented!` ou `unreachable!` ; pas de code `unsafe`.
- `corpus/` contient les parties de référence que le moteur doit reproduire (voir son
  [README](corpus/README.md)) ; `crates/missions/tests/corpus.rs` les rejoue, et `crates/engine-wasm/tests/parity.mjs`
  dans le module du navigateur.

## Où trouver quoi dans `engine`

| Module | Rôle |
|---|---|
| `game` | la partie (`MissionRun`), son journal et les limites de ses actions, son score, son rejeu |
| `mission` | ce qu'est une mission (`Mission`) et ses règles : objectifs, flag, indices |
| `shell` | lecture d'une ligne et mise en forme de sa sortie ; `session` : shells ouverts l'un dans l'autre et programmes qui lisent les lignes (`Mode`) |
| `commands` | une commande par type : un module et une ligne dans `CommandRegistry` ; `CommandContext` est tout ce qu'elle peut lire et changer |
| `limits` | temps d'une ligne ou d'un rejeu (`Budget`) et travail d'une ligne ; `Interruption` abandonne la ligne |
| `services` | services simulés (`HttpService`…) et connexions vers eux |
| `world`, `vfs` | machines, comptes et fichiers |
| `events` | ce qui s'est passé : seule source des objectifs |

Une commande vérifie le budget (`context.check_budget()?`) dans toute boucle dont le joueur choisit la longueur :
une ligne tapée au navigateur et un rejeu sur le serveur n'ont que 3 secondes. Ce que le joueur fait lire ou recopier est
aussi compté (`charge_uncounted`) par le code qui le fait : une ligne trop lourde s'arrête ainsi au même point partout,
presque toujours avant ces 3 secondes.

Une mission est un module de `missions` et une entrée dans `registry.rs`. Ce que le moteur ne sait pas encore faire
répond « (CyberLab) pas encore porté : … ».

## Le moteur dans le navigateur

`crates/engine-wasm` ne fait que convertir des données, mesurer la durée des lignes et appeler `MissionRun`. L'interface
y accède par la classe `GameSession` (`create`, `restore`, `execute`, `interrupt`, `requestHint`, `writeFile`,
`scriptFile`, `prompt`, `isInputMasked`, `history`, `state`, `actions`, `transcript`, `free`), dont chaque appel est
synchrone.

| Script | Écrit | Dans git |
|---|---|---|
| `scripts/build-wasm.sh` | le module livré, dans `../frontend/src/infrastructure/wasm/` | non |
| `scripts/build-wasm.sh --testing` | le même, plus `events()`, `disks()`, `crash()` et la mission « essai » du corpus, dans `../frontend/src/infrastructure/wasm-testing/` | non |
| `scripts/generate-types.sh` | les types TypeScript et les constantes partagées, tirés du code Rust, dans `../frontend/src/domain/generated/` | oui |

- **Charger** : `import init, { GameSession } from ".../wasm/engine"`, puis `await init()` une fois.
- **Données** : elles passent par du texte JSON, le format des sauvegardes. Une action inconnue revient donc identique.
- **Dates** : `startedAt` a la forme qu'écrit `Date.toISOString()` (`2026-12-08T13:32:00.000Z`), celle que le serveur
  renvoie. Toute autre est refusée.
- **Terminal** : `transcript()` renvoie toutes les lignes de la partie. Appelle-la une fois, à l'ouverture ou à la
  reprise ; ensuite, `execute` donne la sortie de chaque ligne.
- **Mot de passe** : lis `isInputMasked()` après chaque action et après une reprise. S'il est vrai, la ligne suivante est
  un mot de passe : ne l'affiche pas, et envoie-la même vide. `history()` et `transcript()` ne la contiennent jamais ;
  le journal, si.
- **Ctrl+C** : `interrupt()` renvoie le code 130 s'il a arrêté un programme. Sinon, le code est 0 et rien n'est noté.
- **Ligne trop longue** : au bout de 3 secondes, `execute` l'annule et la partie est celle d'avant. Il n'y a rien à
  sauvegarder.
- **Scripts** : `writeFile` et `scriptFile` visent `~/scripts` du joueur, même depuis un shell root.
- **Mémoire** : une partie reste dans la mémoire du module jusqu'à `free()`. Appelle-la quand la mission se ferme.
- **Erreurs** : `create` et `restore` lèvent une `Error` avec un message en français (mission inconnue, date ou journal
  illisible).
- **Ligne trop longue** : `execute` l'annule au bout de 3 secondes. Sa sortie n'est qu'un message d'erreur, et la partie
  (`actions()`, `transcript()`, `state()`, `prompt()`) est celle d'avant. `restore` n'a pas cette limite.
- **Arrêt du moteur** : toute exception d'une autre méthode. Plus aucune partie ne répond : appelle
  `__wbg_reset_state()`, qui repart d'une instance neuve sans rien télécharger, puis `GameSession.restore` avec le
  dernier journal connu. Oublie simplement l'ancienne partie : toutes ses méthodes lèvent une exception, `free()`
  comprise. `crash()`, dans le module de test, provoque cet arrêt.
- **Outils** : les scripts demandent Rust et Node, et installent le reste dans `.tools/`. La version de `wasm-bindgen`
  est fixée dans `crates/engine-wasm/Cargo.toml`, celle de `wasm-opt` dans `build-wasm.sh`.

### Types partagés

Tout ce que l'interface échange avec le serveur ou avec le module est typé dans `../frontend/src/domain/generated/`. Un
type Rust concerné porte `derive(ts_rs::TS)`, derrière la fonctionnalité `typescript`, absente des vraies compilations.
Un nouveau type qu'aucun autre ne cite s'ajoute dans `crates/api/src/typescript.rs`, qui écrit aussi `constants.ts` :
les valeurs que l'interface partage avec Rust (longueur d'une ligne, en-tête du joueur).

## Où trouver quoi dans le serveur

Une requête traverse les couches dans cet ordre : route (`api`), cas d'usage (`application`), port (trait de
`application`), implémentation (`infrastructure`).

| Module | Rôle |
|---|---|
| `application/domain` | entités et règles : session, partie, rang, validation d'un journal reçu (`journal`) |
| `application/ports` | ce dont les cas d'usage ont besoin : dépôts, mots de passe, horloge, rejeu |
| `application/use_cases` | une structure par action du joueur, avec une méthode `execute` |
| `application/testing` | ports en mémoire et tests de contrat, compilés pour les tests seulement |
| `infrastructure/sqlite`, `migrations` | dépôts SQLite et schéma |
| `infrastructure/blocking.rs` | longs calculs à l'écart des requêtes : peu à la fois, attente limitée, puis 503 |
| `infrastructure/replay.rs` | rejeu d'une partie, 3 secondes au plus |
| `api/body.rs`, `received_run.rs` | réception d'un corps : taille, durée et mémoire limitées |
| `api/dto.rs` | formes JSON des requêtes et des réponses |
| `api/typescript.rs` | types TypeScript de l'interface (`scripts/generate-types.sh`) |
| `api/errors.rs` | statut et message de chaque refus |
| `api/allocator.rs` | allocateur de mémoire du programme (mimalloc) : sans lui, certaines lignes lourdes dépassent le temps d'un rejeu |
| `api/composition.rs` | choix de l'implémentation de chaque port |

Une sauvegarde ou un effacement peut porter l'en-tête `X-CyberLab-Player: <identifiant du joueur>`. S'il ne désigne pas
le joueur de la session, la réponse est 409 `other-player` et rien n'est modifié : un onglet resté ouvert ne touche pas à
la partie du joueur connecté après lui.

Un dépôt a deux versions, SQLite et mémoire, qui passent les mêmes tests (`application/testing/contracts.rs`).

## Lancer le serveur

| Variable | Rôle | Production | Développement |
|---|---|---|---|
| `CYBERLAB_MODE` | `production` ou `developpement` | valeur par défaut | à demander |
| `PUBLIC_URL` | origine du site, en `https://` (ou `http://localhost`) | obligatoire | `http://localhost:5180` (Vite) |
| `DATABASE_URL` | fichier SQLite, avec ou sans `file:` | obligatoire | `file:./data/refonte.db` |
| `PORT` | port d'écoute | obligatoire | `4000`, joignable de cette machine seulement |

```bash
CYBERLAB_MODE=developpement cargo run -p cyberlab-api
```

Au démarrage, la base est créée ou mise à jour. Une base de l'application actuelle garde tout, sauf les sessions :
chacun se reconnecte une fois. Si elle est trop ancienne (colonnes absentes), le serveur refuse de démarrer sans la
modifier. N'utilise donc qu'une copie de la base tant que l'ancienne application tourne.

À l'arrêt (SIGTERM ou Ctrl+C), le serveur termine les requêtes et les sauvegardes en cours, en 8 secondes au plus.

## Vérifier

Depuis ce dossier ; `rust-toolchain.toml` choisit la version de Rust.

```bash
cargo test --workspace
cargo clippy --workspace --all-targets --all-features -- -D warnings
cargo fmt --check
scripts/generate-types.sh --check
scripts/build-wasm.sh && scripts/build-wasm.sh --testing
node --test crates/engine-wasm/tests/*.mjs   # corpus rejoué par le module, erreurs, limites, ligne annulée
```
