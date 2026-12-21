# Refonte : backend Rust et frontend React séparés — conception

Demande de l'utilisateur (21 déc.) : il n'aime pas la structure actuelle, où Next.js mélange écrans et
serveur. Il veut un frontend React + TypeScript et un backend Rust séparés, en programmation orientée objet,
selon la clean architecture et les principes SOLID, KISS et DRY. Il a choisi l'approche B : « Moteur Rust
partagé ». Les points marqués *(choix)* sont des propositions de l'assistant.

## Intention

Obtenir un projet lisible, dont chaque partie a un rôle et une place évidents, sans rien perdre de ce qui
marche. Pour le joueur, la refonte est invisible.

## Objectifs

1. Deux projets indépendants, `backend/` (Rust) et `frontend/` (React + TypeScript), qui ne communiquent que
   par une API HTTP et par le module WebAssembly du moteur.
2. Un seul moteur de jeu, en Rust : compilé en natif pour vérifier les parties sur le serveur, en WebAssembly
   pour jouer dans le navigateur. Le terminal répond sans attendre le réseau.
3. Mêmes fonctions, écrans, textes et adresses de pages qu'aujourd'hui. Les 9 missions gardent leurs
   objectifs, chemins, indices et XP.
4. Comptes, mots de passe, progression, parties en cours, fichiers et thèmes conservés.
5. La règle de dépendance est vérifiée par le compilateur ou l'analyse statique, pas seulement par convention.

## Non-objectifs

- Aucune nouvelle fonction, mission ou retouche visuelle pendant la refonte (le projet 3 vient après).
- Pas de microservices ni de changement de base : SQLite reste.
- Pas de traduction ligne à ligne : le comportement est repris, la structure est repensée.

## Approches étudiées

| | Principe | Pour | Contre |
|---|---|---|---|
| A | Serveur Rust, moteur gardé en TypeScript | le moins de travail | le serveur doit lancer du JavaScript, le cœur n'est pas en Rust |
| **B (choisie)** | Moteur Rust partagé, natif et WebAssembly | une seule source de règles, terminal instantané | ~33 000 lignes à porter |
| C | Moteur Rust sur le serveur seulement | solutions absentes du navigateur | chaque commande attend le réseau |

Conséquence de B, identique à aujourd'hui : le contenu des missions, flags compris, est présent dans le
navigateur. Le serveur ne fait pas confiance au résultat annoncé : il rejoue la partie.

## Architecture

```
backend/crates/
  engine/          règles du jeu : shell, monde simulé, commandes, services, partie, score
  missions/        contenu des missions et catalogue
  application/     comptes, parties, progression, fichiers, paramètres : entités, cas d'usage, ports
  infrastructure/  SQLite, mots de passe, horloge, processus de rejeu
  api/             routes HTTP, en-têtes, fichiers du frontend, assemblage (main)
  engine-wasm/     façade du moteur pour le navigateur
frontend/src/
  domain/          types et règles d'affichage pures (recherche du catalogue, filtres)
  application/     cas d'usage et ports (synchroniser une partie, éditer un fichier…)
  infrastructure/  client HTTP, moteur WebAssembly, workers Python/JS, stockage local
  presentation/    composants, hooks, pages, thèmes
```

Dépendances autorisées, et aucune autre :

- `missions` → `engine` ; `engine-wasm` → `engine`, `missions` ;
- `application` → `engine`, `missions` ; `infrastructure` → `application`, `engine`, `missions` ; `api` → toutes
  sauf `engine-wasm` ;
- `engine` ne dépend d'aucun crate du projet, ne lit ni l'heure réelle, ni le disque, ni le réseau ;
- côté frontend : `presentation` et `infrastructure` → `application` → `domain`. L'assemblage se fait dans un seul
  fichier d'entrée. Une règle ESLint refuse les autres imports.

### Traduction concrète des principes

- **Objets.** Rust n'a pas d'héritage de classes. Un objet est une structure à champs privés avec ses méthodes ;
  le polymorphisme passe par les traits. En TypeScript, classes pour les cas d'usage, dépôts et services, avec
  dépendances reçues par le constructeur. Les composants React restent des fonctions.
- **Responsabilité unique.** `MissionRun` (environ 800 lignes) est séparée : journal, objectifs, scripts, correction.
- **Ouvert / fermé.** Chaque commande du terminal est un type qui implémente `Command`, chaque service simulé
  `Service`, chaque mission `Mission`. En ajouter une, c'est ajouter un type et une ligne au registre.
- **Substitution, interfaces fines, inversion.** Les cas d'usage reçoivent des ports étroits (`UserRepository`,
  `RunRepository`, `ReplayRunner`, `PasswordHasher`, `Clock`…). L'infrastructure les implémente, les tests ont des
  versions en mémoire qui passent les mêmes tests de contrat.
- **KISS.** Un trait n'existe que s'il marque une frontière de couche ou a au moins deux implémentations. Pas de
  bibliothèque d'injection de dépendances : l'assemblage est écrit à la main.
- **DRY.** Les types échangés sont écrits en Rust et le TypeScript est généré. Un test échoue si les fichiers générés
  ne sont pas à jour. Catalogue, score et limites n'existent qu'en Rust.

## Choix techniques *(choix)*

- Serveur `axum` + `tokio` ; SQLite par `sqlx` avec migrations embarquées ; types TypeScript générés par `ts-rs` ;
  façade navigateur par `wasm-bindgen`.
- Frontend Vite, React 19, React Router, Tailwind v4 ; CodeMirror, Pyodide et `react-resizable-panels` conservés.
  Polices servies par le site, sans appel à Google.
- **Une seule image Docker** : le serveur Rust sert aussi les fichiers construits du frontend. Une seule origine, donc
  cookies et isolation du navigateur simples, et déploiement Coolify inchangé. Les deux projets se construisent et
  se testent séparément.
- Node ne sert plus qu'à construire le frontend ; il disparaît de l'image de production.

## Moteur partagé

### Frontière avec le navigateur

`engine-wasm` expose un objet `GameSession` : créer ou restaurer une partie, exécuter une ligne, interrompre,
compléter, écrire un script, commencer / appeler / terminer un script, modifier et vérifier la correction, lire l'état.
Chaque appel est synchrone et renvoie des données simples. Le module est chargé à l'ouverture d'une mission seulement.
Si le moteur s'arrête sur une erreur interne, l'interface recrée la session depuis le journal et affiche un message.

### Mêmes résultats partout

- Pas d'heure réelle, de hasard ni d'ordre d'itération non défini. Les collections à ordre aléatoire sont interdites
  par l'analyse statique dans `engine` et `missions`.
- Les calculs simulés utilisent des entiers de taille fixe : `usize` fait 32 bits en WebAssembly et 64 sur le serveur.
- Les limites actuelles sont reprises (imbrication, travail par ligne, événements, tailles, nœuds).
- `unsafe` interdit dans tous les crates écrits à la main.

### Fidélité au moteur actuel

Le moteur TypeScript sert de référence jusqu'à la bascule. Un outil enregistre un **corpus** : pour chaque scénario,
les actions, puis pour chacune la sortie exacte, le code de retour, l'invite et les événements, et enfin l'état.
Sources : indices et solutions des 9 missions, tests existants, parties des tests navigateur, lignes générées.
Le moteur Rust, en natif et en WebAssembly, doit reproduire le corpus à l'identique.

Pièges connus, à couvrir par le corpus : longueurs de texte (JavaScript compte en UTF-16), écriture des nombres
(`awk`, `printf`), expressions régulières (classes Unicode, retours arrière), tris, fins de ligne.
Une différence n'est acceptée que si elle est notée avec sa raison dans un fichier de divergences. Deux sont acceptées
d'avance : le compte des emojis (un caractère au lieu de deux) et le moment exact où une ligne abusive atteint la
limite de travail.

## Serveur

- **Routes.** Mêmes chemins, statuts, codes d'erreur et messages pour `/api/missions/:id/run`, `/api/files`,
  `/api/settings` et `/api/health`. Nouvelles routes de lecture, qui remplacent le rendu serveur de Next :
  `GET /api/missions` (catalogue et progression) et `GET /api/session`. L'authentification devient
  `POST /api/auth/inscription`, `/connexion`, `/deconnexion`.
- **Vérification des parties.** Elle garde son isolement dans un processus séparé : le même programme lancé en mode
  rejeu, avec mémoire bornée, budget de 3 s, arrêt forcé à 5 s, 2 processus et file de 16. Une partie hostile ne doit
  jamais arrêter le serveur.
- **Authentification**, qui remplace Better Auth : mêmes règles de pseudo et de mot de passe, empreintes scrypt
  existantes vérifiées et même format pour les nouvelles. Session par jeton aléatoire en cookie `HttpOnly`, `Secure`,
  `SameSite=Lax`, dont seule l'empreinte est en base ; durée de 7 jours prolongée à l'usage. Contrôle de l'origine sur
  toute requête qui modifie. Réponse et durée identiques pour un compte inconnu et un mauvais mot de passe.
  Limites : 3 essais par 10 s et par adresse à la connexion et à l'inscription, 100 requêtes par minute sur les
  routes d'authentification.
- **En-têtes** actuels repris, dont l'isolation d'origine et la politique stricte des workers.
- **Configuration** refusée au démarrage si elle est incomplète. `PUBLIC_URL` remplace `BETTER_AUTH_URL` ;
  `BETTER_AUTH_SECRET` disparaît (jetons non signés, vérifiés en base) ; `AUTH_IP_HEADERS` reste.

## Données existantes

La base actuelle est reprise sur place. La première migration Rust reconnaît le schéma existant et crée les tables
seulement si elles manquent. Avant la bascule, elle est essayée sur une copie de la base de production, avec l'accord
de l'utilisateur, et chaque partie enregistrée est rejouée par les deux moteurs.

Seule perte *(choix)* : les sessions ouvertes. Chacun se reconnecte une fois, avec le même mot de passe.

## Frontend

- Les composants actuels sont repris ; seuls changent leur place, la navigation et la source des données.
- Pages : `/`, `/connexion`, `/inscription`, `/missions`, `/missions/:id`, `/atelier`, `/parametres`, page introuvable.
  Sans session, renvoi vers `/connexion?retour=…`, limité aux chemins du site.
- La synchronisation des parties (file, reprises, conflit entre onglets, date de début) devient une classe testable
  sans React.
- Le thème s'applique avant le premier affichage, comme aujourd'hui.
- Après une mise en ligne, un fichier devenu introuvable provoque un seul rechargement de la page.

## Étapes

Chaque étape a son plan, ses relectures, et se termine avec des tests verts. Le travail se fait sur la branche
`refonte/rust` ; le code actuel y reste à côté jusqu'à la bascule. `main` garde la version Next.js, qui ne reçoit
que des corrections.

1. **Tranche complète.** Les deux projets, l'outil de corpus, et la mission « Premier contact » jouable de bout en
   bout : moteur Rust en WebAssembly, sauvegarde vérifiée par le serveur, connexion avec un compte existant.
   Mesures : poids du module, temps de chargement et d'exécution sur mobile.
2. **Moteur : monde et shell.** Fichiers, droits, comptes, processus, langage du shell, scripts bash.
3. **Moteur : commandes**, par familles.
4. **Moteur : services réseau, correction et les 9 missions.**
5. **Serveur complet.**
6. **Frontend complet.**
7. **Bascule.** Image Docker, essai sur la copie des données, guides, suppression de l'ancien code, puis mise en ligne
   avec l'accord de l'utilisateur. Retour possible : l'ancienne image et la sauvegarde de la base prise juste avant.

**Point d'arrêt après l'étape 1.** Si le module compressé dépasse 3 Mo, projection faite pour le moteur entier, ou si
une commande simple prend plus de 50 ms sur un iPhone, on revoit l'approche avec l'utilisateur avant de porter le reste.

## Critères de réussite

- Corpus reproduit à l'identique, en natif et en WebAssembly, hors divergences notées.
- Les tests navigateur actuels (ordinateur, iPhone, iPad) passent sur la nouvelle application. Seuls changent les
  réglages de lancement et les détails propres à Next.js.
- Les comptes d'une copie de la production se connectent et retrouvent leur progression.
- Aucune dépendance interdite entre couches ; `clippy`, ESLint et le typage sans avertissement.
- Le rejeu serveur n'est pas plus lent qu'aujourd'hui.

## Risques

- **Volume.** C'est le plus gros chantier du projet. Le corpus et le découpage en étapes servent à le garder vérifiable.
- **Divergences discrètes.** Une différence entre les deux moteurs peut changer une ancienne partie. D'où le rejeu
  des parties réelles avant la bascule.
- **Projet gelé.** Les nouvelles missions attendent la fin de l'étape 4 au plus tôt.

## Laissé au constructeur

Organisation interne des crates, représentation du monde simulé, format du corpus, choix des petites
bibliothèques, découpage des commandes en familles, forme exacte des nouvelles réponses JSON.
