# Mettre CyberLab en ligne (Docker + Coolify)

Ce guide décrit comment publier CyberLab sur ton propre serveur avec [Coolify](https://coolify.io)
(version 4), à partir du `Dockerfile` du dépôt. Rien n'est déployé automatiquement : chaque étape est
une action que tu fais toi-même.

Dans tout le guide, `cyberlab.example` représente **ton** nom de domaine : remplace-le partout.

## Ce que contient le kit

| Fichier | Rôle |
|---|---|
| `Dockerfile` | Image de production en deux étapes (build puis exécution) : Node 24 (Debian slim), sortie `standalone` de Next.js, utilisateur non privilégié `node`, base SQLite dans `/app/data`, contrôle de santé sur `/api/health`, port 3000. |
| `.dockerignore` | Garde hors de l'image les secrets (`.env*`), la base locale, `node_modules`, les tests et l'historique git. |
| `docker-compose.example.yml` | Exemple pour un serveur sans Coolify (un seul service, un volume nommé). |
| `.env.example` | Référence de toutes les variables d'environnement. |

L'image est **construite une fois et configurée au démarrage** : aucune variable n'est lue pendant le
build. Au démarrage, le serveur vérifie la configuration (il refuse de démarrer si elle est incomplète),
puis applique les migrations de la base (`drizzle/`) : une base vide est créée au premier lancement.

## Prérequis

- Un serveur Linux **x64 ou arm64** avec Coolify 4 installé et fonctionnel, et **Docker Engine 25 ou
  plus récent** (`docker version` sur le serveur ; Coolify installe une version récente) : le contrôle de
  santé de l'image utilise l'option `--start-interval`, apparue avec Docker 25 (avec une version plus
  ancienne, le build risque d'échouer sur cette option inconnue : mets Docker à jour). Pour le build de l'image,
  prévois au moins **2 Go de mémoire** (ou de la mémoire d'échange) ; à l'exécution, prévois **1,5 Go**
  pour le conteneur (voir « Mémoire à prévoir »).
- Un nom de domaine (ou sous-domaine) dont l'enregistrement DNS `A` (et `AAAA` si ton serveur a de
  l'IPv6) pointe vers le serveur, **avant** le premier déploiement (sinon Let's Encrypt échoue).
- Les ports 80 et 443 du serveur ouverts (Traefik, le proxy de Coolify, les utilise).
- Le dépôt GitHub de CyberLab (public : Coolify le lit sans clé ; privé : relie ton compte GitHub
  à Coolify par son application GitHub).

### Mémoire à prévoir

Le serveur ne fait jamais confiance au navigateur : à chaque sauvegarde, il rejoue toute la partie avec
le moteur du jeu. Ce rejeu tourne dans des **processus séparés** (`replay-child.cjs`, lancés par le
serveur), bornés en mémoire et en temps : une commande qui coûterait trop cher (bogue du moteur,
partie malveillante) fait mourir son processus de rejeu — la sauvegarde est refusée (« Cette partie est
trop lourde à vérifier », renvoyée à la commande suivante) — sans faire tomber ni bloquer le site.

Mesures (Node 24, build de production) :

| Poste | Mémoire résidente |
|---|---|
| Serveur (Next.js, base SQLite) | environ 115 Mo au repos, 165 Mo après quelques sauvegardes ; compte 300 Mo en charge |
| Processus de rejeu, **2 au plus** | environ 60 Mo chacun une fois chargé. Tas JavaScript limité à 256 Mo (`--max-old-space-size=256`, plus 16 Mo par semi-espace des jeunes générations) : arrêté vers **300 Mo** dans les cas courants (tableaux, Map, chaînes qui grossissent), mais une très grosse allocation d'un coup a été mesurée jusqu'à **620 Mo** avant l'arrêt |
| **Total au pire** | **environ 1,5 Go** (2 × 620 Mo + serveur) ; en usage normal, 250 à 400 Mo |

Prévois donc **1,5 Go** pour le conteneur, et ne lui fixe pas de limite de mémoire plus basse
(Coolify : réglages de ressources de l'application ; Docker : `--memory`) sans raison. Sous Linux, les
processus de rejeu se signalent au noyau comme les premiers à sacrifier (`oom_score_adj`) : si la
mémoire du conteneur vient malgré tout à manquer, c'est un processus de rejeu qui est tué (la
sauvegarde est refusée), pas le serveur — mais ne descends jamais sous 1 Go.

Les autres limites sont fixes : 3 s de budget par rejeu, processus tué (`SIGKILL`) à 5 s, au plus 2
rejeux en même temps, 16 en attente et 15 s d'attente ; au-delà, la sauvegarde est refusée (« Le
serveur est occupé », 503) et le navigateur la renvoie à la commande suivante. Un processus mort est
remplacé automatiquement ; une ligne `[cyberlab] Rejeu arrêté (memory | timeout | crash)` apparaît
alors dans les journaux, souvent précédée du message de V8 (« JavaScript heap out of memory »).

Si `replay-child.cjs` manque ou ne démarre pas (image mal construite), chaque échec affiche
`[cyberlab] processus de rejeu indisponible : …` ; après 3 échecs consécutifs, les sauvegardes sont
refusées tout de suite (503) pendant 30 s avant un nouvel essai. Le fichier est produit par
`npm run build` (étape `postbuild`) : `next build` seul ne le crée pas.

**Arrêt et redéploiement** : à l'arrêt du serveur, ses processus de rejeu s'arrêtent avec lui (ils
quittent dès que le serveur disparaît, même tué brutalement). Une sauvegarde en cours de vérification
à ce moment-là est perdue **avant** toute écriture en base : le navigateur la renvoie, complète, à la
commande suivante.

## Variables d'environnement

| Variable | Obligatoire | Valeur |
|---|---|---|
| `BETTER_AUTH_SECRET` | oui | Secret de signature des sessions, **32 caractères aléatoires au moins**. Génère-le sur ta machine : `openssl rand -base64 32`. Ne le réutilise nulle part ailleurs, ne le commite jamais. Le changer déconnecte tout le monde. |
| `BETTER_AUTH_URL` | oui | URL publique exacte du site : `https://cyberlab.example`. En `https://`, **sans chemin, paramètres ni ancre** (la barre oblique finale est admise). |
| `AUTH_IP_HEADERS` | recommandé | `x-real-ip` derrière Coolify : Traefik remplace cet en-tête par l'adresse du client à chaque requête. Sans lui, la limitation des tentatives de connexion fonctionne mal (avertissement au démarrage). Derrière Cloudflare (proxy activé) : `cf-connecting-ip`. |
| `DATABASE_URL` | non | `file:/app/data/cyberlab.db` (valeur par défaut de l'image). Ne la change pas sans changer le volume. |

Le serveur **refuse de démarrer** (message `[cyberlab] Démarrage refusé : …` dans les journaux, code 1)
si `BETTER_AUTH_SECRET` manque, est trop court ou est l'un des secrets publics du dépôt, si
`BETTER_AUTH_URL` est absente ou invalide, ou si `AUTH_TRUSTED_PROXIES` est invalide.

### Une seule adresse pour le site

Le site doit être ouvert **sous l'origine exacte de `BETTER_AUTH_URL`**. Sous une autre adresse
(`www.cyberlab.example`, l'adresse IP du serveur, un deuxième domaine), la connexion est refusée
(origine non reconnue) et l'exécution du code de l'Atelier et des missions échoue : la politique de
sécurité des workers n'autorise que les scripts de cette origine. Si tu veux qu'une autre adresse
fonctionne (par exemple `www.`), configure une **redirection** vers l'adresse principale, jamais un
deuxième domaine servi en parallèle.

## Déployer avec Coolify

Les intitulés peuvent varier légèrement selon ta version de Coolify.

1. **Créer l'application.** Dans ton projet Coolify : *+ New* → *Public Repository* (ou *Private
   Repository (with GitHub App)*). URL du dépôt, branche `main`.
2. **Choisir le Dockerfile.** *Build Pack* : **Dockerfile** (emplacement `/Dockerfile`, contexte à la
   racine du dépôt). *Ports Exposes* : **3000**. Laisse **vide** le champ *Ports Mappings* : publier
   le port 3000 sur le serveur permettrait de joindre l'application sans passer par Traefik, donc de
   choisir soi-même l'en-tête `X-Real-Ip` et de contourner la limitation des tentatives de connexion.
3. **Domaine et HTTPS.** Dans *Domains*, indique `https://cyberlab.example` (avec `https://`) :
   Coolify configure Traefik et demande le certificat Let's Encrypt tout seul. N'ajoute pas d'autre
   domaine ; pour `www.`, choisis la redirection vers l'adresse sans `www` dans le réglage de
   redirection des domaines (voir « Une seule adresse pour le site »).
4. **Variables d'environnement.** Dans *Environment Variables*, ajoute `BETTER_AUTH_SECRET`,
   `BETTER_AUTH_URL` (identique au domaine de l'étape 3, à la lettre près) et
   `AUTH_IP_HEADERS=x-real-ip`. Ce sont des variables d'**exécution seulement** : selon ta version
   de Coolify, laisse décochée l'option *Build Variable*, ou coche *Available at Runtime* et décoche
   *Available at Buildtime*. L'image n'en a pas besoin pour se construire, et un secret disponible
   au build risquerait de finir dans les couches de l'image.
5. **Volume persistant.** Dans *Persistent Storage* : *+ Add* → *Volume*, nom par exemple
   `cyberlab-data`, chemin de destination **`/app/data`**. Sans ce volume, chaque redéploiement
   efface tous les comptes et toutes les progressions.
6. **Contrôle de santé : laisse celui de Coolify désactivé.** Le contrôle de Coolify (*Healthcheck*)
   lance `curl` ou `wget` **dans** le conteneur ; l'image (Debian slim) n'a ni l'un ni l'autre : le
   contrôle échouerait toujours et chaque déploiement serait bloqué. L'image déclare déjà son propre
   `HEALTHCHECK` Docker : `node` interroge `/api/health` toutes les 2 s pendant les 30 premières
   secondes, puis toutes les 30 s, et Docker (donc Coolify) affiche l'état `healthy` / `unhealthy` du
   conteneur. Traefik n'envoie le trafic qu'à un conteneur `healthy` : un nouveau déploiement reçoit
   les visiteurs quelques secondes après son démarrage. La route répond `{"ok":true}` sans session ni
   base de données. Si tu veux un jour le contrôle de Coolify, ajoute d'abord `wget` à l'étape
   d'exécution du `Dockerfile` (`apt-get install -y --no-install-recommends wget`), puis règle-le
   sur le chemin `/api/health`, port `3000`.
7. **Déployer.** *Deploy*, puis suis les journaux de build et de démarrage. Un démarrage réussi
   affiche `Ready` sans ligne `[cyberlab] Démarrage refusé`. Le premier build télécharge les
   dépendances et prend quelques minutes.

### Sans Coolify

Avec Docker Compose : copie `docker-compose.example.yml` en `docker-compose.yml`, crée à côté un
fichier `.env` (jamais commité) avec les variables ci-dessus, puis `docker compose up -d --build`.
Le port n'écoute que sur `127.0.0.1` : place devant un proxy HTTPS qui **remplace** l'en-tête
`X-Real-Ip` (nginx : `proxy_set_header X-Real-IP $remote_addr;`).
Le proxy doit accepter des corps de requête d'au moins **16 Mo** (sauvegarde d'une partie : journal,
scripts copiés dans la machine ; nginx est limité à 1 Mo par défaut : `client_max_body_size 16m;`).

## Vérifications après la mise en ligne

1. **Santé et en-têtes** :
   ```bash
   curl -sI https://cyberlab.example/api/health
   ```
   Attendu : `HTTP/2 200`, et les en-têtes `cross-origin-opener-policy: same-origin`,
   `cross-origin-embedder-policy: require-corp`, `x-content-type-options: nosniff`,
   `x-frame-options: DENY`, `referrer-policy: same-origin`,
   `content-security-policy: frame-ancestors 'none'` et `strict-transport-security: max-age=31536000`.
   Ce dernier (HSTS) oblige les navigateurs à n'utiliser que HTTPS pour ce domaine pendant un an : garde
   le site en HTTPS. Il ne couvre pas les autres sous-domaines (ni `includeSubDomains` ni `preload`).
2. **Politique des workers** : ouvre le site, puis dans les outils de développement (onglet Réseau)
   un fichier `/_next/static/chunks/….js` : son en-tête `content-security-policy` doit contenir
   `script-src https://cyberlab.example/_next/static/ https://cyberlab.example/pyodide/`. Une autre
   origine (ou `'self'`) signifie que `BETTER_AUTH_URL` ne correspond pas au domaine. Si elle était
   fausse quand le site a été ouvert la première fois, corrige-la puis redéploie (nouveau build) : les
   navigateurs gardent ces fichiers en cache un an, **avec** leur politique ; dans chaque navigateur qui
   a ouvert le site entre-temps, efface aussi les données du site (un simple rechargement ne suffit pas).
3. **Isolation cross-origin** : dans la console du navigateur, `crossOriginIsolated` doit valoir
   `true` (nécessaire à `input()` en Python et au bouton « Arrêter »).
4. **Inscription et connexion** : crée un compte, déconnecte-toi, reconnecte-toi. Le cookie de
   session s'appelle `__Secure-cyberlab.session_token` (HttpOnly, Secure).
5. **Une mission sur téléphone** (Safari sur iPhone et Chrome sur Android) : lance l'Initiation, tape
   deux ou trois commandes, recharge la page : la partie reprend où tu l'avais laissée. Ouvre
   l'Atelier et exécute `exemples/bonjour.py` (le premier chargement de Python télécharge environ
   14 Mo, ensuite mis en cache).
6. **Clavier iOS** : en touchant le terminal ou l'éditeur, la page ne doit pas zoomer, le clavier ne
   doit ni mettre de majuscule automatique ni corriger les commandes, et la barre de symboles doit
   rester utilisable au-dessus du clavier. Teste aussi une **invite de mot de passe** du terminal
   (`ssh` ou `ftp` d'une mission, par exemple « Le serveur oublié ») : les caractères tapés sont
   masqués et le mot de passe de la mission se tape normalement. Si Safari propose un « mot de passe
   fort » ou d'enregistrer le mot de passe, et que cela gêne la saisie, note-le pour le signaler : ce
   champ ne devrait jamais déclencher le gestionnaire de mots de passe.
7. **Gestionnaire de mots de passe** (`autoComplete`) : sur la page d'inscription, le champ mot de
   passe doit proposer un mot de passe fort (`new-password`) ; sur la page de connexion, le
   gestionnaire doit remplir le pseudo ou l'e-mail et le mot de passe enregistrés (`current-password`).
8. **Journaux** : aucun avertissement `AUTH_IP_HEADERS` au démarrage. Un avertissement de Better Auth
   « could not determine a client IP » signifie que l'en-tête configuré n'arrive pas (le site est
   alors probablement joint sans passer par Traefik).
9. **Limitation des tentatives impossible à contourner** : depuis ta machine, envoie cinq connexions
   ratées en changeant l'en-tête `X-Real-Ip` à chaque fois (adresses de documentation `203.0.113.x`,
   compte inexistant) :
   ```bash
   for i in 1 2 3 4 5; do
     curl -s -o /dev/null -w '%{http_code} ' -X POST https://cyberlab.example/api/auth/sign-in/email \
       -H 'Content-Type: application/json' -H 'Origin: https://cyberlab.example' \
       -H "X-Real-Ip: 203.0.113.$i" \
       --data '{"email":"personne@example.test","password":"mauvais-mot-de-passe"}'
   done; echo
   ```
   Attendu : `401 401 401 429 429` (Traefik remplace l'en-tête par ta vraie adresse : la limite de
   3 essais en 10 secondes s'applique). `401 401 401 401 401` signifie que l'en-tête envoyé par le
   client est cru : vérifie que *Ports Mappings* est vide et que le site passe par Traefik. Attends
   10 secondes avant de te connecter normalement. Vérifie aussi que le port de l'application n'est pas
   joignable directement : `curl -m 5 http://<adresse IP du serveur>:3000/api/health` doit échouer.

## Sauvegarder la base

Toutes les données (comptes, progressions, fichiers de l'Atelier) sont dans un seul fichier SQLite,
`/app/data/cyberlab.db`, dans le volume. La base est en mode WAL : ne copie pas le fichier à chaud
avec `cp`, utilise la sauvegarde en ligne de SQLite, depuis le serveur (en SSH, ou le terminal du
conteneur dans Coolify) :

```bash
# Nom du conteneur : `docker ps` (Coolify lui donne le nom de l'application suivi d'un identifiant).
docker exec <conteneur> node -e "const D=require('better-sqlite3');const db=new D('/app/data/cyberlab.db',{readonly:true});db.backup('/app/data/sauvegarde.db').then(()=>db.close())"
docker cp <conteneur>:/app/data/sauvegarde.db ./cyberlab-$(date +%F).db
docker exec <conteneur> rm /app/data/sauvegarde.db
```

Garde des copies **hors du serveur**, et fais une sauvegarde **avant chaque mise à jour**. Si ta
version de Coolify propose des tâches planifiées (*Scheduled Tasks*) pour une application, tu peux y
programmer la première commande (sans `docker exec <conteneur>`), puis récupérer le fichier.

**Restaurer** : arrête l'application dans Coolify, puis, sur le serveur (le volume se trouve sous
`/var/lib/docker/volumes/<nom du volume>/_data/`) :

```bash
cd /var/lib/docker/volumes/<nom du volume>/_data/
rm -f cyberlab.db-wal cyberlab.db-shm         # journaux de l'ancienne base : à supprimer
cp /chemin/vers/cyberlab-AAAA-MM-JJ.db cyberlab.db
chown 1000:1000 cyberlab.db                    # 1000 = utilisateur `node` de l'image
chmod 644 cyberlab.db
```

puis redémarre l'application. Sans le `chown`, le fichier appartient à root : SQLite l'ouvre en
lecture seule et chaque écriture échoue (`SQLITE_READONLY`). Ne laisse jamais les anciens
`-wal`/`-shm` à côté d'une base restaurée.

## Mettre à jour

1. Sauvegarde la base (ci-dessus).
2. Pousse les changements sur la branche `main` du dépôt.
3. Dans Coolify, *Redeploy* (ou active le déploiement automatique à chaque `push`).

Les migrations de la base s'appliquent au démarrage du nouveau conteneur. Les sessions restent
valables tant que `BETTER_AUTH_SECRET` ne change pas.

Pendant un redéploiement, Coolify démarre le nouveau conteneur **avant** d'arrêter l'ancien : pendant
quelques secondes, les deux utilisent le même volume, donc la même base. Sans changement de schéma,
c'est sans risque. Pour une version qui ajoute une migration (nouveau fichier dans `drizzle/`),
fais la sauvegarde, **arrête** l'application dans Coolify (*Stop*), puis déploie : l'ancienne version
n'écrira pas dans une base dont le schéma a changé sous elle. Le site est indisponible le temps du
build et du démarrage.

## Revenir en arrière

Coolify garde les images des déploiements précédents : dans l'onglet *Deployments*, choisis un
déploiement réussi et *Rollback* (ou redéploie un commit plus ancien). Attention : les migrations ne
se défont pas. Si la version que tu as quittée avait modifié la base, une ancienne version peut ne
plus la lire : restaure alors la sauvegarde faite avant la mise à jour.

## Points connus

- **Pas d'e-mail en V1** : pas de vérification de l'adresse ni de « mot de passe oublié ». Un compte
  dont le mot de passe est perdu ne peut pas être récupéré par l'interface.
- **Pas de suppression de compte** ni de compte administrateur dans l'interface (à prévoir avant une
  ouverture large au public).
- **Une seule instance** : SQLite dans un volume, pas de répartition sur plusieurs conteneurs. La
  limitation des tentatives est gardée en mémoire et repart de zéro à chaque redémarrage.
- **Limite des processus de rejeu** : elle porte sur le tas JavaScript ; la mémoire des tampons
  binaires (`ArrayBuffer`) n'y est pas comptée, et une très grosse allocation unique dépasse le plafond
  avant l'arrêt (mesuré jusqu'à 620 Mo). Le moteur plafonne déjà la taille de ses sorties ; garde la
  marge de 1,5 Go ci-dessus.
- **Une seule adresse** : le site ne fonctionne que sous l'origine de `BETTER_AUTH_URL` (voir plus
  haut) ; utilise des redirections pour les autres adresses.
- **Essai local en `http://localhost`** : en production, les cookies sont `Secure` ; Chromium les
  accepte sur `http://localhost`, mais Safari (WebKit) ne les renvoie pas en http : pour essayer
  l'image en local, utilise Chrome ou Firefox.
- **Isolation cross-origin** (`require-corp`) : aucune ressource d'un autre site (statistiques de
  visite, polices ou images externes, vidéos intégrées) ne peut être ajoutée sans adapter les en-têtes.
- **Python** : environ 14 Mo au premier lancement (bibliothèque standard seulement, pas de paquets
  tiers), servis par ton serveur et mis en cache un an.
- **Architecture** : better-sqlite3 utilise ses binaires précompilés pour Linux x64/arm64 (glibc) ;
  sur une autre architecture, le build de l'image doit être adapté (compilation de SQLite). L'image
  ne contient que le binaire de l'architecture sur laquelle elle a été construite : construis-la sur
  la même architecture que le serveur qui l'exécute (attention si tu utilises un serveur de build
  séparé dans Coolify).
