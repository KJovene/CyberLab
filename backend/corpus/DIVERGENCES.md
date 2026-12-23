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
| `umask` dont le masque contient un retour à la ligne, un retour chariot, U+2028 ou U+2029 (`umask $'u\n'`) | « umask: erreur interne du simulateur (CyberLab) » | le message de bash : `` bash: umask: `…': invalid symbolic mode operator ``, code 1 |

## Constatées pendant le portage

Aucune n'apparaît dans le corpus de l'étape 1, reproduit sans exception.

| Sujet | Moteur TypeScript | Moteur Rust | Raison |
|---|---|---|---|
| Tri des noms de fichiers, et comparaison `<` ou `>` de deux textes par `test` | par unité UTF-16 | par caractère Unicode | l'ordre ne change qu'entre un emoji et un caractère de U+E000 à U+FFFF ; celui de Rust est celui des octets, comme `LC_ALL=C` |
| Écrire, créer, retirer ou renommer un nom de plus de 255 octets dans un dossier absent ou fermé | « File name too long » | l'erreur du dossier : « No such file or directory » ou « Permission denied » | le noyau suit le chemin de gauche à droite : le dossier est vu d'abord |
| Créer un nœud dont le chemin dépasse 4 095 octets, dans un dossier dont le chemin est plus court | créé, puis illisible | « File name too long » | le noyau mesure le chemin entier |
| Écrire à travers plus de 40 liens, dont une partie au milieu du chemin | 40 liens en fin de chemin, puis 40 à chaque reprise | 40 liens en tout | la limite du noyau vaut pour tout le chemin ; en lecture, les deux moteurs font de même |
| Écrire à travers un lien relatif, quand le chemin réel de son dossier suivi des dossiers de sa cible atteint 4 096 octets | « File name too long » (il écrit quand le dossier suivi de `/f` fait de 4 095 à 4 097 octets) | écrit | le noyau mesure le chemin donné et la cible du lien, jamais leur assemblage ; en lecture, les deux moteurs font de même |
| Écrire ou toucher (`touch`) à travers un lien qui désigne `.` ou `..` | crée un fichier nommé `.` ou `..` | « Is a directory » pour une écriture, date du dossier pour `touch` | ces noms désignent toujours des dossiers |
| Créer un lien symbolique à la place de `/` | « Is a directory » | « File exists » | `ln` et le noyau disent que le nom est pris |
| En-tête ajouté par Apache dont le nom est un nombre (`Header set 1 x`) | affiché en premier | affiché à sa place, après les autres | JavaScript range d'abord les clés entières d'un objet ; Apache garde l'ordre |
| Liste d'un dossier web qui contient un lien cassé | erreur interne du simulateur | le lien n'est pas montré | Apache ne le montre pas non plus |
| Compte ou groupe de numéro supérieur à 4 294 967 295 dans `/etc/passwd` ou `/etc/group` | accepté | ligne ignorée | ces numéros ont 32 bits sous Linux |
| Fichiers de sudoers qui s'incluent un nombre démesuré de fois, ou par des chemins démesurés (plus de 2 Mio d'octets lus et de composants de chemin parcourus) | lus sans limite, jusqu'à bloquer la page | lecture arrêtée, `sudo` refusé avec « trop de fichiers inclus » | une lecture sans borne bloquerait aussi le serveur ; ce qui n'est pas lu pouvait interdire une commande |
| Plus de 100 règles de sudoers non simulées | toutes annoncées | lecture arrêtée, `sudo` refusé avec « trop de règles non simulées » | chaque message cite son fichier : cent mille règles illisibles en rempliraient la mémoire |
| Retour chariot, U+2028 ou U+2029 au milieu d'une ligne de sudoers | termine un commentaire, et laisse une option `Defaults` telle quelle | simple caractère | détail des expressions régulières de JavaScript |
| Emoji protégé par `\` dans un motif quelconque (`${V#\🔑?}`) | ne correspond pas : seule la moitié de l'emoji est protégée | correspond | un emoji est un seul caractère |
| Moitié d'emoji écrite en `\u` (`$'\ud83d'`, `echo -e`, `printf`) | gardée ; deux moitiés de suite forment l'emoji | `�` pour chaque moitié | une chaîne Rust ne peut pas la contenir |
| `\c` devant un emoji dans `$'…'` | agit sur la moitié de l'emoji et laisse l'autre | agit sur l'emoji entier | même raison |
| Longueur d'un script (100 000) et de ses lignes (4 096), travail de sa lecture et du test des fichiers surveillés, longueur et travail d'un calcul `$((…))` | en unités UTF-16 | en caractères | un emoji est un seul caractère ; sans effet sans emoji |
| Travail d'un motif `${X#…}` ou `${X%…}` | comparaisons seulement | comparaisons, et caractères lus dans la valeur et le motif | le compte suit le travail réel ; la ligne s'arrête un peu plus tôt, seulement près de la limite de 16 777 216 |
| Numéro de descripteur démesuré cité dans une erreur (`echo > 99999999999999999999999>`) | `1e+23>` | `18446744073709551615>` | écriture des nombres propre à JavaScript |
| Classe dont le nom est une méthode de JavaScript (`[[:constructor:]]`) | acceptée, correspond à tout ; erreur interne pour `[[:valueOf:]]` | classe inconnue | défaut du moteur TypeScript |
| Script : nom de boucle invalide qui contient « near unexpected token » | la ligne fautive est aussi affichée | seul le message est affiché | bash ne montre la ligne que pour un jeton inattendu |
| Variables qui occupent plus de 16 Mio (noms et valeurs en octets, plus 128 octets par variable ; celles des shells qui attendent la fin d'un sous-shell comptent aussi), surtout par `X+=…` répété : une affectation seule reste bornée à 1 Mio | acceptées, sans limite | la ligne s'arrête : « nombre d'octets occupés par les variables limité à 16777216 » | sans borne, une boucle remplirait la mémoire du navigateur ; `X+=$Y` échappait à la borne de 1 Mio d'un développement |
| Nom de commande de plus de 4 096 caractères (`$X` d'une variable démesurée) | gardé entier dans l'événement `command_run` | coupé à 4 096 caractères dans l'événement | le journal garde des milliers de noms ; aucun chemin n'est plus long |
| Script donné par `bash -c` ou lu sur l'entrée standard, de plus de 100 000 caractères | accepté jusqu'à 1 Mio | « bash: -c: (CyberLab) script trop long (100000 caractères au plus) », ou « bash: entrée standard: … », code 126 | même limite que pour un fichier : à 1 Mio, huit niveaux imbriqués occupaient des centaines de mégaoctets et bloquaient la page |
| Scripts très denses relus en boucle : jetons, mots et texte parcouru (même refusé, trop long ou binaire), au-delà de 4 194 304 unités pour une ligne tapée | acceptés : jusqu'à 30 secondes | la ligne s'arrête : « travail de lecture des scripts d'une ligne limité à 4194304 » | moins de 3 secondes, au navigateur comme sur le serveur ; un script ordinaire atteint d'abord une limite de la référence |
| Script nommé d'après un message du jeu (`bash -c 'foo' '(CyberLab) z'`) | le début « nom: line 1: » est écrit deux fois | une fois | seul un message du jeu reçoit ce début à part ; le nom du script n'en est pas un |
| Nom de script de plus de 4 096 caractères (`bash -c … "$X"`) | gardé entier dans ses messages | coupé à 4 096 caractères | dix mille messages peuvent le répéter |
| Entier de `printf` invalide dont le début lisible dépasse 64 bits (`printf %d 99999999999999999999x`) | tous ses chiffres | la limite de 64 bits, comme bash | `strtoimax` de bash s'arrête à la limite ; JavaScript calcule sans borne |
| Largeur de `printf` (`%-5s`) ou découpage selon un `IFS` qui contient un emoji | l'emoji compte pour deux | pour un | un emoji est un seul caractère |
| Texte d'un signal qui ne tue jamais (`CHLD`, `CONT`, `STOP`, `TSTP`, `TTIN`, `TTOU`, `URG`, `WINCH`) | « Real-time signal -17 » | « Child exited », « Continued »… (textes de glibc) | ces signaux ne tuent pas : leur texte n'est jamais affiché |
| Nom court (`comm`) d'une commande dont le premier mot contient un retour à la ligne, un retour chariot, U+2028 ou U+2029 avant un `/` | tout le mot, `/` compris | ce qui suit le dernier `/` | le `.` d'une expression régulière JavaScript s'arrête à ces caractères ; seul un maillon de tube vu par `ps` peut porter un tel nom |
| `sudo`, `su`, `id`, `ps`, `kill` et `exit` répétés dans une ligne qui les fait lire plus de 128 Mi caractères : comptes, règles de sudo, processus et arguments. C'est environ 13 400 caractères pour chacune des 10 000 commandes d'un script | ce travail n'est pas compté : jusqu'à plusieurs minutes | la ligne s'arrête : « plus de 100000 fichiers parcourus ou commandes lancées sur cette ligne ». Ce compte est à part : la limite de 100 000 de la référence n'avance pas, et une ligne qui l'a épuisée continue comme chez elle | moins de 3 secondes, au navigateur comme sur le serveur. Les comptes et les règles ne sont lus, et comptés, que s'ils ont changé : `sudo id`, `sudo -l` et `ps -u root` vont jusqu'aux 10 000 commandes même avec 1 000 comptes ou règles de plus, et jusqu'à 20 `sudo` imbriqués ; quarante s'arrêtent après environ 4 700 commandes. Dans la mission d'initiation, s'arrêtent avant : `ps aux` à partir de 50 shells ouverts, `ps -ef` de 61, `ps -u root` de 93, `ps` de 100 ; `sudo id` et `id root` si root est dans environ 460 groupes ; `sudo echo {1..218}` ; `sudo` ou `kill` avec un argument de 3 300 ou de 6 700 caractères ; une ligne qui réécrit à chaque tour, avant `sudo id`, `/etc/passwd` quand il y a 55 comptes et 55 groupes de plus (jusqu'à 1 000 comptes de plus sans leurs groupes, elle va jusqu'au bout), ou `/etc/sudoers` avec 65 règles de 47 caractères de plus |
| Longs textes, nombreux mots et chemins démesurés traités encore et encore dans une ligne : développement, découpage, accolades, motifs, messages qui citent un argument, et arguments des commandes. Ce travail partage les 128 Mi caractères de la ligne précédente | ce travail n'est pas compté : jusqu'à 46 secondes | même arrêt, « plus de 100000 fichiers parcourus ou commandes lancées sur cette ligne » ; la limite de 100 000 de la référence n'avance toujours pas | moins de 3 secondes, au navigateur comme sur le serveur. Le compte suit le temps que prend chaque travail, et un texte court ne coûte presque rien. Un script de 10 000 commandes va jusqu'au bout avec : une variable de 900 000 caractères, hors guillemets (`: $N`), affectée ou exportée ; sept groupes `{a,b}` collés, soit 128 mots par commande ; 1 400 mots tirés d'une variable (`: $L`) ; 100 000 décimales pour `printf %f`. Il s'arrête avant quand chaque commande a : plus de 1 448 mots tirés d'une variable (4 000 mots : 3 600 commandes), 300 mots d'une suite `{1..300}` (1 000 mots : 3 000 commandes) ou huit groupes `{a,b}` (7 700 commandes ; neuf : 3 800) ; un message d'erreur qui cite 450 000 caractères, ou 200 000 s'il est écrit dans un fichier (900 000 caractères : 5 000 et 2 300 commandes) ; un nom de commande de 490 000 caractères ; `${N%1*}` sur 490 000 caractères ; `type` d'un nom de 240 000 ; `echo -e` de 200 000 ; `export` seul avec 106 000 caractères exportés ; `test`, `umask` ou `printf %d` sur un nombre de 103 000 chiffres ; une adresse de `curl` de 39 000 caractères, ou de 330 champs `a&` ; une suite `{1..195}` donnée à `nmap`, `{1..250}` à `unset` ou `{1..175}` à `printf %s` |
| Lecture de scripts et travail non compté des deux lignes précédentes, l'un et l'autre dans une même ligne | sans limite | la ligne s'arrête aussi quand la part dépensée de l'un, ajoutée à celle de l'autre, dépasse 125 % : même message | chacun dure déjà plus d'une seconde ; l'un après l'autre, ils dépasseraient trois secondes |
| Maillon de tube (`echo $X \| ps -ef`) ou commande qui ouvre un shell (`sudo -ssss…`), de plus de 4 096 caractères, dans la table des processus | gardé en entier | coupé à 4 096 caractères | dix mille `ps` pourraient le recopier ; chaque shell ouvert garde sa commande |
| Numéro démesuré donné à `kill` (`kill 99999999999999999999999`) | `(1e+23)`, ou arrondi au-delà de 2^53 | les chiffres tapés, sans zéros en tête | écriture des nombres propre à JavaScript |
| Variables des shells qui attendent la fin d'un `su` ou d'un `sudo -s` | sans limite | elles partagent les 16 Mio des variables du shell courant | cent shells ouverts l'un dans l'autre garderaient autant de copies |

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
| Actions `script`, `fix-edit`, `fix-check`, `fix-reveal` | exécutées, ou retirées du journal si elles sont refusées | gardées à leur place dans le journal, sans effet |
| Commandes pas encore portées, où qu'elles soient : dans un tube, une boucle, un `$(…)`, un script, après `sudo` | exécutées | la ligne s'arrête là, même au milieu d'un script, qui n'a alors pas d'événement `script_ended` : ce qui précède reste fait et affiché, puis le refus, code 1 ; la ligne est journalisée |
| Mission dont le `/etc/passwd` ne décrit pas `recrue` | la ligne du joueur y est ajoutée au début de la partie | le fichier reste tel quel ; le joueur garde son identité habituelle |
| Missions pas encore portées, sur le serveur | jouables | 404 « Mission introuvable. » |
| Phase de correction, dans `GET /api/missions` | `fix` vaut `"a-faire"` ou `"validee"`, `maxXp` la compte | `fix` vaut `null` ou `"validee"`, `maxXp` ne la compte pas ; l'XP d'une correction déjà validée reste acquise, sans ses renforcements |
