# Cyberlab — Conception

*Date : 2026-12-08 · Statut : brouillon à valider · Nom « Cyberlab » provisoire (proposition, modifiable)*

## 1. Intention et pourquoi

L'utilisateur débute en cybersécurité. Il veut progresser **par la pratique, sur des situations concrètes**, sous forme de jeu et de mises en situation, **sans avoir à installer ni connecter de machines virtuelles**. Tout doit se passer dans une application web, sur ordinateur comme sur mobile.

La philosophie de défense retenue par l'utilisateur : *protéger une structure, c'est d'abord trouver la faille (l'attaquer), puis la corriger.* Chaque mission enchaîne donc **attaque → capture du flag → correction de la faille → vérification**.

L'application va évoluer souvent (nouvelles missions, nouveaux outils, nouveaux domaines) : l'architecture doit rendre l'ajout de contenu simple et sans risque pour l'existant.

## 2. Objectifs (v1)

1. **Comptes utilisateurs** : inscription, connexion, déconnexion. Progression, scripts et état des missions sauvegardés sur le compte.
2. **Missions** dans des environnements fictifs (entreprises, serveurs, réseaux), domaines variés (web, réseau…), chacune en deux phases :
   - **Attaque** : explorer, trouver une faille, capturer le flag.
   - **Correction (formule B validée par l'utilisateur)** : l'utilisateur accède au code / à la configuration de la cible, la modifie ; l'application **rejoue les attaques** — si elles échouent et que le service fonctionne toujours normalement, la correction est validée (bonus d'XP). Une explication complète (faille, correctif de référence, bonnes pratiques) est disponible en secours et dans le débrief.
3. **Plusieurs chemins vers le flag** quand c'est possible. Le débrief indique les chemins trouvés et ceux restant à découvrir (sans tout dévoiler : nommer la catégorie, ex. « un chemin par injection reste à trouver »).
4. **Mission d'initiation** très guidée : l'utilisateur n'a jamais fait de CTF. Elle enseigne la boucle observer → scanner → trouver une piste → exploiter → capturer le flag → corriger.
5. **Missions rejouables** à volonté, même terminées.
6. **Terminal simulé** avec des commandes et outils réalistes (nmap, curl, ssh, hydra…) dont les sorties imitent fidèlement les vrais outils.
7. **Vrai Python exécuté dans le navigateur** (Pyodide = CPython compilé en WebAssembly), et **JavaScript**. Dans les missions, `requests` et `socket` sont reliés au réseau simulé.
8. **Atelier** : espace de code libre hors mission (ex. s'entraîner aux algorithmes). Créer des fichiers/dossiers, exécuter, voir la sortie.
9. **Bibliothèque de scripts** : les fichiers de l'Atelier et des missions sont les mêmes, sauvegardés sur le compte, réutilisables d'une mission à l'autre.
10. **Indices progressifs** à la demande, par mission.
11. **Progression** : XP, rangs, déblocage des missions.
12. **Responsive et excellent sur mobile** (exigence explicite de l'utilisateur), pas seulement « ça s'affiche ».
13. **Mise en ligne en fin de v1** (choix de l'utilisateur) : déploiement en HTTPS sur le VPS OVH de l'utilisateur via Coolify, pour s'entraîner depuis son téléphone n'importe où. Développement et tests d'abord en local sur le Mac.

## 3. Non-objectifs (v1)

- Vraies machines virtuelles, conteneurs ou accès réseau réel.
- Exécution de code utilisateur côté serveur.
- Accès Internet depuis les scripts (les vraies requêtes sortantes ne sont pas supportées).
- Multijoueur, classements, partage de scripts entre utilisateurs.
- Interface d'administration pour créer des missions (les missions sont des fichiers dans le code).
- Tuteur IA.
- Application mobile native (le web responsive suffit ; installation PWA possible plus tard).

## 4. Anti-objectifs (ce qui serait un échec même si « ça marche »)

- **Des sorties d'outils fantaisistes** qui enseigneraient de mauvais réflexes. Ce qu'on apprend ici doit se transposer tel quel sur un vrai Kali Linux.
- **Une validation par chaîne de commande exacte** (« il fallait taper exactement `nmap -sV 10.0.0.5` »). La progression est validée sur des **faits observés dans le monde simulé** (port découvert, page visitée, identifiants utilisés, fichier lu), quelle que soit la commande ou le script utilisé.
- **Un débutant bloqué sans issue** : il doit toujours exister un indice ou une explication.
- **Une correction « validée » qui casse le service** (ex. supprimer le formulaire de connexion). La vérification inclut des tests fonctionnels.
- **Une application de cybersécurité elle-même mal sécurisée** (mots de passe en clair, sessions faibles, code utilisateur exécuté sur le serveur).
- **Une version mobile au rabais** où le terminal est inutilisable au clavier virtuel.

## 5. Contraintes

- Fonctionne dans un navigateur moderne, ordinateur et mobile (iOS Safari et Android Chrome récents).
- Se lance en local sur le Mac de l'utilisateur en une commande (`npm run dev`).
- Interface **en français** ; les sorties des outils restent **en anglais**, comme les vrais outils.
- Ajouter une mission ne doit pas demander de modifier le moteur (sauf si la mission introduit un nouvel outil).
- **Dépôt GitHub public** : aucun secret dans le code (clé de session, etc. uniquement en variables d'environnement, `.env` ignoré par git, `.env.example` fourni). Les solutions et flags des missions seront lisibles dans le dépôt : c'est accepté (appli d'entraînement personnel) ; l'utilisateur évite simplement d'ouvrir `src/missions/` pour garder la surprise.
- Production : application conteneurisée (Dockerfile) déployable par Coolify ; base SQLite sur un volume persistant ; en-têtes COOP/COEP servis aussi en production.

## 6. Approches envisagées

| Approche | Principe | Compromis |
|---|---|---|
| **1. Simulation dans le navigateur + petit serveur de comptes** ✅ retenue | Monde simulé, terminal, Python (Pyodide) et JS tournent côté client. Le serveur ne gère que comptes, sauvegardes et progression. | Il faut écrire les simulateurs d'outils. Sûr (aucun code utilisateur sur le serveur), léger, extensible par fichiers de mission. |
| 2. Exécution côté serveur dans des conteneurs | Python exécuté sur le serveur dans des bacs à sable Docker. | Plus réaliste mais lourd à installer et héberger, risque de sécurité important, contraire au souhait « pas d'environnement à gérer ». |
| 3. Option 1 avec comptes chez un tiers (Supabase/Firebase) | Même jeu, comptes et données externalisés. | Démarrage plus rapide mais dépendance externe et moins de contrôle à mesure que l'appli grandit. |

**Choix de l'utilisateur : approche 1**, avec l'Atelier (code libre exécuté réellement) ajouté à sa demande.

## 7. Architecture

### 7.1 Pile technique

- **Next.js (App Router) + TypeScript**, une seule application (front + API).
- **SQLite** via **Drizzle ORM** (chemin du fichier de base configurable par variable d'environnement, pour une future mise en ligne). *Choix du concepteur.*
- **Authentification** : bibliothèque maintenue gérant email + mot de passe, mots de passe hachés (argon2/scrypt), sessions en cookie httpOnly, limitation des tentatives de connexion. Better Auth proposé. *Choix du concepteur.*
- **Pyodide** auto-hébergé (servi par l'application, pas depuis un CDN), exécuté dans un **Web Worker**.
- **Éditeur de code** : CodeMirror 6 (plus léger et nettement meilleur sur mobile que Monaco). *Choix du concepteur.*
- **Tests** : Vitest (moteur, missions), Playwright (parcours principaux, en viewport desktop **et** mobile).

### 7.2 Découpage en modules

```
src/
  engine/        Moteur de simulation — TypeScript pur, aucune dépendance React/Next, testable seul
    world/         Modèle du monde : réseau, machines, services, système de fichiers, comptes
    shell/         Analyseur de commandes (arguments, guillemets, pipes |, redirections >) + historique
    commands/      Une commande = un module (ls, cat, nmap, curl…) enregistré dans un registre
    services/      Simulateurs de services (http, ssh, ftp…) qui lisent la config de la machine
    events/        Journal d'événements (faits observés) utilisé par objectifs, chemins et débrief
    runtime/       Pont Python/JS : worker Pyodide, modules `requests`/`socket` simulés
    fix/           Rejeu des attaques + tests fonctionnels pour valider une correction
  missions/      Une mission = un dossier (voir 7.4)
  app/           Pages et routes API Next.js
  components/    Interface (terminal, éditeur, panneaux de mission, Atelier…)
  db/            Schéma Drizzle et accès aux données
```

Règle : `engine/` ne connaît ni l'interface ni la base. L'interface affiche l'état du moteur et lui transmet les actions.

### 7.3 Le monde simulé

- Un **monde** = un réseau de **machines** : IP, nom, OS, ports/services, système de fichiers virtuel, comptes utilisateurs (avec mots de passe ou hachages), applications web.
- Le joueur dispose d'une **machine d'attaque** (son terminal, type Kali) sur le même réseau, avec ses outils et une liste de mots (`/usr/share/wordlists/…`) adaptée aux missions.
- Les **services** (http, ssh, ftp…) sont des simulateurs qui **lisent la configuration de la machine** (ex. `/etc/vsftpd.conf`, `/etc/ssh/sshd_config`, comptes). Modifier la configuration modifie donc réellement le comportement : c'est ce qui rend la phase de correction crédible.
- **Deux sortes de cibles** *(choix du concepteur, pour que les missions démarrent instantanément sur mobile)* :
  - **Cibles déclaratives (TypeScript)** : pages statiques, services pilotés par configuration (ftp, ssh, authentification par fichier de comptes). Pas besoin de Pyodide. La correction se fait en éditant la configuration ou les fichiers (HTML, `.conf`, comptes).
  - **Cibles à code (Python)** : quand la faille est dans le code (ex. injection SQL), l'application web est écrite en Python (mini-framework type Flask) et exécutée dans Pyodide avec une **vraie base SQLite** (`sqlite3`). Une injection SQL est donc une vraie injection, et la correction (requête paramétrée) une vraie correction. Pyodide n'est chargé que pour ces missions-là.
  - Dans la v1 : missions 0, 1 et 3 déclaratives, mission 2 à code Python.
- **Les flags sont détenus par le moteur TypeScript**, jamais stockés dans la mémoire Python accessible au joueur : ils ne sont révélés que lorsque l'événement correspondant se produit (fichier lu via le monde simulé, connexion réussie…).
- Chaque action produit des **événements** (`port_discovered`, `http_request`, `login_success`, `file_read`, `flag_submitted`…) dans un journal. Objectifs, chemins vers le flag et débrief se calculent à partir de ce journal.

### 7.4 Format d'une mission

Une mission = un dossier, découvert automatiquement par un registre :

```
missions/02-veterinaire/
  mission.ts       Métadonnées, briefing, objectifs, monde, indices, chemins, débrief, XP
  targets/         Code Python des applications web des cibles (version vulnérable)
  files/           Fichiers placés dans les systèmes de fichiers virtuels
  fix/             Tests d'attaque (doivent échouer après correction) + tests fonctionnels
                   (doivent réussir) + correctif de référence
  solution.test.ts Parcours automatique de chaque chemin jusqu'au flag + validation du correctif
```

`mission.ts` est typé (TypeScript) pour que les erreurs de rédaction soient détectées à la compilation. Contenu :

- `id`, `titre`, `domaine` (web, réseau…), `difficulté`, `prérequis` (missions ou rang), `xp`.
- `briefing` (récit), `objectifs` (chacun lié à une condition sur les événements).
- `monde` (machines, services, fichiers, comptes).
- `flag` (format `CYBERLAB{...}`) et `chemins` : liste des façons d'y arriver, chacune définie par une condition sur les événements (ex. « s'est connecté à l'admin via identifiants trouvés dans robots.txt » vs « via force brute »).
- `indices` : 3 niveaux par objectif, du plus vague au plus précis.
- `correction` : fichiers éditables présentés au joueur, tests d'attaque, tests fonctionnels, explication et correctif de référence.
- `débrief` : explication de la faille, impact réel, bonnes pratiques.

**Règles de validation d'une correction** *(choix du concepteur)* :

- Les tests sont de trois sortes, affichés **un par un** avec leur résultat :
  - **Attaque (obligatoire)** : un test par chemin vers le flag, **y compris les chemins que le joueur n'a pas trouvés**. Une vraie défense doit fermer toutes les portes. Un test qui échoue dit quelle catégorie d'attaque passe encore (ex. « l'injection SQL fonctionne encore dans la recherche »), ce qui est en soi une leçon.
  - **Fonctionnel (obligatoire)** : le service marche toujours pour un utilisateur légitime.
  - **Renforcement (bonus)** : bonnes pratiques supplémentaires (ex. limitation des tentatives, hachage robuste des mots de passe). Chacune rapporte un bonus d'XP.
- La correction est **validée** quand tous les tests obligatoires passent. On peut relancer la vérification autant de fois qu'on veut.

**Chaque mission livrée a un test `solution.test.ts` qui prouve qu'elle est faisable par tous ses chemins et que le correctif de référence passe la validation (et que la version vulnérable ne la passe pas).**

### 7.5 Terminal simulé — commandes v1

Base shell : `help`, `ls`, `cd`, `pwd`, `cat`, `echo`, `grep`, `head`, `tail`, `whoami`, `id`, `clear`, `history`, `base64`, `exit`, pipes et redirections simples.
Réseau / sécurité : `ping`, `nmap` (scan de ports, `-sV`, `-p`), `curl` (méthodes, en-têtes, données de formulaire), `gobuster`/`dirb` (énumération de répertoires web), `hydra` (force brute ssh/ftp/http-form), `ssh`, `ftp`, `nc`, `john` (cassage de hachages avec liste de mots).
Jeu : `submit <flag>`, `hint`, `python <fichier>` / `js <fichier>` (exécute un script de la bibliothèque).

Les options supportées pour chaque outil sont un sous-ensemble réaliste ; une option non supportée affiche un message clair (« option non simulée dans Cyberlab ») plutôt qu'un faux résultat. Une page d'aide (`man <outil>`) explique l'outil en français pour débutant.

### 7.6 Exécution du code

*Choix du concepteur, suite à la relecture technique :*

- **Deux workers séparés** :
  - **Worker « monde »** : moteur de simulation TypeScript (+ Pyodide pour les cibles à code Python, chargé seulement si la mission en a besoin).
  - **Worker « joueur »** : exécute les scripts du joueur (Pyodide pour Python, JS natif).
  - Le code du joueur ne peut donc pas importer ou modifier le code des cibles ni lire leurs données directement : il doit passer par le réseau simulé, comme dans la réalité.
- **Pont synchrone** entre les deux workers via `SharedArrayBuffer` + `Atomics` : `requests.get(...)` / `socket` côté Python bloquent jusqu'à la réponse du monde, comme un vrai script. Nécessite l'**isolation cross-origin** (en-têtes COOP/COEP) : toutes les ressources (Pyodide, polices…) sont auto-hébergées.
- **Arrêter** termine uniquement le worker joueur : le monde simulé (et ses bases SQLite) survit.
- `input()` supporté (même mécanisme `SharedArrayBuffer`) : le terminal / la sortie demande la saisie.
- **Dans l'Atelier**, Python ou JS « nu » (pas de réseau simulé) : sortie standard, erreurs avec traceback.
- **JavaScript** : JS « navigateur » (pas de Node : pas de `require`, `fs`, `process`). `console.log` capturé. **Dans les missions, `fetch()` est relié au réseau simulé** (asynchrone, naturel en JS), ce qui permet d'écrire des scripts d'attaque en JS. La commande terminal s'appelle `js <fichier>` (pas `node`, pour ne pas laisser croire à un Node complet).
- Bibliothèque standard Python complète ; paquets Pyodide courants chargeables à la demande.

### 7.7 Données (serveur)

- `users`, sessions (gérées par la bibliothèque d'authentification).
- `files` : `userId`, `chemin` (ex. `outils/scan_ports.py`), `contenu`, `langage`, dates. Limites de taille et de nombre par utilisateur.
- `mission_progress` : `userId`, `missionId`, statut, flag capturé, correction validée, chemins trouvés (liste), meilleur score XP, date de première réussite.
- `mission_runs` : état de la partie en cours (monde modifié, journal d'événements, historique du terminal, indices utilisés), pour **reprendre une mission là où on l'a laissée**. « Recommencer » réinitialise la partie sans effacer la progression acquise. *Choix du concepteur.*
- XP total et rang dérivés de `mission_progress`.

### 7.8 Progression *(valeurs exactes laissées au concepteur, principes ci-dessous)*

- XP de base par mission selon la difficulté ; bonus pour la correction validée ; bonus pour chaque chemin supplémentaire découvert.
- Les indices réduisent légèrement l'XP de la partie, sans jamais la rendre nulle (on ne veut pas dissuader un débutant de demander de l'aide).
- **Rejouer** : l'XP n'est pas regagnée deux fois pour la même chose, mais un nouveau chemin trouvé ou une correction validée pour la première fois rapportent leur bonus. Cela récompense le fait de rejouer pour explorer.
- Rangs (ex. de « Recrue » à « Expert »). Plus de déblocage par prérequis : toutes les missions sont ouvertes (décision de l'utilisateur, 10 déc. 2026).

## 8. Interface

### 8.1 Écrans

1. **Connexion / inscription.**
2. **Tableau de bord** : rang, XP, mission suggérée, carte des missions (disponibles / en cours / terminées — aucune verrouillée depuis le 10 déc. 2026, chemins trouvés x/y, correction ✓).
3. **Mission** : briefing, objectifs, indices, **Terminal**, **Code**, puis phase **Correction** (éditeur des fichiers de la cible + bouton « Vérifier ma correction » + résultat test par test).
4. **Débrief** : chemins trouvés / restants, explication de la faille, correctif de référence, XP gagnée, boutons Rejouer / Mission suivante.
5. **Atelier** : arborescence des fichiers, éditeur, sortie.

### 8.2 Ordinateur

```
┌ Mission 02 · Cabinet vétérinaire ─────────────────────── ★★☆  320 XP ┐
│ [Terminal] [Code]                                  │ Briefing          │
│ $ nmap 10.0.2.15                                   │ Objectifs         │
│ PORT   STATE SERVICE                               │  ☑ Scanner        │
│ 22/tcp open  ssh                                   │  ☐ Accès admin    │
│ 80/tcp open  http                                  │  ☐ Flag           │
│ $ _                                                │ [Indice 1/3]      │
└────────────────────────────────────────────────────┴───────────────────┘
```

### 8.3 Mobile (exigence de premier rang)

- Navigation par **onglets en bas d'écran** : Mission · Terminal · Code · Objectifs. Un seul panneau à la fois, plein écran.
- **Terminal pensé pour le tactile** : champ de saisie natif (meilleure compatibilité avec les claviers virtuels et la correction automatique désactivée) plutôt qu'un émulateur de terminal complet ; **barre de touches** au-dessus du clavier (Tab, ↑, ↓, Ctrl+C, `|`, `-`, `/`, `>`) ; **complétion** par suggestions tactiles (commandes, fichiers, IP connues) ; historique accessible.
- **Éditeur mobile** : CodeMirror avec barre de symboles (`:`, `(`, `)`, `[`, `]`, `'`, `"`, `=`, indentation), bouton Exécuter toujours visible, sortie dans un panneau repliable.
- Cibles tactiles ≥ 44 px, pas de survol nécessaire, textes lisibles sans zoom.
- Pyodide chargé seulement quand on en a besoin (et mis en cache) pour ménager les données mobiles.
- Vérifié par des tests Playwright en viewport mobile et un test manuel sur un vrai téléphone.

### 8.4 Direction visuelle

Ambiance « poste de pentesteur » sombre et lisible, sans tomber dans le cliché « Matrix » illisible. La direction précise sera proposée sur maquettes (compétence de design d'interface) et **validée par l'utilisateur avant de construire l'interface**.

## 9. Contenu v1 : missions proposées

| # | Mission | Domaine | Chemins vers le flag | Correction attendue |
|---|---|---|---|---|
| 0 | **Initiation — Premier contact** | Bases | Guidé pas à pas : `ls`/`cat`, `nmap`, `curl`, identifiants laissés dans un commentaire HTML → connexion → flag | Retirer les identifiants du code HTML et changer le mot de passe |
| 1 | **La boulangerie en ligne** | Web | (a) `robots.txt` révèle `/admin` + identifiants par défaut ; (b) `gobuster` trouve `/admin` ; (c) force brute (`hydra` ou script Python) | Supprimer les identifiants par défaut, imposer un mot de passe fort, limiter les tentatives |
| 2 | **Le cabinet vétérinaire** | Web | (a) injection SQL sur le formulaire de connexion ; (b) injection SQL `UNION` dans la recherche → hachage MD5 → cassage (`john` ou `hashlib`) | Requêtes paramétrées (et hachage de mots de passe robuste en bonus) |
| 3 | **Le serveur oublié** | Réseau | (a) FTP anonyme → sauvegarde contenant une clé/identifiant → `ssh` ; (b) force brute SSH sur mot de passe faible | Désactiver le FTP anonyme, mot de passe fort / authentification par clé uniquement |

Textes, noms d'entreprises fictives et détails narratifs laissés au concepteur.

## 10. Risques et points à vérifier tôt (prototype technique)

1. **Pont synchrone entre workers** (`SharedArrayBuffer` + `Atomics`, isolation cross-origin) : à valider en premier par un prototype (`requests.get` depuis le worker joueur vers une cible Python dans le worker monde, `input()`, bouton Arrêter).
2. **Mémoire sur mobile** quand deux instances Pyodide coexistent (mission 2 + script Python du joueur) : mesurer sur vrai téléphone.
3. **Poids de Pyodide sur mobile** (~10 Mo) : chargement seulement à la demande, mis en cache, indicateur de chargement.
4. **Terminal sur claviers virtuels iOS/Android** : prototyper tôt et tester sur vrai téléphone.
5. **Contexte sécurisé (HTTPS)** : `SharedArrayBuffer` et le cache exigent HTTPS (ou `localhost`). Réglé par la mise en ligne en HTTPS en fin de v1 ; d'ici là, tests mobiles en émulation Playwright sur `localhost`.

## 11. Sécurité de l'application elle-même

- Mots de passe hachés (argon2/scrypt), sessions httpOnly + SameSite, protection CSRF, limitation des tentatives de connexion.
- Aucun code utilisateur exécuté côté serveur ; les fichiers sont stockés comme du texte.
- Validation et limites de taille sur toutes les entrées API ; un utilisateur n'accède qu'à ses propres fichiers et sa progression.

## 12. Laissé au concepteur

- Noms des rangs, barème exact d'XP, textes des missions et des indices.
- Sous-ensemble exact des options de chaque outil (dans le respect de l'anti-objectif « sorties fidèles »).
- Détails visuels (après validation de la direction par l'utilisateur).
- Organisation fine des composants.
