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
  [README](corpus/README.md)) ; `crates/missions/tests/corpus.rs` les rejoue.

## Où trouver quoi dans `engine`

| Module | Rôle |
|---|---|
| `game` | la partie (`MissionRun`), son journal, son score, son rejeu |
| `mission` | ce qu'est une mission (`Mission`) et ses règles : objectifs, flag, indices |
| `shell` | lecture d'une ligne et mise en forme de sa sortie |
| `commands` | une commande par type : un module et une ligne dans `CommandRegistry` |
| `services` | services simulés (`HttpService`…) et connexions vers eux |
| `world`, `vfs` | machines, comptes et fichiers |
| `events` | ce qui s'est passé : seule source des objectifs |

Une mission est un module de `missions` et une entrée dans `registry.rs`. Ce que le moteur ne sait pas encore faire
répond « (CyberLab) pas encore porté : … ».

## Vérifier

Depuis ce dossier ; `rust-toolchain.toml` choisit la version de Rust.

```bash
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo fmt --check
cargo check -p cyberlab-engine -p cyberlab-missions --target wasm32-unknown-unknown
```
