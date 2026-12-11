# CyberLab — Plan 7 : terminal Linux complet et parcours « Bases Linux »

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Faire du terminal simulé un shell Linux crédible (langage, droits, ~60 commandes, scripts écrits dans l'onglet Code) et l'enseigner par un parcours de 6 missions « Bases Linux », toutes les missions étant ouvertes sans verrou.

**Architecture:** Tout se passe dans le moteur pur (`src/engine/`) : un nouveau parseur produit un arbre (listes `;`/`&&`/`||`, tubes, redirections, boucles `for`) exécuté par la session après expansion (variables, `$(…)`, motifs, accolades). Le système de fichiers virtuel porte propriétaire/groupe/mode/date et vérifie les droits de l'utilisateur courant. Une horloge simulée, partie de `startedAt` de la partie, rend tout ce qui dépend du temps rejouable par le serveur. Les scripts bash de l'onglet Code entrent dans le monde par une nouvelle action `file-write`.

**Tech Stack:** TypeScript strict, Vitest, Playwright, Next.js 16.5 (UI seulement), CodeMirror 6 (`@codemirror/legacy-modes` pour le shell).

**Spec:** `docs/superpowers/specs/2026-12-10-terminal-linux-design.md` (approuvée). Conventions du dépôt : `AGENTS.md`, `.superpowers/sdd/_shared/implementer-contract.md`.

## Global Constraints

- Moteur pur et déterministe : `src/engine/` n'importe ni React, ni Next, ni `src/components`, `src/app`, `src/missions`, `src/lib`, `src/server` ; horloge injectée ; pas de `Math.random`.
- Progression validée sur les événements du monde simulé, jamais sur le texte des commandes.
- Rejeu serveur dans son budget (3 s, `ReplayBudgetError`) : toute boucle d'une commande ou du shell consulte `shouldStop` / `checkBudget`.
- Sorties en anglais, fidèles à GNU coreutils / bash 5 / procps / iproute2 ; option ou forme non prise en charge → message « (CyberLab) … non simulé(e) », jamais un faux résultat.
- Interface, `man`, `help`, guides en français, tutoiement.
- Mobile : cibles ≥ 44 px, champs ≥ 16 px, l'écran de mission ne défile jamais en entier.
- Les solutions et tests des 3 missions existantes restent verts ; les services simulés (HTTP, SSH, FTP) gardent leur logique.
- Toutes les missions sont ouvertes : plus de `requires`, plus de verrou.
- Pas de nouvel outil d'attaque (P5-R11 toujours en vigueur). Si un contrôle de sécurité automatique interrompt une génération : s'arrêter et signaler BLOCKED, ne jamais reformuler pour contourner.
- Dépôt public : aucun secret.

## Review Focus

1. Une ligne mal formée ou hostile (guillemet non fermé, `$(` imbriqué 50 fois, `{1..999999}`, `for` sur 10⁶ éléments, motif `/**/*`) : message d'erreur bash ou borne CyberLab, jamais de blocage du navigateur ni dépassement du budget serveur — Task 1 et 2.
2. Une partie enregistrée avant ce plan (lignes `cmd` simples, missions 0 à 2) : se rejoue avec le même résultat (objectifs, chemins, flag, XP) — Task 3.
3. Un fichier sans droit de lecture lu par un détour (`grep -r`, `find -exec cat`, `cp`, `<`, `source`, tube) : `Permission denied` partout, aucun contenu ne fuit — Task 4 et 5.
4. Un script qui s'appelle lui-même ou une boucle infinie (`./a.sh` dans `a.sh`) : profondeur bornée, message clair — Task 10.
5. Sur téléphone, taper `|`, `$`, `>`, `&`, `~` dans le terminal sans quitter le clavier — Task 11.

---

### Task 1 : Parseur et exécuteur du shell (listes, tubes, redirections)

**Files:**
- Create: `src/engine/shell/ast.ts`, `src/engine/shell/lexer.ts`, `src/engine/shell/executor.ts` (+ tests)
- Modify: `src/engine/shell/parser.ts` (remplacé par l'AST ; `parseLine` gardé comme façade si d'autres modules l'utilisent), `src/engine/shell/session.ts`, `src/components/mission/scriptCommand.ts` (adapter à la nouvelle façade)

**Interfaces:**
- Produces: `type Script = { kind: "list"; items: { op: ";" | "&&" | "||" | null; pipeline: Pipeline }[] }` ; `type Pipeline = { commands: SimpleCommand[] }` ; `type SimpleCommand = { assignments: Word[]; words: Word[]; redirects: Redirect[] } | ForLoop` ; `type Redirect = { fd: 0 | 1 | 2 | "&"; op: ">" | ">>" | "<" | ">&"; target: Word }` ; `type Word` = suite de segments (littéral, guillemets simples, guillemets doubles, `$var`, `${var}`, `$(…)`, `` `…` ``) conservant l'information de guillemets pour l'expansion (Task 2). `parseScript(text: string): { ok: true; script: Script } | { ok: false; error: string }`.
- Produces: `ShellSession.runScript(script: Script, io: { stdin: string }): ExecOutput` utilisé par `execute(line)` et plus tard par `bash file` (Task 10).
- Produces: fichiers spéciaux `/dev/null` (lecture vide, écriture perdue) gérés par l'exécuteur, pas par le VFS.

- [ ] **Step 1: Tests du parseur** (`lexer.test.ts`, `ast.test.ts`) : `a; b && c || d` → 3 opérateurs dans l'ordre ; `cat x | grep y > out 2>&1` → 2 commandes, redirections `>` puis `2>&1` ; `echo "a b" 'c d' e\ f` → 3 mots ; `echo "x` → erreur `bash: unexpected EOF while looking for matching \`"'` ; `| a` → `bash: syntax error near unexpected token \`|'` ; `a &` → message « (CyberLab) les tâches de fond (&) ne sont pas simulées » ; `cat < in`, `cmd &> all`, `cmd 2>> err`.
- [ ] **Step 2: Tests de l'exécuteur** (`executor.test.ts`, sur un monde de test) : `false && echo non; echo oui` → `oui` ; `false || echo secours` → `secours` ; `echo a > /dev/null; echo b` → `b` ; `ls inexistant 2>&1 | grep -c cannot` → `1` ; `echo x >> f; echo y >> f; cat f` → `x\ny` ; `cat < f` ; code de sortie de la ligne = celui de la dernière commande exécutée ; `ssh …` ou `su` (Task 4) dans une ligne composée → refus « (CyberLab) tape « ssh » seule sur sa ligne » (même règle pour toute commande qui ouvrirait un mode interactif).
- [ ] **Step 3: Implémenter** lexer → AST → exécuteur ; `execute(line)` passe par `parseScript` + `runScript` ; les modes interactifs ne s'ouvrent que pour une liste d'un seul élément, sans tube ni redirection (comme aujourd'hui).
- [ ] **Step 4: Non-régression** : `npm test` complet vert (missions, rejeux, ssh/ftp/nc), puis `npm run typecheck`, `npm run lint`.
- [ ] **Step 5: Commit** `feat(shell): listes, tubes et redirections complètes`.

### Task 2 : Expansions, variables, boucles et commandes internes

**Files:**
- Create: `src/engine/shell/expand.ts`, `src/engine/shell/glob.ts`, `src/engine/commands/builtins.ts` (+ tests)
- Modify: `src/engine/shell/session.ts` (environnement par hôte/session), `src/engine/shell/executor.ts`, `src/engine/shell/complete.ts` (complétion des `$VAR`), `src/engine/commands/registry.ts`

**Interfaces:**
- Consumes: AST de Task 1.
- Produces: `ShellSession.env: Map<string, string>` par cadre d'hôte (initialisé : `HOME`, `USER`, `LOGNAME`, `PWD`, `OLDPWD`, `PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`, `SHELL=/bin/bash`, `HOSTNAME`, `TERM=xterm-256color`, `LANG=C.UTF-8`) ; `ShellSession.lastStatus: number` (`$?`).
- Produces: `expandWords(words: Word[], ctx: ExpandContext): string[]` — ordre bash : accolades, tilde, paramètres, substitution de commande, découpage en mots (hors guillemets), motifs de chemins, suppression des guillemets.
- Produces: commandes internes (exécutées par la session, pas par un sous-processus) : `cd` (avec `cd -`), `export`, `unset`, `env`, `set` non simulé, `true`, `false`, `test`/`[`, `echo` (`-n`, `-e`), `printf`, `exit`, `history` existant, `source`/`.` (Task 10).
- Produces: `for NAME in WORDS; do LIST; done` exécuté par l'exécuteur.
- Produces: bornes dans `src/engine/shell/limits.ts` : `MAX_LOOP_ITERATIONS = 1000`, `MAX_SUBSTITUTION_DEPTH = 8`, `MAX_BRACE_ITEMS = 1000`, `MAX_GLOB_MATCHES = 1000`, `MAX_WORDS_PER_COMMAND = 4096` ; dépassement → `bash: (CyberLab) <quoi> limité à <n>` et code 1.

- [ ] **Step 1: Tests** : `X=1; echo $X ${X}b "$X" '$X'` → `1 1b 1 $X` ; `echo $?` après `false` → `1` ; `echo $(echo a b)` ; `` echo `whoami` `` ; `echo {a,b}{1,2}` → `a1 a2 b1 b2` ; `echo {1..5}` ; `ls *.txt` sur un dossier de test, `echo *.inexistant` → `*.inexistant` ; `echo ~` → home ; `for i in 1 2 3; do echo n$i; done` ; `for f in *.log; do wc -l $f; done` ; `cd /tmp; cd -` affiche l'ancien dossier ; `export A=b; env | grep A=` ; `[ -f /etc/passwd ] && echo oui` ; `test 3 -gt 2` ; `printf '%s-%d\n' a 4` ; `echo -e 'a\tb'` ; `!!` et `!3` réexécutent depuis l'historique (affichent la ligne développée, comme bash) ; bornes : `for i in {1..5000}; do :; done` → message de borne, `$($($(…)))` × 9 → message de borne.
- [ ] **Step 2: Test de rejeu** : une partie contenant `X=$(cat secret.txt); echo $X > copie` se rejoue à l'identique (même VFS, mêmes événements) dans `src/engine/game/` (test existant de rejeu étendu).
- [ ] **Step 3: Implémenter** ; `$RANDOM` non simulé (déterminisme) avec message.
- [ ] **Step 4: Vérifier** `npm test`, typecheck, lint.
- [ ] **Step 5: Commit** `feat(shell): variables, substitutions, motifs, accolades et boucles for`.

### Task 3 : Horloge simulée partagée

**Files:**
- Create: `src/engine/world/clock.ts` (+ test)
- Modify: `src/engine/game/missionRun.ts`, `src/server/progress.ts` (rejeu avec `startedAt` de la partie), `src/engine/game/fix.ts` (garde `FIX_CLOCK`), composants qui créent un `MissionRun` (`src/components/mission/*`)

**Interfaces:**
- Produces: `class SimClock { constructor(start: Date); now(): Date; tick(): void }` — `tick()` avance de `CLOCK_STEP_MS = 1000` ; appelé une fois par action journalisée (`journaled()`), avant son exécution. `World.clock` devient `() => sim.now()`.
- Produces: `MissionRun.create(def, { startedAt: Date, … })` ; le client prend `startedAt` de la partie sauvegardée (ou `new Date()` pour une partie neuve, envoyé à la première sauvegarde) ; le serveur rejoue avec le `startedAt` stocké (colonne existante `mission_runs.started_at`). Une partie ancienne sans valeur côté client : celle du serveur.

- [ ] **Step 1: Tests** : deux rejeux d'une même partie avec le même `startedAt` donnent les mêmes sorties `date`, `ls -l` et `touch f-$(date +%s)` (nom de fichier identique) ; le serveur (test de `saveRun`) calcule les mêmes chemins qu'avant pour les parties d'exemple des missions 0 à 2.
- [ ] **Step 2: Implémenter** ; supprimer `REPLAY_CLOCK` au profit de `startedAt`.
- [ ] **Step 3: Vérifier** `npm test` (dont `progress.test.ts`, rejeux des missions), typecheck, lint.
- [ ] **Step 4: Commit** `feat(moteur): horloge simulée commune au navigateur et au serveur`.

### Task 4 : Métadonnées de fichiers, comptes et droits

**Files:**
- Modify: `src/engine/world/vfs.ts` (nœuds : `owner`, `group`, `mode`, `mtime`, liens `symlink`), `src/engine/world/types.ts` (`Account` : `uid`, `gid`, `groups`, `shell`)
- Create: `src/engine/world/users.ts` (génère `/etc/passwd`, `/etc/group`, `/etc/shadow` depuis les comptes ; lit `/etc/sudoers`), `src/engine/world/perm.ts` (`canRead/canWrite/canExec(node, cred)`), `src/engine/commands/perm.ts` (`chmod`, `chown`, `chgrp`, `umask`, `stat`, `id`, `groups`, `su`, `sudo`) (+ tests)
- Modify: `src/engine/commands/fs.ts` (`ls -l`, `-a`, `-h`, `-R`, `-t`, `-S`, `-d`, `-i` non simulé), commandes existantes qui lisent/écrivent (passent par l'API avec identité), mondes des missions 0 à 2 (propriétaires et droits par défaut)

**Interfaces:**
- Produces: `type Cred = { uid: number; gid: number; groups: number[]; user: string }` ; `Vfs.read(abs, cred)`, `Vfs.write(abs, content, { append, cred })`, `Vfs.list(abs, cred)`, `Vfs.stat(abs): NodeInfo | null` avec `NodeInfo = { kind: "file" | "dir" | "symlink"; owner: number; group: number; mode: number; mtime: Date; size: number; target?: string }`, `Vfs.chmod/chown(abs, …, cred)` ; nouveau code d'erreur `EACCES` (et `EPERM` pour `chown` par un non-root) ; `cred` absent = root (services et mondes de mission inchangés).
- Produces: `ShellSession.cred` (identité du cadre courant), pile d'identités pour `su` (comme `pushHost`), `sudo cmd` exécute une commande avec l'identité root si `/etc/sudoers` l'autorise.
- Produces: règles `/etc/sudoers` lues : `user ALL=(ALL:ALL) ALL`, `user ALL=(ALL) NOPASSWD: /chemin/cmd[, …]`, `%groupe …` ; `sudo -l` affiche les règles comme sudo ; mot de passe demandé (mode masqué) sauf `NOPASSWD`.
- Produces: événements `perm_changed {host, path, mode, owner, group}`, `user_switched {host, from, to, via: "su" | "sudo"}`.
- Defaults: fichiers créés par le monde : root:root 0644, dossiers 0755, `/home/<u>` à `<u>` 0750, `/tmp` 1777, `/etc/shadow` 0640 root:shadow ; `umask` 022 ; machine du joueur : `recrue` dans `sudo` avec mot de passe `recrue` (affiché dans le guide de la mission 3 seulement).

- [ ] **Step 1: Tests VFS/droits** : lecture d'un fichier 0600 d'un autre utilisateur → `cat: x: Permission denied` (code 1) ; `ls` d'un dossier 0700 étranger → `ls: cannot open directory 'd': Permission denied` ; `cd` → `bash: cd: d: Permission denied` ; écriture dans un dossier sans `w` → `touch: cannot touch 'd/f': Permission denied` ; root lit tout ; bit sticky sur `/tmp` empêche de supprimer le fichier d'autrui ; `ls -l` affiche `-rw-r--r-- 1 root root 1234 Dec 10 12:00 f` (taille, date de l'horloge simulée, `s`/`S`/`t`/`T` pour les bits spéciaux, `l… -> cible` pour un lien).
- [ ] **Step 2: Tests commandes** : `chmod 640 f`, `chmod u+x,g-w f`, `chmod -R`, `chmod` par un non-propriétaire → `Operation not permitted` ; `chown recrue:recrue f` non-root → refus ; `id` → `uid=1000(recrue) gid=1000(recrue) groups=1000(recrue),27(sudo)` ; `su admin` (mot de passe correct/incorrect → `su: Authentication failure`) puis `whoami`, `exit` revient ; `sudo -l` ; `sudo cat /etc/shadow` avec mot de passe ; règle `NOPASSWD` ; `stat f`.
- [ ] **Step 3: Test de contournement** (Review Focus 3) : un fichier 0600 étranger n'apparaît par aucun détour — `grep -r motif .`, `cp f /tmp/x`, `cat < f`, `cat f | cat`, `head f`, `base64 f` → toutes refusées.
- [ ] **Step 4: Implémenter** ; donner aux mondes des missions 0 à 2 des droits cohérents ; leurs solutions et tests restent verts sans modification de leurs scénarios.
- [ ] **Step 5: Vérifier** `npm test`, typecheck, lint, et les e2e des missions 0 à 2 (`npx playwright test e2e/initiation.spec.ts e2e/boulangerie.spec.ts e2e/serveur-oublie.spec.ts e2e/campagne.spec.ts`).
- [ ] **Step 6: Commit** `feat(moteur): propriétaires, droits Unix, comptes, su et sudo`.

### Task 5 : Commandes de fichiers

**Files:**
- Create: `src/engine/commands/files.ts` (ou un fichier par famille si > 400 lignes) (+ tests)
- Modify: `src/engine/commands/registry.ts`, `src/engine/commands/fs.ts`

**Interfaces:**
- Consumes: API VFS avec `cred` (Task 4).
- Produces: `mkdir` (`-p`, `-m`), `touch`, `rm` (`-r`, `-f`, `-i` non simulé), `rmdir`, `cp` (`-r`, `-p`), `mv`, `ln -s`, `find` (prédicats de la spec, opérateurs `!`, `-o`, `-a`, parenthèses `\( \)`, actions `-print`, `-exec … {} \;`, `-exec … {} +`, `-delete`), `file` (détection par contenu : ASCII text, shell script, ELF simulé, JSON, PNG… selon des signatures fixes), `du` (`-s`, `-h`), `df -h` (taille simulée du disque), `tree` (`-a`, `-L`), `realpath`, `basename`, `dirname`, `less`/`more` (= `cat` + note « (CyberLab) pas de pagination »).
- Produces: événements `file_created`, `file_modified`, `file_deleted` `{host, path}`.

- [ ] **Step 1: Tests** : sorties exactes de GNU pour les erreurs (`mkdir: cannot create directory 'a': File exists`, `rm: cannot remove 'd': Is a directory`, `cp: -r not specified; omitting directory 'd'`) ; `find / -name '*.conf' 2>/dev/null` sur un monde de test ; `find . -type f -perm -4000` ; `find . -user root -size +1k` ; `find . -name '*.log' -exec grep -l ERROR {} \;` ; `find . -mtime -1` avec l'horloge simulée ; `find /` dans un monde de 3000 fichiers reste sous le budget ; `tree` ; `file` sur 5 types.
- [ ] **Step 2: Implémenter**, budget vérifié dans les parcours.
- [ ] **Step 3: Vérifier** `npm test`, typecheck, lint.
- [ ] **Step 4: Commit** `feat(commandes): fichiers (find, cp, mv, rm, ln, file, tree…)`.

### Task 6 : Commandes de texte

**Files:**
- Create: `src/engine/commands/textutils.ts` (+ tests)
- Modify: `src/engine/commands/text.ts` (`cat -n/-A`, `head`/`tail -c`, `grep` complété), `src/engine/commands/registry.ts`

**Interfaces:**
- Produces: `grep` (`-r/-R`, `-l`, `-L`, `-c`, `-v`, `-o`, `-E`, `-F`, `-i`, `-n`, `-w`, `-x`, `-A/-B/-C`, `--include`, `--exclude`, `-q`, couleurs non simulées), `wc` (`-l/-w/-c/-m`, total multi-fichiers), `sort` (`-n`, `-r`, `-u`, `-k`, `-t`, `-h`, `-f`, `-V` non simulé), `uniq` (`-c/-d/-u/-i`), `cut` (`-d/-f/-c/-b`, `--complement`), `tr` (classes `[:lower:]` etc., plages, `-d`, `-s`, `-c`), `tee` (`-a`), `rev`, `nl`, `column -t` (`-s`), `seq`, `diff` (normal et `-u`), `strings` (`-n`), `xxd` (`-l`, `-r` non simulé), `md5sum`/`sha1sum`/`sha256sum` (vrais condensés, `-c`), `date` (`+FORMAT`, `-d` simple, `-u`), `paste`, `comm`, `split` non simulé.
- Regex : moteur RE2 existant (`re2js`) ; BRE converti en ERE ; même `programSize` et `MAX_LINE_WORK` que `grep`.

- [ ] **Step 1: Tests** contre des sorties de référence GNU (écrites en dur dans les tests) : `sort | uniq -c | sort -rn` sur un journal ; `cut -d: -f1,7 /etc/passwd` ; `tr '[:lower:]' '[:upper:]'` ; `wc -l *.log` avec ligne `total` ; `diff -u a b` ; `sha256sum` de `abc` = `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad` ; `xxd` sur 20 octets ; `grep -rn --include='*.conf' Listen /etc`.
- [ ] **Step 2: Implémenter**.
- [ ] **Step 3: Vérifier** `npm test`, typecheck, lint.
- [ ] **Step 4: Commit** `feat(commandes): outils de texte (sort, uniq, cut, tr, wc, diff, xxd, sha256sum…)`.

### Task 6b : Rejeu serveur isolé (mémoire et temps bornés)

Ajoutée en cours d'exécution (ruling P7-R13) : chaque revue des tâches 2 à 6 a trouvé des lignes capables de bloquer ou de faire tomber le processus serveur pendant le rejeu. Défense en profondeur : même si une commande future a une faille de coût, le pire devient « cette sauvegarde est refusée ».

**Files:**
- Create: `src/server/replay/worker.ts` (point d'entrée du worker), `src/server/replay/pool.ts` (file d'attente et cycle de vie des workers) (+ tests)
- Modify: `src/server/progress.ts` (`saveRun` délègue le rejeu au pool), `src/app/api/missions/[id]/run/route.ts` (réponses d'erreur), `Dockerfile` / build standalone si le worker doit être copié, `docs/DEPLOIEMENT.md` (mémoire à prévoir)

**Interfaces:**
- Produces: `replayInWorker(input: { missionId: string; actions: SavedAction[]; startedAt: string }): Promise<ReplayResult>` — même résultat que le rejeu actuel (progression, chemins, correction, XP), sérialisable.
- Worker `node:worker_threads` avec `resourceLimits` : `maxOldGenerationSizeMb: 256`, `maxYoungGenerationSizeMb: 32`, `stackSizeMb: 4` ; délai dur `REPLAY_HARD_TIMEOUT_MS = 5000` (au-delà : `worker.terminate()`), en plus du budget coopératif existant de 3 s.
- Pool : au plus `MAX_CONCURRENT_REPLAYS = 2` workers actifs ; file d'attente bornée (`MAX_QUEUED_REPLAYS = 16`, au-delà : 503 « serveur occupé, réessaie ») ; un worker qui a dépassé sa mémoire ou son délai est remplacé ; workers réutilisés entre sauvegardes (pas de démarrage à chaque requête).
- Échec du rejeu (mémoire, délai) → la sauvegarde est refusée avec un statut et un message clairs, rien n'est écrit en base ; l'interface l'affiche comme les autres refus de sauvegarde.

- [ ] **Step 1: Tests** : une partie normale donne exactement le même résultat via le worker qu'en direct (parties d'exemple des missions 0 à 2) ; une action qui alloue sans limite (moteur de test injecté) fait échouer le worker par mémoire sans toucher le processus principal ; une boucle infinie (moteur de test) est arrêtée par le délai dur ; 3 sauvegardes simultanées → 2 en cours, 1 en attente ; file pleine → 503 ; un worker remplacé après un échec traite la sauvegarde suivante.
- [ ] **Step 2: Implémenter** ; vérifier que le worker est bien présent et chargeable dans le build `standalone` et dans l'image Docker (lire `node_modules/next/dist/docs/` sur les workers côté serveur ; si Next ne l'emballe pas, le compiler à part et le copier).
- [ ] **Step 3: Vérifier** `npm test`, typecheck, lint, build, `npm start` local avec une sauvegarde réelle, e2e de sauvegarde (`progression`, `sauvegarde-illisible`, `campagne`).
- [ ] **Step 4: Commit** `feat(serveur): rejeu des parties isolé dans un worker borné en mémoire et en temps`.

### Task 7 : `sed`, `awk` et `xargs`

**Files:**
- Create: `src/engine/commands/sed.ts`, `src/engine/commands/awk/` (`lexer.ts`, `parser.ts`, `interp.ts`), `src/engine/commands/xargs.ts` (+ tests)

**Interfaces:**
- Produces `sed` : scripts `-e`/`;`, `-n`, `-E`/`-r`, `-i` (sur fichiers, avec droits), adresses (n, `$`, `/re/`, `n,m`, `n,/re/`), commandes `s` (drapeaux `g`, `i`, `p`, `N`, groupes `\1`, `&`), `p`, `d`, `q`, `y`, `a`/`i`/`c` sur une ligne ; le reste → « (CyberLab) commande sed « X » non simulée ».
- Produces `awk` : `-F`, `-v`, programme en argument (pas `-f` sauf fichier du VFS), motifs (regex, expressions, `BEGIN`, `END`, plages `a,b`), `print`/`printf`, champs `$0..$NF`, `NR`, `NF`, `FS`, `OFS`, `RS` simple, variables, tableaux associatifs, `for (k in t)`, `if/else`, `while`, opérateurs arithmétiques et de comparaison, concaténation, `~`/`!~`, fonctions `length`, `substr`, `index`, `split`, `tolower`, `toupper`, `sprintf`, `gsub`, `sub`, `match` ; bornes : instructions exécutées ≤ 1 000 000 par appel (message de borne).
- Produces `xargs` : `-n`, `-I {}`, `-0` non simulé, `-d`, `-r` ; exécute les commandes via la session (droits, budget, interdiction des commandes interactives).

- [ ] **Step 1: Tests** : `awk -F: '$3>=1000 {print $1}' /etc/passwd` ; `awk '{c[$1]++} END {for (ip in c) print c[ip], ip}' access.log | sort -rn | head -3` ; `awk 'NR%2==0'` ; `printf` avec largeur ; `sed -n '/ERROR/p'` ; `sed 's/\(user\)=\(.*\)/\2@\1/'` ; `sed -i 's/PermitRootLogin yes/PermitRootLogin no/' sshd_config` (droits requis) ; `find . -name '*.tmp' | xargs rm` ; `cat hosts | xargs -I {} ping -c1 {}` ; programme awk qui boucle à l'infini → message de borne.
- [ ] **Step 2: Implémenter**.
- [ ] **Step 3: Vérifier** `npm test`, typecheck, lint.
- [ ] **Step 4: Commit** `feat(commandes): sed, awk et xargs`.

### Task 8 : Système, processus et réseau local

**Files:**
- Create: `src/engine/world/processes.ts`, `src/engine/commands/system.ts` (+ tests)
- Modify: `src/engine/world/types.ts` (`Host.processes`, `Host.cron`), `src/engine/commands/registry.ts`

**Interfaces:**
- Produces: `type Proc = { pid: number; ppid: number; user: string; command: string; startedAt: Date; cpu: number; mem: number; tty?: string; service?: string }` ; `Host.processes: Proc[]` déclarés par la mission (plus `bash` du joueur et des services en écoute générés) ; `kill [-9|-15|-SIGNAL] pid` (droits : root ou même utilisateur) retire le processus (et un processus `respawn: true` relancé par cron réapparaît au pas d'horloge suivant) ; événement `process_killed {host, pid, command}`.
- Produces: `ps` (`aux`, `-ef`, `-u user`, `--forest` non simulé), `pgrep`/`pkill` (`-f`), `uname` (`-a`, `-r`, `-s`), `hostname` (`-I`), `uptime`, `ss`/`netstat` (`-tlnp`, `-tunap` : services du `Host`, nom du processus visible seulement pour root, comme le vrai), `ip a`/`ip r`, `ifconfig`, `crontab -l` (fichier `/var/spool/cron/crontabs/<user>`), `systemctl status|is-active <service>` (dérivé des services et processus ; `start/stop/restart` réservés à root, événement `service_changed`), `which`, `type`, `whereis` non simulé, `w`/`who`, `last` (fichier `/var/log/wtmp` simulé en texte).

- [ ] **Step 1: Tests** : `ps aux` aligné comme procps (colonnes USER PID %CPU %MEM VSZ RSS TTY STAT START TIME COMMAND) ; `ps aux | grep cron | grep -v grep` ; `kill 4242` par le propriétaire, refus `bash: kill: (4242) - Operation not permitted` ; `ss -tlnp` non-root (sans colonne processus) et root ; `systemctl status ssh` ; `crontab -l` ; `uname -a`.
- [ ] **Step 2: Implémenter**.
- [ ] **Step 3: Vérifier** `npm test`, typecheck, lint.
- [ ] **Step 4: Commit** `feat(commandes): processus, services, cron et réseau local (ps, kill, ss, systemctl…)`.

### Task 9 : Aide, `man`, `help` et complétion

**Files:**
- Modify: `src/engine/commands/help.ts`, toutes les commandes (champ `manual`), `src/engine/shell/complete.ts`
- Create: `src/engine/commands/families.ts` (familles affichées par `help`)

**Interfaces:**
- Produces: `man <cmd>` : page française (nom, synopsis, description, options prises en charge, exemples, « Non simulé dans CyberLab : … ») pour chaque commande ; `man -k mot` cherche dans les résumés ; `help` liste par famille (Fichiers, Texte, Droits et comptes, Processus et système, Réseau, Shell, Missions) ; `cmd --help` affiche le synopsis court.
- Produces: complétion Tab des commandes, chemins (avec droits), variables `$…`, options longues connues.

- [ ] **Step 1: Test** : chaque commande enregistrée a une page `man` non vide contenant « SYNOPSIS » et au moins un exemple (test qui parcourt le registre) ; `help` contient chaque commande une fois ; complétion de `$HO` → `$HOME`, de `syst` → `systemctl`.
- [ ] **Step 2: Implémenter**.
- [ ] **Step 3: Vérifier** `npm test`, typecheck, lint.
- [ ] **Step 4: Commit** `feat(aide): pages man en français, help par familles, complétion étendue`.

### Task 10 : Scripts bash (exécution, onglet Code, action `file-write`)

**Files:**
- Modify: `src/engine/shell/executor.ts` (`bash f`, `sh f`, `./f`, `source`), `src/engine/game/runActions.ts` (+ READERS), `src/engine/game/missionRun.ts` (restore), `src/server/progress.ts` (schéma, bornes), `src/components/mission/CodePanel.tsx`, `src/components/mission/scriptCommand.ts`, `src/components/atelier/codemirror.ts` (langage `bash` via `@codemirror/legacy-modes/mode/shell`), `src/components/atelier/completion.ts` (mots-clés bash + commandes du registre), `src/components/atelier/SymbolBar.tsx` (jeu `bash` : `Tab | $ > & ; " ' # - ~ /`), `src/runtime/` non concerné
- Test: unitaires + `e2e/scripts-bash.spec.ts`

**Interfaces:**
- Produces: action `{ type: "file-write"; path: string; content: string }` — `path` relatif à `~/scripts/` de la machine du joueur, même règle de chemin que `scriptPathLang` mais extension `.sh` ; contenu ≤ `MAX_FIX_CONTENT_BYTES` ; taille cumulée ≤ `MAX_RUN_FILE_CHARS = 1_000_000` ; fichier créé `recrue:recrue` 0644 (le joueur fait `chmod +x` lui-même) ; écrire le même contenu deux fois de suite ne crée pas de nouvelle action.
- Produces: dans une mission, enregistrer un fichier `.sh` de l'onglet Code émet `file-write` ; à l'ouverture d'une mission, les `.sh` de la bibliothèque absents ou différents du monde sont écrits au premier enregistrement ou à la première exécution (pas d'écriture silencieuse au chargement).
- Produces: exécution : `./f` exige le bit `x` (`bash: ./f: Permission denied`) ; `bash f`/`sh f` non ; `#!/bin/bash` et `#!/bin/sh` lus, autre interprète → message ; arguments `$0 $1…$9 $# $@ $*` ; `source f`/`. f` dans le shell courant ; profondeur d'appel ≤ `MAX_SCRIPT_DEPTH = 8` ; un script ne peut pas ouvrir de mode interactif.
- Produces: événement `script_run {host, path, user}` à chaque exécution d'un script.
- Produces: `ls ~/scripts` montre l'union des fichiers du monde et de la bibliothèque Python/JS (vue existante).

- [ ] **Step 1: Tests unitaires** : script `for h in $(cat hosts); do ping -c1 $h > /dev/null && echo "$h ok"; done` ; `./s.sh` sans `+x` refusé, puis `chmod +x` ; script récursif → borne (Review Focus 4) ; `file-write` rejoué par le serveur (`saveRun`) donne le même monde ; `file-write` hors `~/scripts`, `..`, extension ≠ `.sh`, trop gros → refusé à la lecture du journal.
- [ ] **Step 2: Test e2e** (desktop + mobile) : écrire `verif.sh` dans l'onglet Code, l'enregistrer, `chmod +x scripts/verif.sh`, `./scripts/verif.sh` affiche le résultat ; recharger la page : le fichier et son résultat sont restaurés.
- [ ] **Step 3: Implémenter**.
- [ ] **Step 4: Vérifier** `npm test`, typecheck, lint, build, `npm run e2e`.
- [ ] **Step 5: Commit** `feat(scripts): scripts bash écrits dans l'onglet Code et exécutés dans le terminal`.

### Task 11 : Plus de verrous ; symboles du shell sur mobile

**Files:**
- Modify: `src/engine/game/missionTypes.ts` (retirer `requires`), `src/engine/game/scoring.ts` (`isUnlocked` supprimé), `src/missions/index.ts` (`nextMission` = suivante dans l'ordre, non terminée), `src/missions/0{1,2}-*/mission.ts`, `src/server/progress.ts`, `src/components/home/MissionCard.tsx`, `src/app/(app)/page.tsx`, `src/app/(app)/missions/[id]/page.tsx` (plus de redirection), tests unitaires et e2e (`campagne`, `boulangerie`, `serveur-oublie` : assertions « verrouillée » retirées), `src/components/terminal/Terminal.tsx` (barre de symboles sur téléphone pour la saisie du terminal : `| $ > & ; ~ / - " '`, réutilise `SymbolBar` et sa logique « clavier reste ouvert »)

**Interfaces:**
- Produces: `missions.test.ts` : la règle « chaque mission a une correction » devient « chaque mission dont `domain` n'est pas `"linux"` a une correction » ; `Domain` gagne `"linux"`.

- [ ] **Step 1: Tests** : toute mission s'ouvre depuis un compte neuf (e2e : ouvrir « Le serveur oublié » directement) ; plus aucun libellé « Réussis d'abord » ; `nextMission` ; la saisie du terminal sur téléphone garde le focus en touchant `|` (même vérification que l'éditeur).
- [ ] **Step 2: Implémenter**.
- [ ] **Step 3: Vérifier** `npm test`, typecheck, lint, `npm run e2e`.
- [ ] **Step 4: Commit** `feat: toutes les missions ouvertes ; symboles du shell dans le terminal mobile`.

### Task 12 : Parcours « Bases Linux », missions 1 à 3

**Files:**
- Create: `src/missions/10-linux-reperes/`, `src/missions/11-linux-journaux/`, `src/missions/12-linux-droits/` (chacun : `world.ts`, `content.ts`, `mission.ts`, `solution.test.ts`, `replay.test.ts`)
- Modify: `src/missions/index.ts`, `e2e/linux.spec.ts` (nouveau)

**Interfaces:**
- Consumes: tout le shell (Tasks 1 à 11). `domain: "linux"`, `difficulty` 1 ou 2, ordre 10, 11, 12, pas de `correction`.
- Chaque mission : briefing (contexte d'administration, sans attaque), 4 à 6 objectifs validés par événements, 3 indices par objectif (le 3e donne la commande), au moins 2 chemins vers le flag (`submit`), guide pas à pas, débrief (ce qu'on a appris, équivalent sur un vrai système, commandes à retenir).
- Scénarios (spec, § Parcours) : 1. se repérer (`ls -la`, `cd`, `find`, `man`) ; 2. chercher dans les journaux (`grep`, `sort | uniq -c | sort -rn`, `cut`, `awk`) — flag = l'adresse IP la plus fréquente dans les échecs de connexion ; 3. droits et comptes (`ls -l`, `chmod`, `chown`, `sudo -l`) — le flag est affiché par un service de supervision une fois le fichier de secrets refermé (événement `perm_changed`).

- [ ] **Step 1: Tests de solution** (par mission) : la suite de commandes de référence valide tous les objectifs et le flag ; chaque chemin vers le flag est atteignable par une suite différente ; aucune commande inventée.
- [ ] **Step 2: Implémenter** les 3 missions.
- [ ] **Step 3: e2e** desktop + mobile : jouer la mission 2 jusqu'au débrief.
- [ ] **Step 4: Vérifier** `npm test`, typecheck, lint, `npm run e2e`.
- [ ] **Step 5: Commit** `feat(missions): parcours Bases Linux, missions 1 à 3`.

### Task 13 : Parcours « Bases Linux », missions 4 à 6

**Files:**
- Create: `src/missions/13-linux-processus/`, `src/missions/14-linux-donnees/`, `src/missions/15-linux-script/`
- Modify: `src/missions/index.ts`, `e2e/linux.spec.ts`

**Interfaces:**
- Consumes: idem Task 12 ; ordre 13, 14, 15.
- Scénarios : 4. processus et services (`ps`, `ss`, `kill`, `systemctl status`, une tâche cron qui relance un processus gourmand — flag révélé une fois la tâche retirée et le processus arrêté) ; 5. transformer des données (`sed`, `tr`, `awk`, `xargs`, `sha256sum -c` — flag = le nom du seul fichier corrompu) ; 6. automatiser (variables, `$(…)`, `for`, script dans l'onglet Code, `chmod +x` — flag = la machine injoignable dans une liste de 20, trouvée par le script).

- [ ] **Step 1: Tests de solution** (comme Task 12), dont la mission 6 jouée avec une action `file-write`.
- [ ] **Step 2: Implémenter**.
- [ ] **Step 3: e2e** : mission 6 de bout en bout (script écrit dans l'onglet Code) sur desktop et mobile.
- [ ] **Step 4: Vérifier** `npm test`, typecheck, lint, build, `npm run e2e`.
- [ ] **Step 5: Commit** `feat(missions): parcours Bases Linux, missions 4 à 6`.
