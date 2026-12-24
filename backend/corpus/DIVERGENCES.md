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
| Travail que la référence ne compte pas : textes, mots, chemins, variables, messages, motifs, comptes, règles de sudo, processus… au-delà de 134 217 728 unités (128 Mi) pour une ligne tapée | sans limite : jusqu'à plusieurs minutes | la ligne s'arrête : « plus de 100000 fichiers parcourus ou commandes lancées sur cette ligne ». Ce compte est à part : la limite de 100 000 de la référence n'avance pas, et une ligne qui l'a épuisée continue comme chez elle. Les formes concernées sont dans « Seuils du travail non compté » | aucune ligne ne doit bloquer la page 3 secondes |
| Lecture de scripts et travail non compté des deux lignes précédentes, l'un et l'autre dans une même ligne | sans limite | la ligne s'arrête aussi quand la part dépensée de l'un, ajoutée à celle de l'autre, dépasse 125 % : même message | l'un après l'autre, ils dépasseraient 3 secondes |
| Ligne tapée au navigateur qui dure plus de 3 secondes, sur un ordinateur lent ou très occupé | va au bout, la page bloquée | annulée : « ligne annulée au bout de 3 secondes : rien de ce qu'elle a fait n'est gardé ». La partie est celle d'avant la ligne, qui n'est pas gardée ; le serveur ne la rejoue donc pas | les comptes ci-dessus l'arrêtent presque toujours avant, au même point partout ; ce filet dépend de l'horloge et ne sert que si la page allait rester bloquée. Une partie rouverte se rejoue sans lui |
| Maillon de tube (`echo $X \| ps -ef`) ou commande qui ouvre un shell (`sudo -ssss…`), de plus de 4 096 caractères, dans la table des processus | gardé en entier | coupé à 4 096 caractères | dix mille `ps` pourraient le recopier ; chaque shell ouvert garde sa commande |
| Numéro démesuré donné à `kill` (`kill 99999999999999999999999`) | `(1e+23)`, ou arrondi au-delà de 2^53 | les chiffres tapés, sans zéros en tête | écriture des nombres propre à JavaScript |
| Variables des shells qui attendent la fin d'un `su` ou d'un `sudo -s` | sans limite | elles partagent les 16 Mio des variables du shell courant | cent shells ouverts l'un dans l'autre garderaient autant de copies |

### Seuils du travail non compté

Un script lancé par une ligne peut exécuter 10 000 commandes. Le tableau donne, pour une même commande répétée jusque-là,
la première taille qui arrête la ligne plus tôt, puis le nombre de commandes faites à la plus grande taille essayée. La
référence, elle, va jusqu'aux 10 000 commandes. En dessous de ces tailles, rien ne change ; un texte court ne coûte
presque rien. Chaque travail est compté d'après la durée mesurée dans le navigateur. Une ligne arrêtée l'est le plus souvent
après 1,2 à 2,5 secondes ; après 0,5 seconde au plus tôt (un chemin fait de `/`), 2,9 au plus tard. `N` contient des zéros,
sauf mention contraire.

Le compte suit la durée, pas la longueur : d'après les mesures faites à la livraison, les formes arrêtées plus tôt duraient
environ 2 secondes ou plus avec le moteur d'avant ce compte.

| Commande répétée | S'arrête avant la fin à partir de | À la plus grande taille essayée |
|---|---|---|
| **Mots** | | |
| `: $L`, des mots tirés d'une variable | 1 448 mots | 4 000 mots : 3 600 commandes |
| `:`, `echo`, `cat`, `cd`, `id`, `type`, `which` ou `curl`, suivis de `{1..n}` | n = 300 | n = 1 000 : 3 000 |
| `ps`, `kill`, puis `kill -l`, suivis de `{1..n}` | n = 287, 287, puis 283 | n = 1 000 : 2 900, 2 900 et 2 800 |
| `[ {1..n} ]` | n = 279 | n = 1 000 : 2 800 |
| `sudo echo {1..n}`, puis `unset {1..n}` | n = 264, puis 259 | n = 1 000 : 2 800 et 2 600 |
| `export {1..n}`, puis `export a{1..n}` | n = 221, puis 216 | n = 1 000 : 2 200 et 2 100 |
| `nmap {1..n}` | n = 196 | n = 1 000 : 2 000 |
| `curl -H{1..n}:1`, `curl -HNom:{1..n}`, puis `ps -p{1..n}` | n = 202, 199, puis 157 | n = 1 000 : 2 000, 2 000 et 1 700 |
| `export $P{1..n}=1`, `unset $P{1..n}`, puis `curl -H$P{1..n}:1`, où `P` a 250 caractères | n = 34, 109, puis 140 | n = 1 000 : 240, 1 100 et 1 400 |
| `bash -c : {1..n}` | n = 548 | n = 1 000 : 5 500 |
| des groupes `{a,b}` collés | 8 groupes, soit 256 mots | 9 groupes : 3 800 |
| **Longs textes** | | |
| `: $N`, `N=$N`, `X=$N; : $X`, `X=$(echo "$N")`, `echo "$N" \| cat`, `${N#0}`, `${N%0}` | jamais | 900 000 caractères : 10 000 |
| `: $N`, un texte fait d'espaces | 189 000 caractères | 250 000 : 7 600 |
| `${N%1*}`, `${N#*1}` : un motif qui ne correspond à rien | 893 000 | 900 000 : 9 900 |
| `printf %s "$N"` | 619 000 | 900 000 : 6 900 |
| `printf "$N"` | 199 000 | 900 000 : 2 200 |
| `echo -e "$N"` | 765 000 | 900 000 : 8 500 |
| `echo -e "$N"`, un texte fait de `\n` | 61 500 | 250 000 : 2 500 |
| `printf %b "$N"` | 392 000 | 900 000 : 4 400 |
| `submit "x$N"`, un texte fini par des espaces | 52 000 | 250 000 : 2 100 |
| **Longs arguments** | | |
| `su "$N"`, `su "-$N"`, `sudo -u "$N" id`, `sudo echo "$N"`, `id "$N"`, `ps "$N"`, `env "$N"`, `unset "$N"` | jamais | 900 000 caractères : 10 000 |
| `ps -C "$N"`, `ps -p "$N"`, puis `ps -u "$N"` | 69 700, 106 000, puis 109 000 | 900 000 : 820, 1 200 et 1 200 |
| `sudo "$N"` | 589 000 | 900 000 : 6 700 |
| `kill "$N"`, `kill -l "$N"` | 382 000 | 900 000 : 4 300 |
| `type "$N"`, `which "$N"` | 380 000 | 900 000 : 4 200 |
| `[ -f "$N" ]` | 693 000 | 900 000 : 7 700 |
| `nmap "$N"` | 297 000 | 900 000 : 3 300 |
| `unset "$N"`, `export "$N"` : un long nom de variable permis | 50 900 et 50 800 | 250 000 : 2 000 |
| `export` seul | 107 000 caractères exportés | 900 000 : 1 200 |
| **Messages qui citent un argument** | | |
| `cat "$N"`, `cd "$N"`, puis `"$N"`, l'erreur jetée | 619 000 caractères, puis 489 000 | 900 000 : 6 900 et 5 400 |
| `cat "$N" 2> e` | 347 000 | 900 000 : 3 900 |
| `bash -c 'cat "$N"' 2> e` | 301 000 | 900 000 : 3 400 |
| `bash -c 'cat "$N"' "$Z" 2> e` : `N` fait de lignes `bash: `, `Z` de 4 000 caractères | 1 850 | 24 000 : 9 600 |
| **Nombres** | | |
| `umask "$N"`, `printf %d "$N"`, `printf %f "$N"`, `printf "%*d" "$N" 1`, `history "$N"` | 445 000 zéros | 900 000 : 5 000 |
| `[ "$N" -eq 1 ]` | 483 000 zéros | 900 000 : 5 400 |
| `printf %d "0x$N"` | 133 000 zéros | 900 000 : 1 500 |
| `printf %f "1e$N"`, un exposant fait de 1 | jamais | 250 000 chiffres : 10 000 |
| `printf "%${N}d" 1`, des zéros avant la largeur | 151 000 | 900 000 : 1 700 |
| `umask "$N"`, un texte fait de `+,` | 11 900 caractères | 250 000 : 480 |
| `printf %s {1..n}` | n = 259 | n = 1 000 : 2 600 |
| `printf %d {1..n}`, puis `%b` | n = 193, puis 237 | n = 1 000 : 1 900 et 2 400 |
| `printf %5.3d {1..n}`, `%f`, puis `%g` | n = 175, 159, puis 108 | n = 1 000 : 1 800, 1 600 et 1 100 |
| `printf %.0f` et des nombres à égale distance de deux valeurs représentables (`1.2345000000000000451097176e-300`) | 26 nombres | 110 : 2 300 |
| **Lettres d'option répétées** (`cat -nnn…`) | | |
| `curl -s…`, `cat -n…` | 18 600 et 20 700 lettres | 250 000 : 760 et 840 |
| `ps a…`, `ps -e…`, `ps w…` | 24 500, 45 700 et 48 600 | 250 000 : 1 100, 2 000 et 2 000 |
| `sudo -k…`, `type -a…` | 51 500 et 52 500 | 250 000 : 2 100 |
| `which -a…`, `id -g…`, `echo -e…` | 83 000, 86 000 et 103 000 | 250 000 : 3 300, 3 500 et 4 100 |
| `nmap -v…` | 199 000 | 250 000 : 7 900 |
| **Chemins faits d'un même morceau** | | |
| `cat`, `cd`, `type` ou `[ -f ]`, chemin fait de `a/` | 18 500 caractères | 200 000 : 940 |
| `cat`, chemin fait de `./`, de `../`, puis de `/` | 36 900, 54 300, puis 96 900 | 200 000 : 1 800, 2 700 et 4 800 |
| chemin d'un programme fait de `a/`, de `../`, de `./`, puis de `/` | 14 500, 38 200, 33 300, puis 83 400 | 200 000 : 910, 1 300, 1 700 et 4 200 |
| **`curl`** | | |
| adresse suivie de `$N`, puis de `#$N` | 127 000 caractères, puis 227 000 | 900 000 : 1 400 et 2 500 |
| machine `http://a$N/`, puis protocole `a$N://x` | 139 000, puis 84 200 | 900 000 : 1 500 et 950 |
| adresse faite de `a/`, de `./`, de `/`, puis de `../` | 22 200, 22 200, 60 500, puis 152 000 | 200 000 : 1 100, 1 100, 3 000 et 7 600 |
| paramètres ou `-d` faits de champs `a&` | 1 300 champs | 125 000 champs : 110 |
| paramètres faits de champs aux noms différents (`x1=1&x2=1`) | 808 champs | 1 000 : 8 100 |
| `-d "$N"`, ou `-d` fait de `a=1` répété, sans `&` | 226 000 caractères | 900 000 : 2 500 |
| `-X "$N"` | 891 000 | 900 000 : 9 900 |
| **Variables et affectations** | | |
| `env`, puis `export` | 1 470, puis 1 900 variables | 20 000 : 740, puis 960 |
| `: $(X=1)`, `bash -c :` | 5 350 | 20 000 : 2 700 |
| `X=1 \| X=1 \| X=1` | 2 680 | 20 000 : 1 400 |
| des affectations différentes devant une commande | 118 | 500 : 2 400 |
| des affectations différentes, seules | 378 | 500 : 7 600 |
| `X=` suivi de `~:` répété | 812 fois | 1 900 fois : 4 300 |
| **Fichiers et motifs** | | |
| `: /tmp/*` | 626 fichiers | 1 000 : 6 300 |
| `: /tmp/*z`, qui n'en trouve aucun | 1 620 | 9 000 : 1 800 |
| `: /tmp/*`, des fichiers cachés | 7 590 | 9 000 : 8 400 |
| `:` et un motif fait de `[`, puis de `./` | 2 590 `[`, puis 242 `./` | 3 900 : 6 700, puis 1 900 : 1 000 |
| **Comptes, règles et processus** (mission d'initiation) | | |
| `sudo id`, `sudo -l`, `ps -u root`, avec des comptes, des groupes ou des règles de plus ; 40 `sudo` imbriqués | jamais | 1 000 de plus : 10 000 |
| `ps aux`, `ps -ef`, `ps -u root`, puis `ps` | 51, 61, 94, puis 100 shells ouverts | |
| `sudo id`, `id root`, si root est dans de nombreux groupes | 459 groupes | |
| `/etc/passwd` réécrit à chaque tour, puis `sudo id` | 52 comptes et 52 groupes de plus | 100 : 5 900 commandes |
| la même ligne, sans les groupes de ces comptes | jamais | 1 000 comptes : 10 000 |
| `/etc/sudoers` réécrit à chaque tour, puis `sudo id` | 69 règles de 47 caractères de plus | 100 : 3 800 |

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
