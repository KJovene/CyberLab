# CyberLab — Plan 5 : phase de correction, débrief et missions 1 à 3

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Chaque mission se termine par une phase de correction vérifiée (formule B de la conception), un débrief qui montre les chemins trouvés et restants ; ajout des outils `ssh`, `ftp`, `nc`, `gobuster`, `hydra`, `john`, et des missions 1 (boulangerie, web), 2 (cabinet vétérinaire, injection SQL) et 3 (serveur oublié, réseau).

**Architecture (choix du concepteur) :**
- **Correction = modifier des fichiers de la cible** (configuration, comptes, pages, code source de l'application). `checkFix(def, edits)` reconstruit un monde neuf, y applique les fichiers modifiés, puis exécute des **tests écrits en TypeScript** : attaques (une par chemin vers le flag, y compris ceux non trouvés), tests fonctionnels, renforcements bonus. Les tests passent par les mêmes services simulés que le joueur.
- **Aucun code saisi n'est exécuté, nulle part** : pour la mission 2, le joueur voit et modifie le code source Python de l'application (`app.py`), mais le simulateur **déduit le comportement de l'application par analyse de ce source** (requête construite par concaténation / f-string / `%` / `.format` → vulnérable ; requête paramétrée `execute("… ?", (…))` → sûre). Les requêtes SQL, elles, sont **réellement exécutées** par une vraie base SQLite en WebAssembly (`sql.js`) dans le moteur : une injection est une vraie injection. *Écart assumé par rapport à la conception §7.3 (cibles Python exécutées dans Pyodide) : exécuter le code modifié par le joueur imposerait de l'exécuter aussi sur le serveur pour valider la correction, ce que la conception interdit (§11).*
- Les actions de correction (`fix-edit`, `fix-check`, `fix-reveal`) sont enregistrées dans la partie et **rejouées par le serveur**, qui recalcule `fixValidated` et les renforcements (tests TypeScript déterministes, sans code utilisateur).
- Commandes interactives (`ssh`, `ftp`) : la session shell gère une **pile de modes** (invite + gestionnaire de ligne) ; chaque ligne tapée reste une action `cmd`, donc la reprise fonctionne sans changement.

**Tech Stack:** moteur TypeScript existant · `sql.js` (SQLite WASM, auto-hébergé, chargé à la demande) · Next.js · Vitest · Playwright.

**Spec:** `docs/superpowers/specs/2026-12-08-cyberlab-design.md` §2 (objectifs 2–4), §7.3–7.5, §7.8, §9

## Global Constraints

- Sorties fidèles aux vrais outils (OpenSSH, vsftpd/ftp client GNU, gobuster v3, hydra v9.5, John the Ripper 1.9 jumbo, ncat/nc OpenBSD) ; options non simulées signalées ; jamais de faux résultat.
- Listes de mots fournies dans `/usr/share/wordlists/` de la machine d'attaque : `dirb/common.txt` (≈ 150 entrées réalistes) et `rockyou-cyberlab.txt` (≈ 300 mots de passe réalistes, dont ceux nécessaires aux missions, placés à des positions variées).
- Chaque mission livrée : `solution.test.ts` qui joue **chaque chemin** jusqu'au flag, puis vérifie que le correctif de référence passe `checkFix` et que les fichiers d'origine ne le passent pas, et que chaque test d'attaque échoue sur le correctif de référence.
- XP de correction : bonus de correction validée = 50 % de la base (divisé par deux si le correctif de référence a été affiché avant la validation) ; chaque renforcement validé = 10 % de la base. Mise à jour de `missionXp` (paramètres `fixValidated`, `fixRevealedBeforeValidation`, `hardeningCount`).
- Missions : `requires` en chaîne (1 exige 0, 2 exige 1, 3 exige 2) ; périmètres distincts (`10.10.1.x`, `10.10.2.x`, `10.10.3.x`).
- Textes en français, tutoiement, rappel du cadre légal ; mêmes exigences pédagogiques que l'initiation (guide par objectif, 3 indices dont le dernier donne la commande exacte, débrief : faille, impact réel, bonnes pratiques).
- Le moteur reste pur et déterministe ; `sql.js` est injecté (chargé par l'appelant : navigateur ou serveur) pour garder `src/engine/` sans accès réseau.

## Review Focus

1. **Correction qui casse le service** (fichier vidé, mot de passe admin supprimé, `app.py` vide) → les tests fonctionnels échouent, correction refusée avec un message clair → tests tâche 4 et missions.
2. **Correction partielle** (un chemin bloqué, un autre encore ouvert) → refusée, le message nomme la catégorie d'attaque qui passe encore → tests missions.
3. **Commandes interactives interrompues** (Ctrl+C pendant `Password:`, `exit` dans `ftp>`, `ssh` imbriqué) → retour propre à la machine d'attaque → tests tâches 1–2.
4. **Hydra / gobuster sur de grandes listes** → bornés (liste fournie ≤ 300 entrées), sortie fidèle, pas de gel → tests tâche 3.
5. **Analyse du code source de la mission 2** : variantes valides de requête paramétrée (`?` ou `:nom`, tuple ou dict, sur plusieurs lignes) reconnues ; variantes vulnérables (`+`, f-string, `%`, `.format`) détectées → tests tâche 7.

---

### Task 1 : Modes interactifs du shell, `ssh`, `exit`, `nc`

**Files:** Modify `src/engine/shell/session.ts`, `src/engine/commands/registry.ts`, `src/engine/world/types.ts` ; Create `src/engine/shell/modes.ts`, `src/engine/commands/net/ssh.ts`, `src/engine/commands/net/nc.ts`, `src/engine/services/ssh.ts`, tests à côté.

**Interfaces:**
- `ShellMode { prompt(): string; masked?: boolean; handle(line: string, ctx): ExecOutput; onInterrupt?(): ExecOutput }` ; `ShellSession.pushMode/popMode`, `session.prompt()` = invite du mode courant ; `session.currentHost` (pile d'hôtes : `ssh` empile un hôte distant avec utilisateur, cwd et home de cet hôte ; `exit` dépile) ; `ShellSession.interrupt(): ExecOutput` (Ctrl+C) — l'UI appelle `interrupt` au lieu d'effacer seulement la ligne quand un mode est actif ; `ExecOutput.masked?: boolean` (le terminal masque la saisie suivante : champ `type="password"`).
- Service SSH config : lit `/etc/ssh/sshd_config` de l'hôte (`PasswordAuthentication`, `PermitRootLogin`) et les comptes (`Host.accounts`) ; bannière OpenSSH ; `ssh user@host` → avertissement d'empreinte la première fois (`The authenticity of host … can't be established.` / `Are you sure you want to continue connecting (yes/no/[fingerprint])?`), puis `user@host's password:` (masqué), 3 essais (`Permission denied, please try again.` puis `user@host: Permission denied (publickey,password).`) ; connexion réussie → bannière MOTD Ubuntu courte + invite `user@hostname:~$` ; événement `login_success { service: "ssh" }`. `PasswordAuthentication no` → `Permission denied (publickey).` directement. `ssh -i <clé>` avec une clé privée présente dans le VFS de l'attaquant et autorisée dans `~/.ssh/authorized_keys` de la cible → connexion (pour la mission 3).
- `nc -nv <ip> <port>` / `nc <ip> <port>` : connexion, bannière (`(UNKNOWN) [10.10.3.10] 22 (ssh) open` + bannière), retour à l'invite ; port fermé → `(UNKNOWN) [10.10.3.10] 8080 (http-alt) : Connection refused` ; `-z` balayage (`-zv ip 20-25`).
- `exit` sur la machine d'attaque → `logout` affiché mais aucune fermeture (message `(CyberLab) Tu es déjà sur ta machine.`).

- [ ] Tests : connexion SSH réussie / échouée 3 fois / `PasswordAuthentication no` ; Ctrl+C pendant `password:` → retour à `recrue@kali` ; `whoami`, `cat`, `ls` s'exécutent sur l'hôte distant (VFS et événements `file_read` de la cible) ; `exit` revient ; ssh imbriqué depuis la cible vers une autre machine ; `nc` ouvert/fermé/`-z` ; `MissionRun.restore` avec ces lignes reproduit l'état ; le mot de passe tapé n'apparaît jamais dans la transcription (remplacé par rien, comme un vrai terminal).
- [ ] Commit `feat(engine): sessions interactives, ssh et nc`.

### Task 2 : Service FTP et client `ftp`

**Files:** Create `src/engine/services/ftp.ts`, `src/engine/commands/net/ftp.ts`, tests.

**Interfaces:** service lit `/etc/vsftpd.conf` (`anonymous_enable`, `anon_root`, `local_enable`) ; bannière `220 (vsFTPd 3.0.5)` ; client `ftp <ip>` : `Connected to 10.10.3.10.`, `220 …`, `Name (10.10.3.10:recrue): `, `331 Please specify the password.`, `Password:` (masqué), `230 Login successful.` / `530 Login incorrect.` + `ftp: Login failed`, invite `ftp> ` ; commandes `ls`/`dir` (format `-rw-r--r--    1 ftp      ftp           412 Dec 01 10:12 notes.txt` + `200 PORT command successful…` / `150 Here comes the directory listing.` / `226 Directory send OK.`), `cd`, `pwd`, `get <f>` (copie dans le cwd local de l'attaquant ; `226 Transfer complete.` + octets), `put` refusé (`550 Permission denied.`), `bye`/`quit`/`exit` (`221 Goodbye.`), `help`. Événements `login_success { service: "ftp", user }` et `file_read` côté cible au `get`.
- [ ] Tests : anonyme autorisé/refusé selon la config, compte local, liste, `get` crée le fichier local, Ctrl+C, reprise par rejeu.
- [ ] Commit `feat(engine): service FTP et client ftp`.

### Task 3 : ~~`gobuster`, `hydra`, `john`, listes de mots~~ — RETIRÉE (P5-R11)

> Retirée du périmètre V1 : un contrôle de sécurité automatique a interrompu sa génération. Décision laissée à l'utilisateur. Les missions 1 à 3 ci-dessous sont redéfinies pour n'utiliser que les outils existants.


**Files:** Create `src/engine/commands/net/gobuster.ts`, `src/engine/commands/net/hydra.ts`, `src/engine/commands/john.ts`, `src/engine/wordlists/{common.ts,rockyou.ts}`, `src/engine/crypto/hashes.ts` (MD5, SHA-1, SHA-256 en TS pur, sans dépendance), tests ; Modify la machine d'attaque commune (helper `createAttackerVfs()` partagé par toutes les missions).

**Interfaces:**
- `gobuster dir -u <url> -w <liste> [-x ext,ext] [-t n]` : en-tête v3.6 fidèle (`Gobuster v3.6`, `by OJ Reeves (@TheColonial) & Christian Mehlmauer (@firefart)`, bloc de paramètres), lignes `/admin                (Status: 301) [Size: 312] [--> http://10.10.1.10/admin/]`, `Progress: 150 / 150 (100.00%)`, `Finished` ; émet un `http_request` par essai **et** un événement agrégé `dir_enumerated { host, found: string[] }`.
- `hydra -l <user> | -L <liste> -p <mdp> | -P <liste> [-t n] [-f] <ip> <service> ["<chemin>:<params>:<échec>"]` pour `ssh`, `ftp`, `http-post-form` ; sortie Hydra v9.5 fidèle (`Hydra v9.5 (c) 2023 by van Hauser/THC & David Maciejak…`, `[DATA] max 16 tasks…`, `[80][http-post-form] host: 10.10.1.10   login: admin   password: …`, `1 of 1 target successfully completed, 1 valid password found`) ; chaque essai passe par le service (les limitations de tentatives configurées par la correction s'appliquent → hydra échoue honnêtement) ; événements `bruteforce { host, service, attempts, found: boolean }`.
- `john --wordlist=<liste> [--format=raw-md5|raw-sha1|raw-sha256] <fichier>` puis `john --show <fichier>` ; sortie fidèle (`Loaded 2 password hashes with no different salts (Raw-MD5 [MD5 128/128 AVX 4x3])`, `<mot>          (<user>)`, `Session completed.`) ; fichier `user:hash` ou hash seul ; mémorise les mots trouvés dans `~/.john/john.pot` du VFS ; événement `hash_cracked { user }`.
- [ ] Tests : formats de sortie, options non simulées, limites, cas « rien trouvé », interaction avec une limitation de tentatives (`max_attempts` → hydra rapporte `0 valid passwords found`).
- [ ] Commit `feat(engine): gobuster, hydra, john et listes de mots`.

### Task 4 : Moteur de correction et score

**Files:** Create `src/engine/game/fix.ts`, `src/engine/game/fix.test.ts` ; Modify `missionTypes.ts`, `runActions.ts`, `missionRun.ts`, `scoring.ts`, `src/server/progress.ts` (+ schéma `missionProgress` : `fixRevealedBeforeValidation`, `hardeningCount`, migration), tests serveur.

**Interfaces:**
- `MissionDefinition.correction: { files: { host: string; path: string; label: string; language: "text" | "ini" | "html" | "python" }[]; attacks: FixTest[]; functional: FixTest[]; hardening: FixTest[]; explanation: string; reference: { host: string; path: string; content: string }[] }` ; `FixTest = { id: string; label: string; category: string; check: (world: World, events: EventLog) => { passed: boolean; detail?: string } }` (« passed » = le comportement attendu est observé : attaque bloquée, service fonctionnel, renforcement présent).
- `checkFix(def, edits: { host; path; content }[], deps?): FixReport` → `{ validated: boolean; attacks: Result[]; functional: Result[]; hardening: Result[] }` (monde neuf à chaque appel ; un fichier hors `correction.files` est ignoré).
- `RunAction` : `{ type: "fix-edit"; host; path; content }` (≤ 100 Ko), `{ type: "fix-check" }`, `{ type: "fix-reveal" }` ; `MissionRun.fixEdits()` (dernier contenu par fichier), `MissionRun.checkFix(): FixReport` (enregistre l'action), `MissionRun.revealFix()`, `MissionRun.fixState(): { validated: boolean; revealedBeforeValidation: boolean; hardening: number; lastReport: FixReport | null }` ; phase `"fixed"` après validation (`MissionPhase = "attack" | "captured" | "fixed"`).
- La phase de correction n'est accessible qu'après capture (`checkFix` avant capture → erreur gérée, action ignorée).
- Serveur : rejoue, enregistre `fixValidated` (ou), `fixRevealedBeforeValidation`, `hardeningCount = max`, XP recalculée.
- [ ] Tests : sur une mission factice (fichier `secret.txt` servi en HTTP ; attaque = le lire ; fonctionnel = `/` répond 200 ; renforcement = en-tête `X-Frame-Options` configuré) : correction vide → refusée ; correction qui vide tout → fonctionnel échoue ; bonne correction → validée ; renforcement compté ; `revealFix` avant → bonus divisé par 2 ; reprise par rejeu identique ; XP serveur correcte.
- [ ] Commit `feat(engine): phase de correction vérifiée et score associé`.

### Task 5 : Interface de la phase de correction et débrief ; correction de l'initiation

**Files:** Create `src/components/mission/{FixPanel.tsx,FixReportView.tsx,DebriefPanel.tsx}`, tests ; Modify `MissionScreen.tsx`, `MobileTabs.tsx` (onglet Correction après capture), `src/missions/00-initiation/{mission.ts,content.ts,solution.test.ts}`.

**Comportement:** après capture, panneau « Corriger la faille » : explication courte de l'objectif de la phase, liste des fichiers modifiables (ouverts dans `CodeEditor` du plan 3, langage adapté), « Vérifier ma correction » → rapport test par test (✓ / ✗ avec la catégorie d'attaque qui passe encore, en français), « Voir le correctif de référence » (avertissement : « Le bonus de correction sera divisé par deux ») ; correction validée → bandeau « Faille corrigée », XP gagnée. Débrief : chemins trouvés (titre) et restants (catégorie seulement : « Il reste 1 chemin : Force brute »), explication, bonnes pratiques, correctif de référence (après validation ou révélation). Initiation : fichiers `/var/www/html/index.html` et `/etc/webapp/users.conf` ; attaque : l'identifiant `webadmin`/`Pixel2024!` ne fonctionne plus **et** le commentaire n'expose plus d'identifiants ; fonctionnel : la page d'accueil répond 200 et un compte admin existe avec un mot de passe non vide qui permet de se connecter ; renforcement : mot de passe ≥ 12 caractères et absent de `rockyou-cyberlab.txt`.
- [ ] Tests (jsdom + e2e initiation complète avec correction validée, desktop + mobile).
- [ ] Commit `feat(ui): phase de correction et débrief`.

### Task 6 : Mission 1 — « La boulangerie en ligne » (redéfinie, P5-R11)

Cible `10.10.1.10` (`www.boulangerie-martin.local`, Apache 2.4). Outils : nmap, curl, cat/grep, scripts `fetch`.
- `robots.txt` contient `Disallow: /gestion/` ; `/gestion/` = formulaire de connexion ; `/gestion/LISEZMOI.txt` oublié (« identifiants d'installation : admin / admin123, à changer »).
- Un commentaire HTML de la page d'accueil mentionne « sauvegarde dans /sauvegardes/ » ; l'indexation de répertoire Apache est activée sur `/sauvegardes/` (page `Index of /sauvegardes` réaliste, format Apache 2.4) et expose `site-config.bak` qui contient le mot de passe administrateur actuel.
- Chemins : `identifiants-par-defaut` (lecture de `LISEZMOI.txt` puis connexion avec admin123) ; `sauvegarde-exposee` (lecture de `site-config.bak` puis connexion avec le mot de passe qu'il contient). Si les deux mots de passe sont identiques, distinguer les chemins par le fichier lu avant la connexion.
- Fichiers corrigeables : `/etc/webapp/users.conf`, `/var/www/html/gestion/LISEZMOI.txt`, `/etc/apache2/sites-enabled/000-default.conf` (`Options -Indexes` sur `/sauvegardes`), `/var/www/html/sauvegardes/site-config.bak`, `/var/www/html/robots.txt`.
- Attaques (doivent échouer) : connexion avec admin123 ; lecture de la sauvegarde via l'index puis connexion. Fonctionnel : connexion admin avec le mot de passe défini dans users.conf ; la page d'accueil répond. Renforcements : `robots.txt` ne révèle plus `/gestion/` ; en-tête `X-Frame-Options` ou `Content-Security-Policy: frame-ancestors` configuré (fichier de conf Apache).
- `requires: ["initiation"]`, difficulté 1, XP 150, id `boulangerie` (P5-R6).
- [ ] `solution.test.ts` complet (2 chemins, correctif de référence validé, version d'origine refusée, chaque attaque échoue sur le correctif) ; test route 403 pour une mission verrouillée et e2e de la redirection (P5-R4).
- [ ] Commit `feat(missions): mission 1 — la boulangerie en ligne`.

### Task 7 : ~~mission 2 — « Le cabinet vétérinaire »~~ — RETIRÉE (P5-R17)

> Retirée de la V1 : un contrôle de sécurité automatique a interrompu la génération de son contenu. L'infrastructure déjà écrite (sql.js, analyse du source) est conservée sur la branche locale `wip/mission-2-infra`, non fusionnée. Décision laissée à l'utilisateur.

<details><summary>Spécification d'origine</summary>


Infrastructure inchangée (sql.js injecté P5-R3, analyse du source `app.py`, plafond `MAX_RUN_FIX_CHECKS` à ajouter avant ces mondes plus coûteux). Contenu : cible `10.10.2.10` ; formulaire de connexion vulnérable à l'injection SQL classique ; recherche `/animaux?nom=` vulnérable (UNION) qui permet de lire une table `notes_internes` oubliée contenant le mot de passe en clair d'un compte administrateur (pas de cassage de hachage). Chemins : `contournement-connexion` ; `union-notes-internes` (lecture de la note puis connexion normale). Correction : requêtes paramétrées dans `app.py`, `DEBUG = False` (renforcement), suppression de la table/note (renforcement). Fonctionnel : connexion normale et recherche « Rex ». `requires: ["boulangerie"]`, difficulté 2, XP 250, id `veterinaire`.
- [ ] Tests d'analyse (Review Focus 5) ; `solution.test.ts` ; chargement sql.js navigateur + serveur.
- [ ] Commit `feat(missions): mission 2 — injection SQL au cabinet vétérinaire`.

</details>

### Task 8 : Mission 3 — « Le serveur oublié » (redéfinie, P5-R11 ; devient la 2ᵉ mission après l'initiation et la boulangerie)

Cible `10.10.3.10` (`srv-sauvegarde.local`) : FTP 21 (anonyme activé, `pub/notes-migration.txt` mentionnant l'utilisateur `deploy`, le motif de mot de passe utilisé « Deploy<année>! » et l'ancienne clé `pub/old/deploy_id_rsa`), SSH 22 (`PasswordAuthentication yes`, compte `deploy` / `Deploy2023!`), HTTP 80 (page Apache par défaut). Flag dans `/home/deploy/flag.txt`. Chemins : `cle-ftp` (`get` de la clé puis `ssh -i`) ; `mot-de-passe-devine` (connexion SSH par mot de passe déduit des notes). Correction : `/etc/vsftpd.conf` (`anonymous_enable=NO`), `/home/deploy/.ssh/authorized_keys` (retirer l'ancienne clé), `/etc/ssh/sshd_config` (`PasswordAuthentication no`) ou nouveau mot de passe fort via `/etc/cyberlab/passwords`. Fonctionnel : le compte FTP local `sauvegarde` peut toujours se connecter ; SSH répond. Renforcement : `PermitRootLogin no`. `requires: ["boulangerie"]` (P5-R17), ordre 2, difficulté 2, XP 250, id `serveur-oublie`. Clés construites avec `sshPublicKey()`.
- [ ] `solution.test.ts` complet.
- [ ] Commit `feat(missions): mission 3 — le serveur oublié`.

### Task 9 : Parcours complet de bout en bout

- [ ] `e2e/campagne.spec.ts` (desktop + mobile, peut être marqué lent) : nouveau compte ; initiation + correction ; mission 1 (verrouillée avant, débloquée après) ; mission 2 ; mission 3 ; XP totale et rang final attendus ; une reprise en cours de mission 3 (après `ssh`) restaure l'invite distante.
- [ ] Commit `test(e2e): campagne complète`.
