# Divergences acceptées

Différences entre le moteur Rust et le corpus, chacune avec sa raison. Toute différence absente de cette liste est un
défaut du moteur Rust.

## Acceptées d'avance (conception de la refonte)

| Sujet | Moteur TypeScript | Moteur Rust | Raison |
|---|---|---|---|
| Longueur d'un emoji | deux caractères (unités UTF-16) | un caractère | un emoji est un seul caractère pour le joueur |
| Ligne qui dépasse la limite de travail | s'arrête à un moment précis | peut s'arrêter un peu plus tôt ou plus tard | le compte exact dépend des détails de chaque moteur |
| Motif `grep` démesuré | refusé à partir d'un certain seuil | seuil différent | la taille du motif compilé dépend de la bibliothèque |

Aucun scénario de l'étape 1 n'en dépend : tous ses fichiers doivent être reproduits sans exception.

## Hors du corpus

| Sujet | Moteur TypeScript | Raison de l'absence |
|---|---|---|
| Option courte de `curl` qui est un emoji (`curl -🔑 …`) | le message cite la moitié de l'emoji (substitut UTF-16 isolé) | texte invalide, impossible à représenter dans une chaîne Rust |

### Accidents de JavaScript, à ne pas reproduire

| Ligne | Moteur TypeScript | Moteur Rust |
|---|---|---|
| `[[:__proto__:]]`, `[[:constructor:]]`, `[[:valueOf:]]`, tout nom hérité de `Object` | erreur interne du simulateur, ou motif qui correspond à tout | classe inconnue, comme `[[:inconnue:]]` : les caractères écrits entre les crochets |
| `umask ''` | « `` `undefined' : invalid symbolic mode operator `` » | le message de bash, dont le caractère cité est vide : `` bash: umask: `': invalid symbolic mode operator ``, code 1 |

## Constatées pendant le portage

Aucune n'apparaît dans le corpus de l'étape 1, reproduit sans exception.

| Sujet | Moteur TypeScript | Moteur Rust | Raison |
|---|---|---|---|
| Tri des noms de fichiers | par unité UTF-16 | par caractère Unicode | l'ordre ne change qu'entre un emoji et un caractère de U+E000 à U+FFFF ; celui de Rust est celui des octets, comme `LC_ALL=C` |
| Écrire, créer, retirer ou renommer un nom de plus de 255 octets dans un dossier absent ou fermé | « File name too long » | l'erreur du dossier : « No such file or directory » ou « Permission denied » | le noyau suit le chemin de gauche à droite : le dossier est vu d'abord |
| Créer un nœud dont le chemin dépasse 4 095 octets, dans un dossier dont le chemin est plus court | créé, puis illisible | « File name too long » | le noyau mesure le chemin entier |
| Écrire à travers plus de 40 liens, dont une partie au milieu du chemin | 40 liens en fin de chemin, puis 40 à chaque reprise | 40 liens en tout | la limite du noyau vaut pour tout le chemin ; en lecture, les deux moteurs font de même |
| Écrire à travers un lien relatif, quand le chemin réel de son dossier suivi de sa cible dépasse 4 095 octets | « File name too long » | écrit | le noyau mesure le chemin donné et la cible du lien, jamais leur assemblage ; en lecture, les deux moteurs font de même |
| Écrire ou toucher (`touch`) à travers un lien qui désigne `.` ou `..` | crée un fichier nommé `.` ou `..` | « Is a directory » pour une écriture, date du dossier pour `touch` | ces noms désignent toujours des dossiers |
| Créer un lien symbolique à la place de `/` | « Is a directory » | « File exists » | `ln` et le noyau disent que le nom est pris |
| En-tête ajouté par Apache dont le nom est un nombre (`Header set 1 x`) | affiché en premier | affiché à sa place, après les autres | JavaScript range d'abord les clés entières d'un objet ; Apache garde l'ordre |
| Liste d'un dossier web qui contient un lien cassé | erreur interne du simulateur | le lien n'est pas montré | Apache ne le montre pas non plus |
| Compte ou groupe de numéro supérieur à 4 294 967 295 dans `/etc/passwd` ou `/etc/group` | accepté | ligne ignorée | ces numéros ont 32 bits sous Linux |
| Fichiers de sudoers qui s'incluent un nombre démesuré de fois, ou par des chemins démesurés (plus de 2 Mio d'octets lus et de composants de chemin parcourus) | lus sans limite, jusqu'à bloquer la page | lecture arrêtée, `sudo` refusé avec « trop de fichiers inclus » | une lecture sans borne bloquerait aussi le serveur ; ce qui n'est pas lu pouvait interdire une commande |
| Plus de 100 règles de sudoers non simulées | toutes annoncées | lecture arrêtée, `sudo` refusé avec « trop de règles non simulées » | chaque message cite son fichier : cent mille règles illisibles en rempliraient la mémoire |
| Retour chariot, U+2028 ou U+2029 au milieu d'une ligne de sudoers | termine un commentaire, et laisse une option `Defaults` telle quelle | simple caractère | détail des expressions régulières de JavaScript |
| Texte d'un signal qui ne tue jamais (`CHLD`, `CONT`, `STOP`, `TSTP`, `TTIN`, `TTOU`, `URG`, `WINCH`) | « Real-time signal -17 » | « Child exited », « Continued »… (textes de glibc) | ces signaux ne tuent pas : leur texte n'est jamais affiché |
| Nom court (`comm`) d'une commande dont le premier mot contient un retour à la ligne, un retour chariot, U+2028 ou U+2029 avant un `/` | tout le mot, `/` compris | ce qui suit le dernier `/` | le `.` d'une expression régulière JavaScript s'arrête à ces caractères ; seul un maillon de tube vu par `ps` peut porter un tel nom |
| Relances de cron examinées avec beaucoup de crontabs (`/etc/cron.d` listé, fichiers relus) | `/etc/cron.d` listé de nouveau pour chaque processus qui attend | listé une fois par pas d'horloge | même résultat et mêmes caractères comptés ; seuls les composants de chemin parcourus diffèrent |

## Serveur

Différences entre le serveur Rust et `src/server/`, dans la lecture d'une partie reçue ou enregistrée. Trois peuvent
toucher, rarement, une partie jouée normalement :

- un script qui affiche une moitié d'emoji : seul ce caractère change ;
- des scripts qui font des milliers de requêtes avec beaucoup d'en-têtes : plus de 100 000 éléments, partie refusée ;
- une connexion très lente : envoi coupé au bout de 30 secondes, à refaire.

Les autres demandent un envoi fabriqué à la main.

| Sujet | Serveur actuel | Serveur Rust | Raison |
|---|---|---|---|
| Moitié d'emoji isolée (`"\ud83d"`) | gardée | lue comme U+FFFD (`�`), à la réception et en base | une chaîne Rust ne peut pas la contenir, et un seul caractère ne doit pas faire perdre toute la partie |
| Action de plus de 126 niveaux d'imbrication | acceptée | reçue : 400 ; déjà en base : partie « illisible » (`readable: false`), que la relecture laisse intacte | limite de `serde_json`, qui évite d'épuiser la pile |
| Nombre démesuré dans une action inconnue (`1e400`) | lu comme l'infini, enregistré `null` | reçu : 400 ; en base : partie « illisible » | Rust n'a pas de nombre pour lui ; `JSON.stringify` écrit déjà `null` |
| Partie de plus de 100 000 éléments JSON | acceptée | 400 | un petit objet occupe cent fois la place de son texte ; un appel réseau en compte 8, plus un par en-tête : les 5 000 appels permis y tiennent avec 11 en-têtes chacun, 2 400 avec 33 |
| Corps envoyé en plus de 30 secondes | attendu sans limite | 408 « Requête interrompue ou illisible. », que l'interface peut renvoyer | un envoi bloqué occuperait la place de sauvegarde du joueur |
| Clé `__proto__` d'une action inconnue | retirée | gardée | simple donnée en Rust |
| Entier écrit avec une décimale (`"exitCode": 1.0`, `"port": 80.0`) dans une action `script` | accepté | 400 | un navigateur n'écrit jamais un entier ainsi |

## Provisoires

Elles disparaissent quand la partie concernée est portée.

| Sujet | Moteur TypeScript | Moteur Rust |
|---|---|---|
| Actions `script`, `file-write`, `interrupt`, `fix-edit`, `fix-check`, `fix-reveal` | exécutées, ou retirées du journal si elles sont refusées | gardées à leur place dans le journal, sans effet |
| Syntaxe et commandes pas encore portées (liste dans le [README](README.md)) | exécutées | refusées, code 1, sans événement ; la ligne est journalisée |
| « ! » non protégé dans une ligne rejouée | simple caractère : le journal contient la ligne déjà développée | refusé comme en jeu, pour qu'un rejeu donne la même partie |
| Forme non portée suivie d'un guillemet jamais fermé (`cat a \| "b`) | erreur de guillemet, code 2 | la première des deux erreurs, de gauche à droite |
| Mission dont le `/etc/passwd` ne décrit pas `recrue` | la ligne du joueur y est ajoutée au début de la partie | le fichier reste tel quel ; le joueur garde son identité habituelle |
| Missions pas encore portées, sur le serveur | jouables | 404 « Mission introuvable. » |
| Phase de correction, dans `GET /api/missions` | `fix` vaut `"a-faire"` ou `"validee"`, `maxXp` la compte | `fix` vaut `null` ou `"validee"`, `maxXp` ne la compte pas ; l'XP d'une correction déjà validée reste acquise, sans ses renforcements |
