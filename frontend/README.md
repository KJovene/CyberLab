# Interface de CyberLab

Interface React et TypeScript. Le jeu lui-même est écrit en Rust : compilé en WebAssembly, il tourne dans le
navigateur ; le serveur rejoue chaque partie enregistrée pour la vérifier.

Refonte en cours : tant qu'elle n'est pas finie, l'application en service est celle de `../src`. Pour l'instant :
connexion et mission « Premier contact ». Conception :
[`docs/superpowers/specs/2026-12-21-refonte-rust-design.md`](../docs/superpowers/specs/2026-12-21-refonte-rust-design.md).

## Lancer

Il faut Node 22.12 ou plus, et Rust.

```bash
npm install
../backend/scripts/build-wasm.sh             # moteur de jeu, à refaire quand il change
../backend/scripts/build-wasm.sh --testing   # le même, avec de quoi l'arrêter : pour les tests
```

Puis, dans deux terminaux :

```bash
cd ../backend && CYBERLAB_MODE=developpement cargo run -p cyberlab-api   # http://127.0.0.1:4000
npm run dev                                                              # http://localhost:5180
```

L'inscription n'existe pas encore ici : il faut une base qui contient déjà un compte, copiée avant le lancement
(`DATABASE_URL`, voir [`../backend/README.md`](../backend/README.md)). `../backend/fixtures/legacy.db` convient ; ses
comptes fictifs sont dans `../tools/corpus/fixtureDb.ts`.

Le port ne change jamais tout seul : l'API refuse les requêtes d'une autre adresse que `PUBLIC_URL`. Si 5180 est pris,
lance l'API avec `PUBLIC_URL=http://localhost:5280` et l'interface avec `npm run dev -- --port 5280`.

| Commande | Rôle |
|---|---|
| `npm test` | tests, une fois (`npm run test:watch` : en continu) |
| `npm run typecheck`, `npm run lint` | types ; règles de code et de couches |
| `npm run build`, puis `npm run preview` | version de production dans `dist/`, servie sur le même port |
| `npm run e2e` | tests de bout en bout (ordinateur, iPhone, iPad) ; Node 24, et `npx playwright install` une fois |
| `npm run mesures` | durées et poids, comparés à l'application actuelle : résultats de l'[étape 1](../docs/superpowers/plans/2026-12-21-plan-10-mesures.md) et de l'[étape 2](../docs/superpowers/plans/2026-12-21-plan-11-mesures.md) |

`e2e` et `mesures` compilent et lancent eux-mêmes leurs serveurs, sur d'autres ports et avec leur propre copie de la base
d'essai. `mesures` demande aussi `npm install` à la racine ; l'application actuelle y est construite dans une copie temporaire
de la dernière version commitée, supprimée à la fin : un serveur lancé depuis ce dossier n'est pas touché.
`MODULE_ETAPE_1=dossier` mesure aussi le module de l'étape 1, construit à part. Si `mesures` est tué de force, cette copie reste : supprime le dossier `cyberlab-actuelle-*` du dossier temporaire du système, puis lance
`git worktree prune`.

## Couches

Une couche par dossier de `src/`. La règle ESLint `cyberlab/layers` (`eslint/layers.js`) refuse tout autre import.

| Dossier | Contenu | Peut importer |
|---|---|---|
| `domain/` | types et règles pures ; `generated/` vient de Rust, ne pas le modifier | rien |
| `application/` | classes de l'application, et leurs ports dans `ports/` | `domain` |
| `infrastructure/` | implémentation des ports : HTTP, moteur WebAssembly, navigateur | `application`, `domain` |
| `presentation/` | composants React, pages, thèmes | `application`, `domain` |
| `main.tsx` | assemblage : choisit l'implémentation de chaque port | tout |

`domain` et `application` n'importent aucune bibliothèque et ne touchent pas au navigateur. `presentation` ne fait ni
requête, ni accès au moteur ou au stockage : elle reçoit ses services par `useServices()`.

## Où trouver quoi

| Fichier | Rôle |
|---|---|
| `application/MissionPlayer.ts` | déroulé d'une mission : ouvrir, jouer, recommencer, repartir après un arrêt du moteur |
| `application/Game.ts` | partie ouverte dans le moteur : journal et affichage, sans aucun mot de passe tapé |
| `application/RunSynchronizer.ts` | sauvegarde automatique d'une mission : une requête à la fois, nouveaux essais, refus du serveur |
| `application/TrackedRun.ts` | la partie suivie : ce que le joueur a, ce que le serveur a |
| `application/RunSynchronizers.ts` | un synchroniseur par joueur et par mission ; il continue quand on quitte la mission |
| `application/LoadMission.ts`, `SignIn.ts` | ouverture d'une mission, connexion |
| `infrastructure/engine/WasmGameEngine.ts` | chargement et redémarrage du module Rust |
| `presentation/terminal/useCommandLine.ts` | ligne en cours de saisie et historique ; un mot de passe ne quitte pas le champ |
| `presentation/App.tsx` | adresses des pages |
| `presentation/theme/` | couleurs des 13 thèmes ; `public/theme-init.js` pose le thème avant le premier affichage |

Les tests sont à côté du code, sauf ceux de bout en bout, dans `e2e/`. `application/testing/` et `presentation/testing.tsx` contiennent les ports simulés.
