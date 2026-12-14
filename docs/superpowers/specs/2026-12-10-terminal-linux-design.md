# CyberLab — Terminal Linux complet et parcours « Bases Linux »

Projet 1 sur 3 de la demande du 10 déc. 2026 : « beaucoup de missions par thématiques, des missions
centrées sur un outil, filtrables, et le terminal Linux utilisé au maximum de ses capacités ».

1. **Terminal Linux complet** + un parcours de missions « Bases Linux » qui l'enseigne (ce document).
2. Catalogue : parcours, filtres (thème, outil, difficulté, statut), recherche.
3. Missions par thème (web, réseau…) et par outil (nmap, curl…), par lots.

Décidé par l'utilisateur : cet ordre ; l'approche A ci-dessous ; **toutes les missions sont accessibles
sans en réussir d'autres** (plus aucun verrou).

## Pourquoi

L'utilisateur débute en cybersécurité et veut s'entraîner sans machine virtuelle. Le terminal actuel ne
connaît qu'une vingtaine de commandes, un tube et une redirection : impossible d'apprendre le travail
réel d'un pentesteur ou d'un administrateur (chercher dans des fichiers, enchaîner des filtres, lire des
droits, automatiser une boucle). Ce projet donne un shell assez complet pour que les missions des projets
2 et 3 s'appuient dessus, et un parcours qui l'enseigne pas à pas.

## Objectifs

- Un shell crédible : la plupart des lignes qu'on taperait sur une vraie machine Linux (Kali, Debian)
  fonctionnent et affichent ce qu'afficherait le vrai outil.
- Des droits Unix réels sur les fichiers (propriétaire, groupe, rwx, bits spéciaux) et des comptes.
- Un parcours « Bases Linux » de 6 missions, ouvertes à tous, qui couvre ces capacités.
- Tout reste déterministe et rejouable par le serveur, borné en temps et en mémoire, rapide sur téléphone.

## Non-objectifs

- Ni vrai Linux, ni émulation de processeur, ni exécution de binaires.
- Ni langage bash complet : pas de `if`/`case`/fonctions/`while`, pas de tâches de fond (`&`, `jobs`),
  pas d'éditeur plein écran (`vim`, `nano`), pas de pagination interactive.
- Pas de nouveaux outils d'attaque dans ce projet (projet 3).

## Anti-objectifs (ce qui en ferait un échec même si « ça marche »)

- Une sortie inventée ou approximative présentée comme celle du vrai outil. Une option non prise en
  charge affiche toujours le message « (CyberLab) option non simulée », jamais un faux résultat.
- Une partie qui ne se rejoue plus à l'identique sur le serveur, ou une ligne qui bloque le navigateur.
- Des missions existantes cassées (leurs solutions et leurs tests restent verts).

## Approches envisagées

- **A. Étendre le terminal simulé (choisie).** Commandes et fonctions du shell écrites en TypeScript dans
  le moteur, sortie fidèle aux vrais outils. Garde le rejeu serveur, la légèreté mobile et l'intégration
  aux missions ; `awk` et `sed` ne couvrent que les usages courants.
- B. Vrai Linux émulé dans le navigateur (v86) : 30 à 100 Mo, lent sur mobile, plus de vérification par le
  serveur, cibles simulées à refaire dans la machine. Écartée.
- C. Outils texte réels en WebAssembly (BusyBox) sur nos fichiers : pont fragile entre systèmes de
  fichiers, binaire à rejouer côté serveur, gain limité aux outils texte. Écartée.

## Conception

### Langage du shell

Ajouté au parseur et à la session (`src/engine/shell/`) :

- Séparateurs `;`, `&&`, `||` (selon le code de sortie), tubes `|` sur toute la ligne.
- Redirections : `>`, `>>`, `<`, `2>`, `2>>`, `2>&1`, `&>` ; `/dev/null` (lecture vide, écriture perdue).
- Variables : `NOM=valeur`, `$NOM`, `${NOM}`, `$?`, `export`, `unset`, `env` ; variables d'environnement
  initiales réalistes (`HOME`, `USER`, `PWD`, `OLDPWD`, `PATH`, `SHELL`, `HOSTNAME`). `cd -`.
- Substitution de commande `$(…)` (et `` `…` ``), imbrication bornée.
- Motifs de fichiers `*`, `?`, `[…]` (aucune correspondance : le motif reste tel quel, comme bash) ;
  accolades `{a,b}` et `{1..5}`.
- Guillemets : simples (rien n'est développé), doubles (variables et substitutions développées).
- Boucle `for X in …; do …; done` sur une ligne (et dans les scripts), bornée.
- Scripts : `bash script.sh`, `sh script.sh`, `./script.sh` (bit d'exécution requis, `#!` lu), `source`.
  Arguments `$1`…`$9`, `$#`, `$@`.
- `test` / `[ … ]` (fichiers, chaînes, entiers), `true`, `false`, `echo -e/-n`, `printf`.
- Historique `!!` et `!n` ; `alias` non simulé.

Bornes (rejeu serveur et navigateur) : itérations de boucles, profondeur de substitution et de scripts,
taille des sorties, travail total par ligne ; au-delà, un message clair et un code de sortie non nul.

### Fichiers, comptes et droits

Le système de fichiers virtuel (`src/engine/world/vfs.ts`) gagne pour chaque nœud : propriétaire, groupe,
mode (rwx pour u/g/o + setuid, setgid, sticky), date de modification (horloge du monde, déterministe),
et les liens symboliques (`ln -s`).

- Comptes et groupes de chaque machine décrits par `/etc/passwd`, `/etc/group` et `/etc/shadow`
  (généré depuis les comptes existants ; lisible par root seulement).
- Vérification des droits à chaque lecture, écriture, exécution, entrée dans un dossier, avec les messages
  exacts de bash et des outils (`Permission denied`) ; root passe outre, comme sur Linux.
- `chmod` (octal et symbolique), `chown`, `chgrp`, `umask`, `id`, `groups`, `whoami`, `su` (mot de passe),
  `sudo` et `sudo -l` (règles lues dans `/etc/sudoers`, y compris `NOPASSWD`), `stat`, `ls -l` complet.
- Les missions existantes reçoivent des propriétaires et droits par défaut cohérents (fichiers de
  l'utilisateur à lui, système à root) sans changer leurs solutions.

### Commandes ajoutées ou complétées

- Fichiers : `mkdir -p`, `touch`, `rm -r/-f`, `rmdir`, `cp -r`, `mv`, `ln -s`, `find` (`-name`, `-iname`,
  `-type`, `-user`, `-group`, `-perm`, `-size`, `-newer`, `-mtime`, `-maxdepth`, `-mindepth`, `-empty`,
  `-exec … {} \;`, `-print`, opérateurs `!`, `-o`), `file`, `stat`, `du -sh`, `df -h`, `tree`, `realpath`,
  `basename`, `dirname`, `less`/`more` (affichent tout, sans pagination, avec une note).
- Texte : `cat -n`, `head`/`tail -n/-c`, `grep` complété (`-r`, `-l`, `-c`, `-v`, `-o`, `-E`, `-i`, `-n`,
  `-w`, `-A/-B/-C`, `--include`), `wc`, `sort` (`-n`, `-r`, `-u`, `-k`, `-t`, `-h`), `uniq` (`-c`, `-d`,
  `-u`), `cut` (`-d`, `-f`, `-c`), `tr` (ensembles, `-d`, `-s`), `sed` (`s///` avec drapeaux, `-n`, `p`,
  `d`, adresses de lignes et motifs, `-E`, `-i`), `awk` (`-F`, motifs, `$n`, `NR`, `NF`, `BEGIN`/`END`,
  conditions, arithmétique, `printf`, tableaux associatifs, `length`/`substr`/`tolower`/`toupper`/`split`),
  `xargs` (`-n`, `-I`), `tee`, `diff` (`-u`), `rev`, `nl`, `column -t`, `seq`, `strings`, `xxd`,
  `md5sum`/`sha1sum`/`sha256sum`, `date` (horloge du monde).
- Système : `ps aux`/`ps -ef` et `kill` sur une table de processus simulée par machine (déclarée par la
  mission), `uname -a`, `hostname`, `uptime`, `ss -tlnp`/`netstat -tlnp` (services de la machine),
  `ip a`/`ifconfig`, `crontab -l` (et `/etc/crontab` en fichier), `systemctl status <service>`,
  `journalctl` non simulé (journaux en fichiers sous `/var/log`), `which`, `type`.
- Aide : une page `man` en français pour chaque commande ; `help` regroupe par famille ; complétion avec
  Tab de toutes les commandes, chemins et variables.

### Événements et missions

- Nouveaux événements du moteur pour valider les objectifs sans lire le texte des commandes : fichier
  créé/modifié/supprimé, droits changés, utilisateur changé (`su`/`sudo`), processus arrêté, script
  exécuté, contenu lu (déjà existant).
- **Plus de verrous** : le champ `requires` disparaît ; toutes les missions sont ouvertes ; « Mission
  suivante » propose simplement la suivante dans l'ordre. Les règles d'XP ne changent pas.

### Parcours « Bases Linux » (6 missions, difficulté 1 à 2, ouvertes)

Scénarios d'administration et d'enquête, sans attaque, chacun avec plusieurs chemins, guide, indices,
débrief et une phase de correction quand elle a du sens :

1. Se repérer : navigation, fichiers cachés, chemins, `find`, lire de l'aide (`man`).
2. Chercher dans les journaux : `grep`, tubes, `sort | uniq -c | sort -n`, `cut`, `awk` (ex. retrouver
   l'adresse qui a déclenché le plus d'erreurs de connexion).
3. Droits et comptes : lire `ls -l`, corriger des droits trop ouverts (`chmod`, `chown`), groupes, `sudo -l`
   (correction : refermer un fichier de secrets lisible par tous).
4. Processus et services : `ps`, `ss`, `kill`, `systemctl status`, une tâche `cron` qui tourne en boucle.
5. Transformer des données : `sed`, `tr`, `awk`, `xargs`, `sha256sum` (ex. vérifier l'intégrité de
   fichiers téléchargés, extraire des champs d'un export).
6. Automatiser : variables, `$(…)`, boucle `for`, script exécutable (ex. vérifier une liste de machines
   avec `ping` et sauver le résultat).

### Décisions prises après relecture (choix de Claude, modifiables)

- **Horloge** : une horloge simulée commune au navigateur et au serveur. Elle part de la date de création
  de la partie (enregistrée avec la partie) et avance d'un pas fixe à chaque action. Les dates affichées
  (`ls -l`, `date`, nmap, en-tête HTTP) restent réalistes, et tout ce qui dépend du temps (`find -mtime`,
  `touch log-$(date +%s)`) se rejoue à l'identique.
- **Réussite d'une mission sans attaque** : chaque mission garde un flag à valider avec `submit`. Dans
  le parcours « Bases Linux », le flag est la réponse trouvée (une adresse, un nom, un total) ou une valeur
  que le monde révèle une fois le travail fait (par exemple un service de supervision qui l'affiche quand
  les droits sont corrigés). Un seul modèle de réussite, d'XP et de chemins pour toutes les missions.
- **Correction** : les missions « Bases Linux » n'ont pas de phase de correction (le travail
  d'administration est déjà la mission). La règle « chaque mission a une correction » devient « chaque
  mission d'attaque a une correction ».
- **Parties en cours enregistrées avant la mise à jour** : les missions terminées gardent leur XP et leurs
  chemins (enregistrés à part). Une partie en cours dont une ligne, refusée autrefois (`a; b`, `$HOME`),
  s'exécute désormais peut se rejouer différemment ; accepté (deux comptes en production). Les parties
  d'exemple des tests existants doivent donner le même résultat.
- **Droits et services simulés** : dans ce projet, les droits s'appliquent aux commandes du shell. Les
  services (FTP, SSH, web) gardent leur logique actuelle ; les fichiers des missions existantes reçoivent
  des droits cohérents avec ce que ces services font déjà.
- **Écrire un script (choix de l'utilisateur : onglet Code)** : les fichiers de l'onglet Code d'une mission
  deviennent de vrais fichiers du terminal, sous `~/scripts/` sur la machine du joueur : `ls`, `cat`,
  `chmod +x`, `./script.sh`, `bash script.sh` les voient, et le serveur les rejoue. Chaque enregistrement
  est une action de la partie (nouveau type, borné en taille comme les autres). L'onglet Code gagne le
  langage bash : coloration, autocomplétion des commandes du terminal, barre de symboles adaptée
  (`|`, `$`, `>`, `&`, `;`, `"`, `#`). La bibliothèque de scripts de l'Atelier (Python/JS) reste
  inchangée ; seuls les scripts bash d'une mission vivent dans son monde.
- **Commandes interactives dans une ligne composée** (`su`, `sudo` avec mot de passe, `ssh`, `ftp` dans
  `;`, `&&`, une boucle ou un script) : refusées avec un message « (CyberLab) … tape-la seule sur sa
  ligne ». `sudo` sans mot de passe (`NOPASSWD`) fonctionne partout.

## Contraintes

- Moteur pur et déterministe (`src/engine/` n'importe ni React, ni Next, ni le serveur) ; horloge
  injectée ; pas de `Math.random`.
- Progression validée sur les événements du monde simulé, jamais sur le texte exact des commandes.
- Rejeu serveur dans son budget actuel (3 s) : les nouvelles commandes respectent `checkBudget`.
- Sorties en anglais, fidèles aux vrais outils (GNU coreutils, bash 5, procps, iproute2) ; interface et
  aide en français, tutoiement.
- Mobile : la barre de symboles gagne les caractères utiles au shell (`|`, `&`, `;`, `$`, `>`, `*`, `~`).
- Les sauvegardes de parties existantes se rejouent à l'identique (tests de non-régression).

## Laissé à la conception détaillée (plan)

- Découpage du travail en tâches et ordre (parseur et expansion d'abord, puis droits, puis commandes par
  famille, puis missions).
- Le sous-ensemble exact de `awk` et `sed`, la table des messages d'erreur, la valeur des bornes.
- Contenu détaillé, chemins et corrections des 6 missions.

## Limites connues

- Parties en cours enregistrées avant la mise à jour : en plus des lignes autrefois refusées, deux
  comportements suivent désormais bash et peuvent changer leur rejeu : une redirection de sortie qui
  échoue (`> dossier/inexistant/f`) n'exécute plus la commande, et `cat f > f` vide le fichier avant
  lecture.
- `sed`, `awk`, `xargs` (Task 7) : sous-ensembles courants (`man sed`, `man awk`, `man xargs`) ; le reste
  refuse avec un message « non simulé », jamais un no-op. Ni `sed` ni `awk` n'écrivent de fichier hors
  de `sed -i` (`w`, `s///w`, `print > f` refusés) ni ne lancent de commande (`e`, `system()`, `getline`
  refusés) ; pas de fonctions définies dans `awk`. Bornes : 1 000 commandes par script `sed`, espace de
  travail de 1 Mio ; `awk` : 1 000 000 instructions par appel, chaînes de 1 Mio, 100 000 éléments de
  tableaux ; `xargs` : 8 commandes imbriquées (avec `find -exec`), ligne construite de 128 Kio. Écarts
  assumés : sans `-n`, `xargs` lance des lots d'au plus 64 arguments (les commandes simulées refusent
  davantage de fichiers) ; `awk` compte les caractères en unités UTF-16 partout (`length`, `substr`,
  `index`, `FS` vide, `split` vide : un émoji compte pour deux). Les nombres à virgule de `printf`
  (bash et `awk`) sont mis en forme au chiffre près comme la glibc, à partir d'un double (bash utilise un
  `long double` : au-delà de 17 chiffres significatifs, ses chiffres peuvent différer).
