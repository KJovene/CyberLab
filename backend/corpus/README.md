# Corpus de référence

Parties jouées par le moteur TypeScript actuel (`src/engine`, `src/missions`), avec leurs résultats exacts. Le moteur
Rust doit les reproduire à l'identique, en natif et en WebAssembly. Une différence n'est acceptée que si elle est notée,
avec sa raison, dans [DIVERGENCES.md](DIVERGENCES.md).

Ces fichiers sont générés : ne les modifie pas à la main.

| Commande (à la racine du dépôt) | Effet |
|---|---|
| `npm run corpus` | rejoue les scénarios et réécrit les dossiers `etape-*` (environ 10 secondes) |
| `npm run --silent corpus -- --state NOM` | n'écrit rien : affiche les disques à la fin d'un scénario (voir « Empreinte des disques ») |
| `npm run corpus:check` | échoue si un fichier n'est pas à jour (aussi vérifié par `npm test`) |
| `npm run corpus:fuzz` | compare les deux moteurs sur des parties tirées au sort (voir plus bas) |
| `npm run fixture:db` | refait `../fixtures/legacy.db` |

| Dossier ou fichier | Contenu | Écrit par (`tools/corpus/`) |
|---|---|---|
| `etape-1/` | mission « Premier contact », cinq commandes | `scenarios.ts`, `networkScenarios.ts`, `generated.ts` |
| `etape-2/` | mission « essai » : le shell complet, les comptes, les processus | `stage2/`, un fichier par famille de sujets |
| `etape-2-fichiers/` | opérations faites directement sur un disque, sans shell | `vfs/suites.ts` |
| `etape-2-monde/` | les deux machines du monde d'essai prêtes à jouer : disques et processus au début d'une partie | `trial/state.ts` |
| `monde-essai.json` | la mission « essai » et son monde, lus par les deux moteurs | à la main |

Ce que couvre chaque scénario est écrit à côté de lui, dans son champ `covers`.

## Format

Un fichier par scénario, décrit par le type `CorpusFile` de `tools/corpus/record.ts` :

- `startedAt` : début de la partie, départ de l'horloge simulée ;
- `steps` : pour chaque action, dans l'ordre, sa sortie (`output`), l'invite qui suit (`prompt`) et les événements
  qu'elle ajoute au journal (`events`) ;
- `final` : état de la partie, XP de cette partie seule (`xp`, 0 sans capture) et journal à sauvegarder (`actions`) ;
  à l'étape 2, aussi l'empreinte du disque de chaque machine (`disks`).

À savoir pour rejouer un fichier :

- `output` est la sortie du terminal pour une action `cmd`, l'indice pour une action `hint` (`null` s'il n'y en a plus),
  et `null` pour une action de type inconnu ou mal formée ;
- une action inconnue ou mal formée n'a aucun effet, reste à sa place dans `final.actions` et fait avancer l'horloge
  d'un pas, comme les autres (sauf `fix-edit`, même mal formée : elle ne lit jamais l'heure). Le corpus l'obtient en
  restaurant la partie depuis son journal suivi de cette action ;
- `output` d'une action `interrupt` est aussi une sortie de terminal ; celle d'un `file-write` est
  `{ "ok": true, "changed": … }` ou `{ "ok": false, "message": … }` ;
- une ligne vide ou blanche, un indice refusé, un Ctrl+C sans programme en cours, un rappel d'historique introuvable et
  un `file-write` sans changement ne vont pas dans `final.actions` et n'avancent pas l'horloge ;
- un `file-write` refusé non plus, sauf s'il a déjà créé un dossier (disque plein, par exemple) : le monde a changé, donc
  il est journalisé, avance l'horloge et émet les `file_created` de ses dossiers, malgré `"ok": false`
  (`fichier-disque-plein`) ;
- un programme interactif lit tout, même une ligne vide : elle est alors journalisée ;
- le journal garde la ligne développée (`echo a` et non `!!`), et une seule action pour plusieurs `file-write` du même
  fichier à la suite ;
- rejouer `final.actions` depuis `startedAt` redonne les mêmes événements et le même état ;
- `chunks` (dans une sortie) donne l'ordre d'affichage : les erreurs d'une commande avant sa sortie. Il est absent quand
  aucune commande n'a été exécutée par le shell : ligne blanche, erreur de syntaxe, rappel d'historique refusé, ligne
  refusée car le journal d'événements est plein, Ctrl+C, et ligne lue par un programme (mot de passe), même si elle lance
  ensuite une commande. Un rappel réussi (`!!`) ou un shell tué par un signal l'ajoutent dans tous les cas ;
- `masked: true` annonce que la prochaine saisie est un mot de passe. Sinon le champ est absent, jamais `false`. Il manque
  aussi, à tort, quand le journal plein refuse un mot de passe : l'invite reste pourtant la même
  (`revue5-journal-plein-en-saisie`).

### Page rechargée

L'action `{ "type": "recharge" }` de l'étape 2 est une action inconnue comme une autre : la partie est restaurée depuis
son journal suivi d'elle, puis continue. Elle peut tomber dans un shell ouvert, au milieu d'un mot de passe ou après une
ligne arrêtée par une limite. L'enregistreur vérifie que l'invite, les événements, les disques, les processus et les
variables sont les mêmes avant et après ; les étapes suivantes le montrent à l'autre moteur.

### Ce que montre le terminal

Il se déduit des étapes, sans être enregistré : une entrée par ligne tapée (sauf une ligne blanche à l'invite du shell)
et par Ctrl+C reçu par un programme (`^C`), avec l'invite de l'étape précédente. À l'invite d'un mot de passe
(`Password: `, `[sudo] password for …`), la ligne montrée est vide. Une sortie avec `clear` efface les entrées d'avant ;
elle n'en laisse une que si ses `chunks` ne sont pas vides. Une partie rechargée montre les lignes de son journal, donc
sans rappel d'historique.

### Très gros résultats

À l'étape 2, un texte de `output` de plus de 8 192 octets UTF-8 est remplacé par
`{ "bytes", "fnv1a32", "start", "end" }` (100 caractères au début et à la fin), et une liste `events` de plus de 200
éléments par `{ "count", "fnv1a32", "first", "last" }` (3 éléments à chaque bout). Pour comparer, appliquer la même
transformation à son propre résultat.

La même règle vaut dans `etape-2-fichiers/`, pour les textes d'un `result` et pour la liste `tree`.

L'empreinte est FNV-1a sur 32 bits, en 8 chiffres hexadécimaux : départ `0x811c9dc5`, puis pour chaque octet « ou »
exclusif et multiplication par `0x01000193`. `foobar` donne `bf9cf968`. Celle d'une liste porte sur ses éléments en JSON
sans espace, clés triées, chacun suivi d'un retour à la ligne. Le texte est en UTF-8 : les accents et les emojis y sont
tels quels, seuls `"`, `\` et les caractères de contrôle sont échappés, comme le font `JSON.stringify` et `serde_json`
(`\n`, `\u0001` en minuscules, U+007F tel quel). Par exemple, une liste dont le texte est

```
{"at":1,"text":"é\u0001🔑"}
{"at":2,"text":"a\n\"/"}
```

donne `07e3f304`. Le code de référence est `tools/corpus/{compact,json}.ts`.

### Empreinte des disques

`final.disks` donne, pour chaque machine (par adresse), la même empreinte sur tout son disque : une ligne par nœud, un
dossier avant son contenu, noms triés, chacune en JSON comme ci-dessus, avec `path`, `kind` (`file`, `dir`, `symlink`),
`ino`, `owner`, `group`, `mode` (octal, en texte), `mtimeMs`, `size` (celle de `stat`), `content` pour un fichier
seulement et `target` pour un lien seulement. `/dev/null` a un contenu vide et la taille 0. Une ligne :

```
{"content":"3\n","group":1000,"ino":27,"kind":"file","mode":"644","mtimeMs":1796736720000,"owner":1000,"path":"/home/recrue/logs/b.log","size":2}
```

Quand seule l'empreinte diffère, compare les textes :

1. `npm run --silent corpus -- --state NOM` affiche exactement les lignes hachées, après un titre `# adresse` par machine ;
2. `--steps N` (nombre entier) s'arrête après les N premières étapes : en changeant N, on trouve celle qui crée la
   différence ;
3. pour une partie « essai » de la comparaison aléatoire, garde d'abord les parties (`npm run corpus:fuzz -- --with essai
   --seed 42 --keep parties.jsonl`), puis désigne le fichier et le numéro annoncé, ici celui de « partie 12 » :
   `npm run --silent corpus -- --state parties.jsonl --run 12` ;
4. avant tout, vérifie le monde de départ : les lignes de `nodes` dans `etape-2-monde/` sont écrites de la même façon.

## Monde d'essai

`monde-essai.json` décrit la mission « essai ». La première machine est celle du joueur.

| Champ | Sens |
|---|---|
| `objectives[].done`, `paths[].achieved` | vrai si le journal contient un événement qui a au moins ces champs, avec ces valeurs |
| `files`, `cron` | un texte est donné tel quel, ou en liste de lignes terminées chacune par un retour à la ligne |
| `links` | liens symboliques : chemin → cible |
| `attributes` | appliqués après les fichiers et les liens, sans suivre un lien : `owner` et `group` en numéros, `mode` en octal |
| `modifiedSecondsAgo`, `startedSecondsAgo` | secondes avant le début de la partie ; sans la première, un fichier date du début |
| `accounts` | mot de passe vide : compte verrouillé ; les numéros absents sont attribués à partir de 1000 |
| `processes[].respawn` | `true` : toujours relancé ; `{ "cron": texte }` : tant qu'une tâche de cron lance ce texte |
| `watches[].test` | le contenu contient (`contains`), est exactement (`equals`) ou n'est pas (`differs`) ce texte |
| `watches[].script`, `watches[].absent` | nom du test de ce qu'un script a écrit ; la disparition du fichier compte aussi |
| `services` | comme dans la comparaison aléatoire de l'étape 1 (`tools/corpus/trial/services.ts`) |

Construction du disque d'une machine, dans cet ordre :

1. `/tmp` (1777), `/dev`, `/dev/null` (666), présents sur chaque machine ;
2. `directories`, puis `files`, puis `links`, puis `attributes`, chacun dans l'ordre du fichier JSON. Cet ordre décide des
   numéros de nœuds : une table triée par clé en donnerait d'autres ;
3. les dossiers parents absents sont créés au passage. Par défaut tout est à root:root, 644 pour un fichier, 755 pour un
   dossier et 777 pour un lien, à la date du début ;
4. la préparation habituelle : fichiers de comptes, sudoers et `/root` s'ils manquent, `/root` en 700, dossiers de
   `/home` remis à leur propriétaire en 750, crontabs de `cron`.

Un compte sans `uid` prend le premier numéro libre à partir de 1000 (ceux déjà imposés, groupes compris, sont pris). Par
défaut, `gid` vaut `uid`, `home` est `/home/<nom>` (`/root` pour root) et `shell` `/bin/bash`. Le compte `recrue` n'est pas
dans le fichier : le moteur l'ajoute en dernier à la machine du joueur, avec le numéro 1000 et le groupe `sudo`.

`etape-2-monde/` montre le résultat au début d'une partie commencée le 8 décembre 2026 à 13:32:00 UTC :

- `nodes` : le disque, une ligne par nœud, comme pour les empreintes ;
- `processes` : la table entière, par numéro croissant : noyau, démons, services, processus déclarés, puis le terminal
  (`qterminal`) et le shell du joueur, ouverts sur sa machine seulement. Chaque processus a les champs de
  `monde-essai.json`, sauf que `startedAtMs` (millisecondes depuis 1970) remplace la date de départ. Un champ sans valeur
  est absent, jamais `null` ;
- `nextPid` : le prochain numéro attribué.

Les mots de passe, comptes et adresses sont fictifs. Aucune commande de l'étape 2 ne
supprime un fichier : `absent` attend l'étape 3.

## Opérations sur les fichiers

Un fichier de `etape-2-fichiers/` part d'un disque neuf, avec `/tmp` (1777) et `/dev/null`, créés à `startedAtMs`.

- `operations` : dans l'ordre, l'opération (`name`), ses arguments, qui la fait (`who`, décrit dans `users`), quand
  (`atMs`), puis son résultat (`result`, `null` s'il n'y en a pas) ou son erreur (`error`, code du noyau) ;
- `tree` : tous les nœuds à la fin, un dossier avant son contenu, noms triés ; forme courte au-delà de 200 ;
- les droits sont en octal (`"644"`) ; sans `mode`, 644 pour un fichier et 755 pour un dossier ;
- un texte démesuré s'écrit `{ "prefix", "repeat", "times" }` ;
- `mkdirp` crée tout un chemin : `mode` pour le dernier dossier, `parentMode` pour les autres ;
- `walkSteps` donne le nombre de composants de chemin parcourus par l'opération précédente, pour le travail d'une ligne.
  Les suites tirées au sort ne le demandent pas après `ELOOP` (plus de 40 liens), où les moteurs peuvent compter
  autrement. Il en va de même à travers un lien vers `.` ou `..`, une différence déjà acceptée.

## Comparaison

Deux résultats sont égaux s'ils ont la même **valeur JSON**, jamais le même texte : les nombres se comparent comme des
`f64` (`1e21` et `1e+21`, `1` et `1.0` sont égaux), l'ordre des clés ne compte pas, l'écriture des caractères non plus
(`\u00e9` et `é`). L'ordre des listes compte, et le contenu des chaînes doit être identique au caractère près.

## Actions inconnues

`action-inconnue-json` rassemble des valeurs à conserver sans perte : entiers jusqu'à 2^53-1, décimaux, grand exposant,
imbrications, caractères de contrôle, clé vide, clé `__proto__`.

Refusées par le serveur, 400 (`RunActionsSchema`), donc absentes de ces scénarios :

- une action qui n'est pas un objet (nombre, texte, liste, `null`) ;
- un objet sans `type`, ou dont le `type` n'est pas un texte de 1 à 64 caractères ;
- une action inconnue de plus de 2 048 octets en JSON ;
- un type connu mal formé (`{"type":"cmd","line":42}`). Une sauvegarde déjà en base qui en contient reste lisible :
  c'est ce que couvre `action-mal-formee`.

Le serveur actuel accepte une clé `__proto__` au premier niveau d'une action, mais la retire en l'enregistrant ; le
moteur, et donc le corpus, la garde.

## Portée de l'étape 1

Mission « Premier contact », commandes `cat`, `nmap`, `curl`, `submit`, `hint`, et noms de commande inconnus. Syntaxe :
mots séparés par des espaces ou des tabulations, guillemets simples et doubles, échappements. Un guillemet jamais
fermé donne l'erreur de bash.

Le moteur Rust refuse tout le reste avec « (CyberLab) pas encore porté : … », jamais avec un résultat approché :

| Forme | Exemples |
|---|---|
| tubes, listes, tâches de fond, sous-shells | `\|`, `\|\|`, `\|&`, `;`, `;;`, `&`, `&&`, `(`, `)` |
| redirections | `>`, `>>`, `<`, `2>`, `&>`, `<<`, `<<<` |
| variables et substitutions, même entre guillemets doubles | `$X`, `${X}`, `$?`, `$(…)`, `$((…))`, `` `…` `` |
| guillemets spéciaux | `$'…'`, `$"…"` |
| motifs non protégés | `*`, `?`, `[`, `]` (aussi dans une adresse : `curl http://10.10.0.10/?a=1`) |
| accolades à développer | `{a,b}`, `{1..5}` (mais `CYBERLAB{flag}` est un mot ordinaire) |
| `~` en tête d'un mot, même protégé | `~/mission.txt`, `'~'` |
| commentaires | `#` en début de mot |
| affectations en tête de ligne | `A=1`, `A=1 cat` |
| retours à la ligne | dans la ligne, dans des guillemets, ou après une barre oblique inverse |
| historique, même entre guillemets doubles | `!!`, `!n`, `!texte`, `^a^b` en début de ligne |
| commandes existantes pas encore portées, mots-clés du shell, commandes données par leur chemin | `ls`, `man`, `for`, `/usr/bin/cat` |

Un `!` reste un simple caractère entre guillemets simples, après une barre oblique inverse, en fin de ligne, devant un
blanc ou `=`, et devant le `"` qui ferme des guillemets doubles. `tools/corpus/record.test.ts`
vérifie qu'aucun scénario n'utilise une forme de ce tableau.

## Portée de l'étape 2

Toute la syntaxe du shell simulé, avec ces commandes : celles de l'étape 1, `true`, `false`, `:`, `cd`, `pwd`, `export`,
`unset`, `env`, `set`, `test`, `[`, `echo`, `printf`, `umask`, `history`, `type`, `which`, `clear`, `id`, `whoami`,
`bash`, `sh`, `source`, `.`, `exit`, `su`, `sudo`, `ps`, `kill`. La liste est dans `tools/corpus/ported.ts`.

`limite-travail-de-la-ligne` fixe le moment exact où une ligne s'arrête faute de travail. `DIVERGENCES.md` permet de le
déplacer un peu, mais ce scénario demande le compte exact, atteignable en comptant comme la référence (événements gardés,
composants de chemin par 64, un script lu : 1 plus sa longueur divisée par 256). Un compte différent est à justifier.
Les scénarios de `tools/corpus/stage2/lineWork.ts` font de même pour `su`, `sudo`, `exit`, `ps` et `kill` répétés
10 000 fois avec vingt comptes de plus, et `limite-travail-epuise` pour ce qu'ils font une fois le travail épuisé.
`limite-texte-sudo` atteint à travers `sudo` l'autre arrêt, « trop de texte traité sur cette ligne » : il dépend du nombre
de fois où la référence relit `/etc/passwd`, `/etc/group` et les règles. Le moteur Rust ne les relit que s'ils ont changé,
mais compte les mêmes chemins. `limite-texte-entree` atteint ce même arrêt avec `< fichier`, dont la référence parcourt le
chemin une fois de plus que celui d'un argument. `sudo-regles-changees-en-ligne` vérifie qu'un changement au milieu d'une
ligne est vu aussitôt, et `sudo-groupes-du-shell` que les règles gardées pour un shell ne servent pas à un autre du même
utilisateur, ouvert avec d'autres groupes.

`tools/corpus/stage2/stage2.test.ts` refuse un scénario où le nom d'une autre commande apparaît, même comme simple
argument, dans une ligne, un script ou une règle de sudo. Deux limites n'ont pas de scénario, faute de place :
l'expiration de `sudo` (900 actions) et le journal des fichiers plein (1 Mo).

## Comparaison aléatoire

Le corpus ne couvre que ce qu'on a pensé à écrire. `npm run corpus:fuzz` fait jouer au moteur TypeScript des parties
tirées au sort, les rejoue avec le moteur Rust et montre les premières différences (code de sortie 1). À lancer après un
portage ; les suites de tests ne le lancent pas. Il faut environ 30 secondes, plus la compilation.

```bash
npm run corpus:fuzz                              # graine 1, 5 000 parties
npm run corpus:fuzz -- --seed 42 --runs 20000
npm run corpus:fuzz -- --keep parties.jsonl      # garde les parties jouées
npm run corpus:fuzz -- --with essai,fichiers     # ajoute les parties de l'étape 2 (voir plus bas)
npm run corpus:fuzz -- --record-only             # ne lance que le moteur TypeScript
```

La même graine redonne les mêmes parties. Une ligne que le moteur Rust refuse (« pas encore porté ») arrête la
comparaison de sa partie, sans être une différence ; le bilan compte ces refus par sorte, avec un exemple : vérifie
qu'aucun ne porte sur une syntaxe déjà portée.

Pour comparer une nouvelle commande : un fichier dans `tools/corpus/fuzz/lines/` et une ligne dans `lines/index.ts`. Les
fichiers et les services du monde d'essai de l'étape 1 sont décrits dans `tools/corpus/fuzz/world.ts`, pour les deux
moteurs. Une différence trouvée puis corrigée mérite un scénario du corpus ou un test.

`--with` ajoute deux sortes de parties, une sur deux, que `examples/fuzz.rs` ne sait pas encore lire (il s'arrête à la
première). Leur ligne a un champ `kind`, absent des autres :

- `"essai"` : `name`, `startedAtMs`, `steps` et `final` (avec `disks`), dans le monde de `monde-essai.json` ;
- `"fichiers"` : une suite au format de `etape-2-fichiers/`.

Leurs textes ne sont jamais en forme courte, sauf ceux des opérations de fichiers. Une fois les deux sortes lues,
ajoute-les à la valeur par défaut de `--with` dans `tools/corpus/fuzz/main.ts`.

## Base d'essai `../fixtures/legacy.db`

Base SQLite créée par l'application actuelle, avec ses migrations et ses empreintes de mot de passe. Elle est en lecture
seule : un test travaille toujours sur une copie. Elle n'est refaite (`npm run fixture:db`) que si le schéma de la base
actuelle change : chaque génération donne d'autres identifiants, sels et jetons, donc un fichier différent.
Les comptes sont fictifs ; leurs mots de passe sont dans `tools/corpus/fixtureDb.ts`.

- Alice : « Premier contact » réussie une première fois avec un indice (progression de 90 XP), puis recommencée, à 3
  objectifs sur 5.
- Zoé : partie en cours contenant une action de type inconnu. Son mot de passe exige la normalisation NFKC.
