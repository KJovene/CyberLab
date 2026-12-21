# CyberLab

Un laboratoire d'entraînement à la cybersécurité, en français, pensé pour les débutants qui n'ont jamais
fait de CTF. Tout se passe dans le navigateur : pas de machine virtuelle, rien à installer, aucune vraie
cible. On attaque un système simulé, on capture le flag, puis on **corrige la faille** et l'application
rejoue les attaques pour vérifier que la correction tient.

Fonctionne sur ordinateur, tablette et téléphone.

## Ce qu'on y fait

- **Des missions réalistes.** Chaque mission raconte une situation (un petit site, un serveur oublié…),
  fixe un périmètre autorisé et propose plusieurs chemins vers le flag. Trois indices progressifs par
  objectif, le dernier donnant la commande exacte.
- **Un terminal simulé** avec des outils au comportement fidèle : `nmap`, `curl`, `ping`, `ssh`, `nc`,
  `ftp`, les commandes de fichiers et de texte habituelles (`ls`, `cat`, `grep`, `head`, `base64`…), l'historique,
  la complétion avec Tab et des sessions interactives sur les machines distantes.
- **Attaquer, puis défendre.** Une fois le flag capturé, l'onglet Correction ouvre les fichiers de la
  cible. On les modifie, CyberLab rejoue toutes les attaques connues, vérifie que le service fonctionne
  toujours pour ses utilisateurs légitimes et contrôle des renforcements facultatifs.
- **Un débrief** pour chaque mission : la faille, son impact réel, les bonnes pratiques, les chemins
  trouvés et ceux qui restent.
- **Du vrai code.** Python (Pyodide) et JavaScript s'exécutent dans le navigateur, dans l'Atelier pour
  écrire librement ses algorithmes, ou dans l'onglet Code d'une mission pour automatiser une attaque.
  Les scripts sont enregistrés dans une bibliothèque personnelle, réutilisable d'une mission à l'autre.
- **Une progression sauvegardée.** Compte personnel, XP, rangs (Recrue, Apprenti, Analyste, Pentesteur,
  Expert), missions à mettre en pause, reprendre, recommencer ou rejouer.

Missions disponibles : une initiation guidée, puis deux missions (web et réseau). Pour garder la surprise,
évite d'ouvrir `src/missions/`.

## Démarrer en local

Prérequis : Node.js 24 et npm.

```bash
npm install
npm run dev
```

Puis ouvre http://localhost:3000 et crée un compte. En développement, aucune variable d'environnement
n'est nécessaire : la base SQLite est créée dans `data/` et un secret de développement est utilisé
(avec un avertissement).

| Commande | Rôle |
| --- | --- |
| `npm run dev` | serveur de développement |
| `npm test` | tests unitaires et de composants (Vitest) |
| `npm run e2e` | tests de bout en bout (Playwright : ordinateur, iPhone, iPad) |
| `npm run typecheck` | vérification des types |
| `npm run lint` | ESLint |
| `npm run build` puis `npm start` | build de production et lancement local |
| `npm run db:generate` | nouvelle migration après une modification de `src/server/db/schema.ts` |

Avant le premier `npm run e2e`, installe les navigateurs : `npx playwright install`.

Les variables d'environnement sont décrites dans [.env.example](.env.example).

## Comment c'est construit

- **Next.js 16** (App Router), **TypeScript** strict, **Tailwind CSS 4**.
- **Moteur de simulation** (`src/engine/`) en TypeScript pur et déterministe : système de fichiers
  virtuel, interpréteur de shell, commandes, services réseau simulés (HTTP, SSH, FTP), journal
  d'événements. La progression se déduit des événements, jamais du texte des commandes.
- **Le serveur fait autorité** : il rejoue le journal d'actions du joueur pour calculer la progression,
  la correction et l'XP. Le code du joueur, lui, n'est jamais exécuté sur le serveur.
- **Exécution du code** (`src/runtime/`) dans des Web Workers isolés (COOP/COEP, politique de sécurité
  dédiée) : le code ne peut joindre que les machines simulées.
- **Comptes** avec Better Auth, base **SQLite** via Drizzle (migrations dans `drizzle/`, appliquées au
  démarrage du serveur).

```
src/
  app/          pages et routes d'API
  components/   interface (terminal, mission, atelier, accueil, comptes)
  engine/       moteur de simulation et règles de jeu
  missions/     contenu des missions (spoilers !)
  runtime/      exécution Python / JavaScript dans le navigateur
  server/       authentification, progression, fichiers, base de données
e2e/            tests Playwright
docs/           conception, plans et guide de déploiement
```

## Créer une mission

Une mission est un dossier dans `src/missions/` qui exporte une `MissionDefinition`
(`src/engine/game/missionTypes.ts`), enregistrée dans `src/missions/index.ts` :

- `createWorld` construit les machines, leurs fichiers et leurs services ;
- `objectives` et `paths` (chemins vers le flag) ne lisent que les événements du moteur ;
- `correction` décrit les fichiers modifiables, une attaque par chemin, les tests de bon fonctionnement,
  les renforcements et le correctif de référence ; elle est obligatoire, sauf pour le domaine `linux`
  (missions d'apprentissage du terminal, sans faille à corriger) ;
- aucune mission n'en exige une autre : toutes sont ouvertes dès l'inscription ;
- les textes (briefing, indices, débrief) sont en français, au tutoiement.

Les règles communes de vérification des corrections (comptes, mots de passe, fuites dans les pages) sont
dans `src/missions/shared/fixKit.ts`, et `src/missions/missions.test.ts` vérifie automatiquement chaque
mission : le correctif de référence passe tous les tests, les fichiers d'origine échouent à toutes les
attaques.

## Mise en ligne

Image Docker (`Dockerfile`) et guide pas à pas pour Coolify, avec la liste des vérifications après
déploiement : [docs/DEPLOIEMENT.md](docs/DEPLOIEMENT.md).

```bash
docker build -t cyberlab .
# Essai local (Chrome ou Firefox : Safari refuse les cookies Secure en http) :
docker run -p 3000:3000 -v cyberlab-data:/app/data \
  -e BETTER_AUTH_SECRET="$(openssl rand -base64 32)" \
  -e BETTER_AUTH_URL=http://localhost:3000 \
  cyberlab
```

En production, `BETTER_AUTH_URL` est l'adresse publique du site, en `https://`, et le site doit être
ouvert à cette adresse exacte.

## Refonte en cours

Sur la branche `refonte/rust`, CyberLab est réécrit en deux projets : un serveur et un moteur de jeu en Rust ([backend/](backend/README.md)), une
interface React ([frontend/](frontend/README.md)). Tant qu'elle n'est pas finie, l'application en service est celle décrite plus haut.
L'étape 1 permet de se connecter et de jouer « Premier contact ».

Il faut Node.js 24 et [Rust](https://rustup.rs). Depuis la racine, dans un premier terminal, le serveur, sur une copie de la base d'essai :

```bash
cd backend
mkdir -p data && rm -f data/refonte.db data/refonte.db-wal data/refonte.db-shm && cp fixtures/legacy.db data/refonte.db
CYBERLAB_MODE=developpement cargo run -p cyberlab-api
```

Dans un second terminal, le moteur du navigateur et l'interface :

```bash
cd frontend
npm install
../backend/scripts/build-wasm.sh
npm run dev
```

Ouvre http://localhost:5180 et connecte-toi avec le compte fictif `alice@example.test`, mot de passe `Corpus-Etape1!` : sa mission est à moitié faite.

| Tests | Commande |
| --- | --- |
| moteur et serveur | `cargo test --workspace` dans `backend/` |
| interface | `../backend/scripts/build-wasm.sh --testing` une fois, puis `npm test` dans `frontend/` |
| de bout en bout (ordinateur, iPhone, iPad) | `npx playwright install` une fois, puis `npm run e2e` dans `frontend/` |

[Conception](docs/superpowers/specs/2026-12-21-refonte-rust-design.md) ·
[plan de l'étape 1](docs/superpowers/plans/2026-12-21-plan-10-refonte-etape-1.md) ·
[mesures](docs/superpowers/plans/2026-12-21-plan-10-mesures.md)

## Documentation

- [Conception générale](docs/superpowers/specs/2026-12-08-cyberlab-design.md)
- [Identité visuelle](docs/superpowers/specs/2026-12-08-identite-visuelle-design.md)
- [Comptes et progression](docs/superpowers/specs/2026-12-08-comptes-progression-design.md)
- Plans de réalisation et décisions prises : [docs/superpowers/plans/](docs/superpowers/plans/)

## Éthique

CyberLab n'attaque que des machines simulées, dans le périmètre affiché par chaque mission. Les
techniques apprises ici ne s'utilisent dans la vraie vie que sur des systèmes que tu possèdes ou pour
lesquels tu as une autorisation écrite.

## Licence

[MIT](LICENSE)
