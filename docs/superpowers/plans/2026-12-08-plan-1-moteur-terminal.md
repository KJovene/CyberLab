# CyberLab — Plan 1 : moteur de simulation, terminal et mission d'initiation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Une application Next.js où l'on joue la mission d'initiation de bout en bout dans un terminal simulé (lire ses instructions, scanner, visiter le site, se connecter, valider le flag), sur ordinateur et sur mobile.

**Architecture:** Le moteur (`src/engine/`) est du TypeScript pur, synchrone et sans dépendance à React/Next : monde simulé (machines, système de fichiers virtuel, services), shell (analyseur + session), commandes enregistrées dans un registre, journal d'événements. Une mission (`src/missions/<id>/`) est un fichier de données typé que le moteur instancie dans une `MissionRun`. L'interface (`src/components/`) affiche la partie et transmet les commandes. Dans ce plan, le moteur tourne sur le thread principal ; le plan 3 le déplacera dans un worker sans changer son API.

**Tech Stack:** Next.js (App Router, dernière version stable) · TypeScript strict · Tailwind CSS · Vitest + Testing Library (jsdom) · Playwright.

**Spec:** `docs/superpowers/specs/2026-12-08-cyberlab-design.md`

## Feuille de route (plans successifs)

| Plan | Contenu | Résultat utilisable |
|---|---|---|
| **1 (ce plan)** | Moteur, shell, commandes de base, nmap, curl, HTTP déclaratif, format de mission, initiation, terminal responsive | L'initiation se joue dans le navigateur (sans compte, sans sauvegarde) |
| 2 | Direction visuelle : maquettes validées par l'utilisateur, puis habillage de l'appli et finition de l'UX mobile du terminal | L'appli a son identité, mobile soigné |
| 3 | Exécution du code : workers, Pyodide auto-hébergé, isolation cross-origin, pont synchrone, `input()`, `python`/`js`, `requests`/`socket`/`fetch` simulés, Atelier (fichiers en local) | Scripts Python/JS dans l'Atelier et contre les cibles |
| 4 | Comptes et sauvegarde : Better Auth, SQLite/Drizzle, fichiers, progression, parties en cours, XP, rangs, déblocage, tableau de bord | Progression et scripts sauvegardés sur le compte |
| 5 | Phase de correction et débrief, cibles Python (mission 2), outils gobuster/hydra/ssh/ftp/nc/john, missions 1 à 3 | Les 4 missions complètes |
| 6 | Mise en ligne : Dockerfile, en-têtes de production, déploiement Coolify en HTTPS, test sur vrai téléphone | Accessible depuis le téléphone |

## Global Constraints

- Interface **en français** ; sorties des outils simulés **en anglais**, au format des vrais outils (nmap 7.94SVN, curl, bash).
- Lancement local : `npm run dev` (npm, pas pnpm/yarn).
- `src/engine/` n'importe jamais React, Next, ni `src/components/` / `src/app/`. Il n'importe pas non plus `src/missions/` (ce sont les missions qui importent le moteur).
- Progression validée sur les **événements du monde simulé**, jamais sur le texte exact d'une commande.
- Commande inconnue → `bash: <nom>: command not found` + ligne `(CyberLab) Tape « help » pour voir les commandes disponibles.`, code de sortie 127.
- Option non simulée → `<outil>: option '<opt>' non simulée dans CyberLab. Tape « man <outil> » pour les options disponibles.`, code de sortie 2. Jamais de faux résultat.
- Format des flags : `CYBERLAB{...}`. La comparaison ignore les espaces autour.
- Machine du joueur : hôte `kali`, IP `10.10.0.2`, utilisateur `recrue`, dossier personnel `/home/recrue`, invite `recrue@kali:<cwd>$ ` (`~` pour le dossier personnel).
- Le moteur est déterministe : horloge injectée (`clock: () => Date`) et latences calculées sans `Math.random`.
- Mobile : cibles tactiles ≥ 44 px, champ du terminal avec `autocapitalize="off" autocorrect="off" spellcheck={false} autoComplete="off"`.
- TypeScript `strict: true`. Aucun secret dans le dépôt (public).

## Review Focus

1. **Saisies « bizarres » dans le terminal** (ligne vide, espaces seuls, guillemet non fermé, `|` en fin de ligne) : message d'erreur bash réaliste, jamais d'exception qui casse la partie → tests dans la tâche 3 et la tâche 4.
2. **Chemins limites** (`cd ..` à la racine, `cat` sur un dossier, fichier absent, `~`, chemins relatifs avec `..`) : erreurs au format bash → tests dans la tâche 2 et la tâche 4.
3. **Cible injoignable ou mal écrite** (`nmap 10.10.0.99`, `curl http://inconnu`, port fermé) : messages identiques aux vrais outils → tests dans les tâches 6 et 7.
4. **Mauvais flag soumis, ou flag avec espaces / retour à la ligne** : refusé ou accepté proprement, objectif non validé à tort → test dans la tâche 8.
5. **Clavier virtuel mobile** : la barre de touches insère au curseur sans fermer le clavier ; l'historique ↑/↓ fonctionne depuis la barre → tests dans la tâche 10 et e2e mobile de la tâche 11.

---

## Structure des fichiers

```
src/engine/
  events/eventLog.ts         GameEvent (union) + EventLog
  world/types.ts             World, Host, Service, Account, HttpRequest/HttpResponse
  world/vfs.ts               Vfs : système de fichiers virtuel d'une machine
  world/network.ts           resolveHost(world, nameOrIp), latencyMs(ip)
  shell/parser.ts            parseLine(line) → ParsedLine
  shell/session.ts           ShellSession : cwd, historique, exécution (pipes, redirections)
  shell/complete.ts          complete(session, line) → suggestions
  commands/types.ts          Command, CommandContext, CommandResult
  commands/registry.ts       CommandRegistry + createDefaultRegistry()
  commands/fs.ts             ls, cd, pwd, cat
  commands/text.ts           echo, grep, head, tail, base64, whoami, id, clear, history
  commands/help.ts           help, man (aide en français)
  commands/net/ping.ts       ping
  commands/net/nmap.ts       nmap
  commands/net/curl.ts       curl
  commands/game.ts           submit, hint
  services/http.ts           HttpService déclaratif (fichiers statiques du VFS + routes TS)
  game/missionTypes.ts       MissionDefinition, Objective, FlagPath
  game/missionRun.ts         MissionRun
src/missions/
  index.ts                   registre des missions
  00-initiation/mission.ts   définition
  00-initiation/world.ts     fabrique du monde
  00-initiation/content.ts   textes et fichiers (HTML, notes)
  00-initiation/solution.test.ts
src/components/terminal/Terminal.tsx, KeyBar.tsx, useTerminal.ts
src/components/mission/MissionScreen.tsx, MissionPanel.tsx, ObjectivesPanel.tsx, MobileTabs.tsx
src/app/page.tsx, src/app/missions/[id]/page.tsx
e2e/initiation.spec.ts
```

Les tests unitaires vivent à côté du code (`*.test.ts(x)`).

---

### Task 1 : Socle du projet

**Files:**
- Create : projet Next.js à la racine du dépôt (le dépôt contient déjà `LICENSE` et `docs/`), `vitest.config.ts`, `playwright.config.ts`, `src/engine/sanity.test.ts`, `README.md`, `.env.example` (vide, commenté)
- Modify : `.gitignore` (ajouter `.env*`, sauf `.env.example`, et `test-results/`, `playwright-report/`)

**Interfaces:**
- Produces : scripts npm `dev`, `build`, `test` (vitest run), `test:watch`, `e2e` (playwright test), `lint`, `typecheck` (`tsc --noEmit`). Alias d'import `@/*` → `src/*`.

- [ ] **Step 1 : Générer le projet** dans un dossier temporaire puis déplacer son contenu à la racine (create-next-app refuse un dossier non vide) : `npx create-next-app@latest /tmp/cyberlab-scaffold --ts --tailwind --eslint --app --src-dir --import-alias "@/*" --use-npm --no-turbopack` (si l'option `--no-turbopack` n'existe plus, l'omettre). Copier tout sauf `.git` et `README.md` à la racine.
- [ ] **Step 2 : Installer les outils de test** : `npm i -D vitest @vitejs/plugin-react jsdom @testing-library/react @testing-library/user-event @testing-library/jest-dom @playwright/test` puis `npx playwright install chromium webkit`.
- [ ] **Step 3 : Configurer Vitest** (`vitest.config.ts`) : environnement `node` par défaut, `jsdom` pour `src/components/**`, alias `@`. Playwright : `webServer` = `npm run dev` sur le port 3000, deux projets : `desktop` (Desktop Chrome) et `mobile` (iPhone 14, moteur webkit).
- [ ] **Step 4 : Écrire `src/engine/sanity.test.ts`** : `expect(1 + 1).toBe(2)`. Lancer `npm test` → PASS. Lancer `npm run typecheck` et `npm run build` → sans erreur.
- [ ] **Step 5 : README** : nom, une phrase de description, `npm install`, `npm run dev`, `npm test`, `npm run e2e`, et la mention « évite d'ouvrir `src/missions/` pour garder la surprise ».
- [ ] **Step 6 : Commit** `chore: socle Next.js, Vitest et Playwright`.

---

### Task 2 : Événements, types du monde et système de fichiers virtuel

**Files:**
- Create : `src/engine/events/eventLog.ts`, `src/engine/world/types.ts`, `src/engine/world/vfs.ts`, `src/engine/world/vfs.test.ts`, `src/engine/events/eventLog.test.ts`

**Interfaces:**
- Produces :
  - `type GameEvent =`
    `| { type: 'command_run'; name: string }`
    `| { type: 'file_read'; host: string; path: string }`
    `| { type: 'host_discovered'; host: string }`
    `| { type: 'port_discovered'; host: string; port: number }`
    `| { type: 'http_request'; host: string; port: number; method: string; path: string; status: number }`
    `| { type: 'login_success'; host: string; service: string; user: string }`
    `| { type: 'flag_submitted'; correct: boolean }`
    `| { type: 'hint_used'; objectiveId: string; level: number }`
  - `class EventLog { emit(e: GameEvent): void; all(): readonly GameEvent[]; some(pred: (e: GameEvent) => boolean): boolean; subscribe(fn: (e: GameEvent) => void): () => void }`
  - `type VNode = { kind: 'file'; content: string } | { kind: 'dir'; children: Map<string, VNode> }`
  - `class VfsError extends Error { code: 'ENOENT' | 'EISDIR' | 'ENOTDIR' | 'EEXIST' }`
  - `class Vfs { static fromRecord(files: Record<string, string>, dirs?: string[]): Vfs; resolve(cwd: string, path: string, home: string): string; stat(abs: string): 'file' | 'dir' | null; read(abs: string): string; list(abs: string): string[]; write(abs: string, content: string, append?: boolean): void; mkdirp(abs: string): void }` — `fromRecord` crée les dossiers parents automatiquement ; `list` renvoie les noms triés.
  - Dans `world/types.ts` :
    `interface HttpRequest { method: string; path: string; query: Record<string,string>; headers: Record<string,string>; body: string; form: Record<string,string> }`
    `interface HttpResponse { status: number; headers: Record<string,string>; body: string }`
    `interface ServiceContext { host: Host; world: World; emit: (e: GameEvent) => void }`
    `interface Service { port: number; protocol: 'tcp'; name: string; version: string; handleHttp?: (req: HttpRequest, ctx: ServiceContext) => HttpResponse }`
    `interface Account { user: string; password: string }`
    `interface Host { ip: string; hostname: string; os: string; up: boolean; vfs: Vfs; services: Service[]; accounts: Account[] }`
    `interface World { hosts: Host[]; attacker: Host; clock: () => Date }` — `hosts` contient aussi l'attaquant (il répond au ping et apparaît dans un scan du /24).

- [ ] **Step 1 : Tests du VFS** (`vfs.test.ts`) :
  - `resolve('/home/recrue', 'notes/../mission.txt', '/home/recrue')` → `'/home/recrue/mission.txt'`
  - `resolve('/', '..', '/home/recrue')` → `'/'` ; `resolve('/etc', '~', '/home/recrue')` → `'/home/recrue'` ; `resolve('/etc', '~/a', '/home/recrue')` → `'/home/recrue/a'`
  - `fromRecord({'/home/recrue/mission.txt': 'x'})` puis `stat('/home')` → `'dir'`, `read('/home/recrue/mission.txt')` → `'x'`
  - `read('/home')` lève `VfsError` code `EISDIR` ; `read('/nope')` → `ENOENT` ; `list('/home/recrue/mission.txt')` → `ENOTDIR`
  - `fromRecord` crée toujours `/tmp` ; `write('/tmp/a', 'b')` puis `write('/tmp/a', 'c', true)` → `read('/tmp/a')` = `'bc'`
  - `write('/absent/a', 'x')` lève `ENOENT` (le dossier parent n'est pas créé implicitement)
- [ ] **Step 2 : Tests de l'EventLog** : `emit` puis `all()` dans l'ordre ; `some` ; `subscribe` reçoit les événements et la fonction renvoyée désabonne.
- [ ] **Step 3 : Lancer** `npx vitest run src/engine/world src/engine/events` → FAIL (modules absents).
- [ ] **Step 4 : Implémenter** `eventLog.ts`, `types.ts`, `vfs.ts` selon les signatures.
- [ ] **Step 5 : Relancer** → PASS.
- [ ] **Step 6 : Commit** `feat(engine): événements, types du monde et VFS`.

---

### Task 3 : Analyseur de ligne de commande

**Files:**
- Create : `src/engine/shell/parser.ts`, `src/engine/shell/parser.test.ts`

**Interfaces:**
- Produces : `type ParsedLine = { ok: true; pipeline: string[][]; redirect?: { path: string; append: boolean } } | { ok: false; error: string }` ; `parseLine(line: string): ParsedLine`. Ligne vide ou blanche → `{ ok: true, pipeline: [] }`.

- [ ] **Step 1 : Tests** :
  - `parseLine('ls -la /etc')` → pipeline `[['ls','-la','/etc']]`
  - `parseLine('echo "a b" \'c d\' e\\ f')` → `[['echo','a b','c d','e f']]`
  - `parseLine('cat f | grep x | head -n 2')` → 3 commandes
  - `parseLine('echo hi > out.txt')` → redirect `{ path: 'out.txt', append: false }` ; `>>` → `append: true`
  - `parseLine('   ')` → `{ ok: true, pipeline: [] }`
  - `parseLine('echo "abc')` → `{ ok: false, error: 'bash: unexpected EOF while looking for matching `"\'' }`
  - `parseLine('ls |')` et `parseLine('| ls')` → `{ ok: false, error: "bash: syntax error near unexpected token `|'" }`
  - `parseLine('echo >')` → `{ ok: false, error: "bash: syntax error near unexpected token `newline'" }`
  - `parseLine('echo a|grep a')` → 2 commandes (pas d'espace nécessaire autour de `|`)
- [ ] **Step 2 : Lancer** → FAIL.
- [ ] **Step 3 : Implémenter** `parseLine` : un seul passage caractère par caractère (état : hors guillemets / simple / double ; `\` échappe le caractère suivant hors guillemets simples). Les opérateurs `|`, `>`, `>>` ne sont reconnus qu'hors guillemets.
- [ ] **Step 4 : Relancer** → PASS.
- [ ] **Step 5 : Commit** `feat(engine): analyseur de commandes`.

---

### Task 4 : Session shell, registre et commandes de fichiers

**Files:**
- Create : `src/engine/commands/types.ts`, `src/engine/commands/registry.ts`, `src/engine/shell/session.ts`, `src/engine/commands/fs.ts`, `src/engine/shell/session.test.ts`, `src/engine/commands/fs.test.ts`, `src/engine/testing/fixtures.ts`

**Interfaces:**
- Consumes : `Vfs`, `World`, `Host`, `EventLog`, `parseLine` (tâches 2–3).
- Produces :
  - `interface GameHooks { submitFlag(flag: string): boolean; requestHint(): { objectiveLabel: string; level: number; text: string } | null }`
  - `interface CommandContext { argv: string[]; stdin: string; session: ShellSession; world: World; host: Host; events: EventLog; game?: GameHooks }`
  - `interface CommandResult { stdout: string; stderr?: string; exitCode: number; clear?: boolean }`
  - `interface Command { name: string; summary: string /* une ligne, en français */; manual: string /* aide détaillée en français */; run(ctx: CommandContext): CommandResult }`
  - `class CommandRegistry { register(c: Command): void; get(name: string): Command | undefined; names(): string[] }` ; `createDefaultRegistry(): CommandRegistry` (enrichi à chaque tâche suivante).
  - `interface ExecOutput { stdout: string; stderr: string; exitCode: number; clear: boolean }`
  - `class ShellSession { constructor(opts: { world: World; events: EventLog; registry: CommandRegistry; game?: GameHooks }); cwd: string; readonly home: string; readonly user: string; history: string[]; prompt(): string; execute(line: string): ExecOutput }`
  - `fixtures.ts` : `makeTestWorld(): World` (attaquant `kali` 10.10.0.2 avec `/home/recrue/mission.txt` = `"Bienvenue"` et `/home/recrue/notes/todo.txt` = `"scanner\nvisiter\n"` ; une cible `web01.test.local` 10.10.0.10 avec services ssh 22 et http 80) et `makeSession(world?)`.
- Comportement d'`execute` : ajoute la ligne non vide à `history` ; émet `command_run` pour chaque commande ; chaîne `stdout` → `stdin` dans un pipeline ; avec redirection, écrit le `stdout` final dans le VFS de l'attaquant (chemin résolu depuis `cwd`) et renvoie `stdout: ''`. Les erreurs du parseur vont dans `stderr` avec `exitCode` 2.

- [ ] **Step 1 : Tests de session** :
  - `prompt()` → `'recrue@kali:~$ '` ; après `cd /etc` → `'recrue@kali:/etc$ '`
  - `execute('foo')` → `stderr` = `"bash: foo: command not found\n(CyberLab) Tape « help » pour voir les commandes disponibles."`, `exitCode` 127
  - `execute('')` → tout vide, `exitCode` 0, `history` inchangé
  - `execute('echo "abc')` → `exitCode` 2, `stderr` contient `unexpected EOF`
  - `execute('cat notes/todo.txt > copie.txt')` puis `execute('cat copie.txt')` → `stdout` = `"scanner\nvisiter\n"`
  - `execute('cat ~/mission.txt')` émet `file_read` `{ host: '10.10.0.2', path: '/home/recrue/mission.txt' }`
- [ ] **Step 2 : Tests des commandes de fichiers** (`fs.test.ts`) :
  - `ls` à `~` → `"mission.txt\nnotes\n"` ; `ls -la` contient `drwxr-xr-x` et `-rw-r--r--` ; `ls /nope` → `stderr` `"ls: cannot access '/nope': No such file or directory"`, `exitCode` 2
  - `cd nope` → `"bash: cd: nope: No such file or directory"`, `exitCode` 1 ; `cd mission.txt` → `"bash: cd: mission.txt: Not a directory"` ; `cd` sans argument → `~` ; `cd ..` depuis `/` reste `/`
  - `pwd` → `"/home/recrue\n"`
  - `cat notes` → `"cat: notes: Is a directory"`, `exitCode` 1 ; `cat absent` → `"cat: absent: No such file or directory"` ; `cat a b` concatène
- [ ] **Step 3 : Lancer** → FAIL.
- [ ] **Step 4 : Implémenter** `types.ts`, `registry.ts`, `session.ts`, `fs.ts` (`ls` avec `-l`, `-a`, `-la`/`-al` ; toute autre option → message « option non simulée »), `fixtures.ts`.
- [ ] **Step 5 : Relancer** → PASS.
- [ ] **Step 6 : Commit** `feat(engine): session shell et commandes de fichiers`.

---

### Task 5 : Commandes texte, aide et complétion

**Files:**
- Create : `src/engine/commands/text.ts`, `src/engine/commands/help.ts`, `src/engine/shell/complete.ts`, `src/engine/commands/text.test.ts`, `src/engine/shell/complete.test.ts`
- Modify : `src/engine/commands/registry.ts` (enregistrer les nouvelles commandes)

**Interfaces:**
- Produces : `complete(session: ShellSession, line: string): { replacement: string; suggestions: string[] }` — complète le dernier mot : le premier mot sur les noms de commandes ; les mots suivants sur les chemins du VFS de l'attaquant (dossiers suffixés `/`) et sur les IP/noms des machines déjà découvertes (événements `host_discovered`/`port_discovered`). `replacement` = la ligne complétée jusqu'au plus long préfixe commun.

- [ ] **Step 1 : Tests** :
  - `echo a b` → `"a b\n"` ; `echo -n a` → `"a"`
  - `cat notes/todo.txt | grep vis` → `"visiter\n"` ; `grep -i SCAN notes/todo.txt` → `"scanner\n"` ; `grep zzz notes/todo.txt` → `exitCode` 1 ; options `-i`, `-v`, `-n` supportées
  - `head -n 1 notes/todo.txt` → `"scanner\n"` ; `tail -n 1` → `"visiter\n"`
  - `echo -n bonjour | base64` → `"Ym9uam91cg==\n"` ; `echo Ym9uam91cg== | base64 -d` → `"bonjour"`
  - `whoami` → `"recrue\n"` ; `id` → `"uid=1000(recrue) gid=1000(recrue) groups=1000(recrue)\n"`
  - `clear` → `clear: true` ; `history` liste numérotée au format `"    1  echo a b\n"`
  - `help` liste chaque commande avec son `summary` ; `man nmap` affiche le `manual` ; `man inconnu` → `"No manual entry for inconnu"`, `exitCode` 16
  - Complétion : `complete(s, 'nm')` → `replacement` `'nmap '` ; `complete(s, 'cat no')` → `'cat notes/'` ; `complete(s, 'cat ')` → `suggestions` `['mission.txt', 'notes/']` ; après un événement `host_discovered` `10.10.0.10`, `complete(s, 'curl 10.')` → `'curl 10.10.0.10'`
- [ ] **Step 2 : Lancer** → FAIL.
- [ ] **Step 3 : Implémenter.** Chaque `manual` est en français pour débutant : à quoi sert l'outil, 2–4 options courantes avec un exemple chacune.
- [ ] **Step 4 : Relancer** → PASS.
- [ ] **Step 5 : Commit** `feat(engine): commandes texte, aide et complétion`.

---

### Task 6 : Réseau, ping et nmap

**Files:**
- Create : `src/engine/world/network.ts`, `src/engine/commands/net/ping.ts`, `src/engine/commands/net/nmap.ts`, tests à côté
- Modify : `registry.ts`

**Interfaces:**
- Produces :
  - `resolveHost(world: World, target: string): Host | undefined` — par IP ou nom d'hôte (le nom figure aussi dans `/etc/hosts` de l'attaquant ; la résolution se fait sur `world.hosts`).
  - `latencyMs(ip: string): number` — déterministe, entre 0.2 et 1.5 ms (hachage simple de l'IP).
  - `parsePortSpec(spec: string): number[] | null` — `"22"`, `"22,80"`, `"20-25"`, `"-"` (1–65535) ; invalide → `null`.

- [ ] **Step 1 : Tests ping** : `ping -c 2 10.10.0.10` contient `"PING 10.10.0.10 (10.10.0.10) 56(84) bytes of data."`, 2 lignes `"64 bytes from 10.10.0.10: icmp_seq=1 ttl=64 time="`, et `"2 packets transmitted, 2 received, 0% packet loss"` ; émet `host_discovered`. Sans `-c`, 4 paquets. `ping 10.10.0.99` → `"4 packets transmitted, 0 received, 100% packet loss"`, `exitCode` 1. `ping inconnu` → `"ping: inconnu: Name or service not known"`, `exitCode` 2.
- [ ] **Step 2 : Tests nmap** :
  - `nmap 10.10.0.10` contient `"Starting Nmap 7.94SVN ( https://nmap.org ) at "`, `"Nmap scan report for web01.test.local (10.10.0.10)"`, `"Not shown: 998 closed tcp ports (reset)"`, une ligne d'en-tête `PORT   STATE SERVICE`, `"22/tcp open  ssh"`, `"80/tcp open  http"`, `"Nmap done: 1 IP address (1 host up) scanned in "` ; émet `host_discovered` et un `port_discovered` par port.
  - `nmap -sV 10.10.0.10` : en-tête `VERSION` et la `version` de chaque service sur sa ligne.
  - `nmap -p 80 10.10.0.10` : seulement le port 80, sans ligne « Not shown » ; `nmap -p 8080 10.10.0.10` → `"8080/tcp closed http-proxy"` (table de noms de services courants pour les ports fermés : 21 ftp, 22 ssh, 25 smtp, 80 http, 443 https, 3306 mysql, 8080 http-proxy ; sinon `unknown`).
  - `nmap 10.10.0.0/24` : un rapport par hôte up, `"Nmap done: 256 IP addresses (2 hosts up)"`. `nmap -sn 10.10.0.0/24` : `"Host is up"` par hôte, sans ports.
  - `nmap 10.10.0.99` → `"Note: Host seems down. If it is really up, but blocking our ping probes, try -Pn"` et `"(0 hosts up)"` ; avec `-Pn` sur un hôte absent → `"All 1000 scanned ports on 10.10.0.99 are in ignored states."`.
  - `nmap -O 10.10.0.10` → message « option non simulée », `exitCode` 2 ; `nmap` seul → texte d'usage court se terminant par `"(CyberLab) Tape « man nmap » pour l'aide en français."`.
  - Le temps « scanned in » et la date viennent de `world.clock` et de `latencyMs` (déterministes).
- [ ] **Step 3 : Lancer** → FAIL.
- [ ] **Step 4 : Implémenter** (options supportées : `-p`, `-sV`, `-sn`, `-Pn`, `-v` ignoré sans erreur ; CIDR `/24` uniquement ; on considère que les 1000 ports par défaut incluent tous les ports de service des cibles).
- [ ] **Step 5 : Relancer** → PASS.
- [ ] **Step 6 : Commit** `feat(engine): réseau simulé, ping et nmap`.

---

### Task 7 : Service HTTP déclaratif et curl

**Files:**
- Create : `src/engine/services/http.ts`, `src/engine/commands/net/curl.ts`, tests à côté
- Modify : `registry.ts`, `src/engine/testing/fixtures.ts` (la cible de test sert `/var/www/html/index.html` = `"<h1>Test</h1>"` et une route `POST /login`)

**Interfaces:**
- Produces :
  - `type HttpRoute = { method: string; path: string; handle: (req: HttpRequest, ctx: ServiceContext) => HttpResponse }`
  - `createHttpService(opts: { port?: number /* 80 */; version: string; webRoot?: string /* '/var/www/html' */; routes?: HttpRoute[] }): Service` — une route correspondante l'emporte ; sinon `GET`/`HEAD` sert le fichier `webRoot + path` lu **à chaque requête** dans le VFS de l'hôte (`/` → `index.html`) ; sinon 404 avec la page d'erreur Apache. Ajoute les en-têtes `Server`, `Date` (depuis `world.clock`), `Content-Type`, `Content-Length`.
  - `parseUrl(raw: string): { host: string; port: number; path: string; query: Record<string,string> } | null` — accepte `10.10.0.10`, `http://10.10.0.10:8080/a?b=c` ; `https://` → `null` (non simulé dans ce plan, message dédié).

- [ ] **Step 1 : Tests HTTP** : `GET /` → 200, corps `"<h1>Test</h1>"` ; modifier `/var/www/html/index.html` dans le VFS puis refaire `GET /` → nouveau contenu (preuve que la correction par édition de fichiers fonctionnera) ; `GET /absent` → 404, corps contient `"<title>404 Not Found</title>"`.
- [ ] **Step 2 : Tests curl** :
  - `curl http://10.10.0.10/` → stdout = corps ; émet `http_request` `{ host: '10.10.0.10', port: 80, method: 'GET', path: '/', status: 200 }`
  - `curl -i 10.10.0.10` → commence par `"HTTP/1.1 200 OK\r\n"` puis en-têtes puis ligne vide puis corps ; `curl -I` → en-têtes seuls (méthode HEAD)
  - `curl -X POST -d "user=a&pass=b" http://10.10.0.10/login` → la route reçoit `form` `{ user: 'a', pass: 'b' }` ; `-d` sans `-X` implique `POST`
  - `curl -H "X-Test: 1" ...` → en-tête transmis ; `-s` accepté (aucun effet visible) ; `-L` suit une redirection 301/302 via `Location`
  - `curl http://inconnu/` → `"curl: (6) Could not resolve host: inconnu"`, `exitCode` 6 ; `curl http://10.10.0.10:8080/` → `"curl: (7) Failed to connect to 10.10.0.10 port 8080 after 0 ms: Couldn't connect to server"`, `exitCode` 7 ; `curl https://10.10.0.10/` → message « HTTPS non simulé dans cette mission », `exitCode` 1
  - `curl 10.10.0.10/` sur un hôte avec `up: false` → `exitCode` 7 aussi
- [ ] **Step 3 : Lancer** → FAIL.
- [ ] **Step 4 : Implémenter.**
- [ ] **Step 5 : Relancer** → PASS.
- [ ] **Step 6 : Commit** `feat(engine): service HTTP déclaratif et curl`.

---

### Task 8 : Format de mission, MissionRun, submit et hint

**Files:**
- Create : `src/engine/game/missionTypes.ts`, `src/engine/game/missionRun.ts`, `src/engine/commands/game.ts`, `src/engine/game/missionRun.test.ts`
- Modify : `registry.ts`

**Interfaces:**
- Consumes : `ShellSession`, `EventLog`, `World`, `createDefaultRegistry`.
- Produces :
  - `type Domain = 'bases' | 'web' | 'reseau'`
  - `interface Objective { id: string; label: string; guide?: string /* texte pédagogique affiché quand l'objectif devient l'objectif courant (initiation) */; isDone: (events: readonly GameEvent[]) => boolean; hints: [string, string, string] }`
  - `interface FlagPath { id: string; label: string; category: string; achieved: (events: readonly GameEvent[]) => boolean }`
  - `interface MissionDefinition { id: string; order: number; title: string; domain: Domain; difficulty: 1 | 2 | 3; xp: number; summary: string; briefing: string; objectives: Objective[]; flag: string; paths: FlagPath[]; debrief: string; createWorld: (clock: () => Date) => World }`
  - `type MissionPhase = 'attack' | 'captured'`
  - `class MissionRun { constructor(def: MissionDefinition, opts?: { clock?: () => Date }); readonly session: ShellSession; readonly events: EventLog; phase(): MissionPhase; objectives(): { id: string; label: string; done: boolean; current: boolean; guide?: string }[]; pathsAchieved(): string[]; hintsUsed(): number; execute(line: string): ExecOutput; requestHint(): { objectiveLabel: string; level: number; text: string } | null; subscribe(fn: () => void): () => void }`
  - Commandes : `submit <flag>` → correct : `"[+] Flag valide ! Mission accomplie."` ; faux : `"[-] Flag incorrect. Vérifie ce que tu as copié."`, `exitCode` 1 ; sans argument → `"usage: submit <flag>"`. `hint` → `"[Indice <level>/3 – <objectiveLabel>] <text>"` ou `"Tous les objectifs sont remplis, plus d'indice nécessaire."`. Hors mission (`game` absent) : `"submit: disponible uniquement pendant une mission"`.
  - `requestHint` donne le niveau suivant (1→2→3, puis répète le 3) pour l'objectif **courant** (le premier non fait) et émet `hint_used`.
  - `phase()` passe à `'captured'` dès qu'un `flag_submitted` correct existe. `subscribe` notifie à chaque événement.

- [ ] **Step 1 : Tests** avec une mission factice construite sur `makeTestWorld` (2 objectifs : « scanner » = `port_discovered` 80 ; « flag » = `flag_submitted` correct ; flag `CYBERLAB{test}` ; un chemin `p1` = `flag_submitted` correct) :
  - au départ : `phase()` `'attack'`, objectif 1 `current: true`, aucun `done`
  - `execute('nmap 10.10.0.10')` → objectif 1 `done`, objectif 2 `current`
  - `execute('submit CYBERLAB{faux}')` → `exitCode` 1, `phase()` reste `'attack'`
  - `execute('submit "  CYBERLAB{test}\n"')` → accepté, `phase()` `'captured'`, `pathsAchieved()` `['p1']`
  - `requestHint()` trois fois puis une quatrième → niveaux 1, 2, 3, 3 ; `hintsUsed()` = 4
  - deux `MissionRun` de la même définition ont des mondes indépendants (écrire un fichier dans l'un n'affecte pas l'autre)
- [ ] **Step 2 : Lancer** → FAIL.
- [ ] **Step 3 : Implémenter.**
- [ ] **Step 4 : Relancer** → PASS.
- [ ] **Step 5 : Commit** `feat(engine): format de mission, partie, submit et hint`.

---

### Task 9 : Mission 0 — Initiation « Premier contact »

**Files:**
- Create : `src/missions/00-initiation/{mission.ts,world.ts,content.ts,solution.test.ts}`, `src/missions/index.ts`

**Interfaces:**
- Consumes : `MissionDefinition`, `createHttpService`, `Vfs`, `MissionRun`.
- Produces : `missions: MissionDefinition[]` (triées par `order`) et `getMission(id: string): MissionDefinition | undefined` dans `src/missions/index.ts`. Id : `'initiation'`.

**Contenu (valeurs fixées par ce plan ; textes rédigés par l'implémenteur, en français, ton bienveillant, tutoiement) :**
- Entreprise fictive : **Studio Pixel**, petite agence web. Cible `web01.studiopixel.local`, IP `10.10.0.10`, services : `22/tcp ssh` version `OpenSSH 8.9p1 Ubuntu 3ubuntu0.10 (Ubuntu Linux; protocol 2.0)` ; `80/tcp http` version `Apache httpd 2.4.52 ((Ubuntu))`.
- Attaquant : `/home/recrue/mission.txt` (ordre de mission : Studio Pixel t'autorise à tester son site, IP fournie), `/etc/hosts` contenant `10.10.0.10 web01.studiopixel.local`.
- `index.html` contient un lien vers `/login` et le commentaire `<!-- TODO: retirer avant la mise en prod - compte de test : webadmin / Pixel2024! -->`.
- `GET /login` : formulaire HTML (champs `user`, `pass`). `POST /login` : vérifie le couple contre `/etc/webapp/users.conf` (lignes `user:password`, lu à chaque requête) ; succès → 200, page contenant le flag `CYBERLAB{premier_contact_reussi}` et émet `login_success` `{ host: '10.10.0.10', service: 'http', user }` ; échec → 401, `"Identifiants invalides"`.
- `difficulty: 1`, `xp: 100`, `domain: 'bases'`, `order: 0`.
- Objectifs (ids et conditions) :
  1. `lire-ordre` « Lire ton ordre de mission » : `file_read` de `/home/recrue/mission.txt` sur `10.10.0.2`
  2. `scanner` « Scanner la machine cible » : `port_discovered` host `10.10.0.10`, port 80
  3. `visiter` « Afficher la page d'accueil du site » : `http_request` host `10.10.0.10`, `path: '/'`, `status: 200`
  4. `connexion` « Te connecter à l'espace d'administration » : `login_success` host `10.10.0.10`
  5. `flag` « Valider le flag » : `flag_submitted` correct
- Chaque objectif a un `guide` qui explique le concept (ce qu'est un scan de ports, ce qu'est le code source HTML, pourquoi un commentaire oublié est une faille…) et 3 indices, le dernier donnant la commande exacte (ex. `nmap 10.10.0.10`, `curl http://10.10.0.10/`, `curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login`).
- Chemin : `commentaire-html`, catégorie « Fuite d'information », atteint si `login_success` avec `user: 'webadmin'`.
- `debrief` : la faille (identifiants dans un commentaire HTML visible par tous), l'impact réel, les bonnes pratiques (ne jamais mettre de secrets dans le code envoyé au navigateur, revue avant mise en prod, changer le mot de passe exposé). La phase de correction viendra au plan 5.

- [ ] **Step 1 : Écrire `solution.test.ts`** qui joue la mission via `MissionRun` : `cat mission.txt` → `nmap 10.10.0.10` → `curl http://10.10.0.10/` (le stdout contient `webadmin / Pixel2024!`) → `curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login` (le stdout contient `CYBERLAB{premier_contact_reussi}`) → `submit CYBERLAB{premier_contact_reussi}`. Après chaque étape, l'objectif correspondant est `done`. À la fin : `phase()` `'captured'`, `pathsAchieved()` `['commentaire-html']`. Second test : mauvais mot de passe → 401 et objectif `connexion` non fait. Troisième test : chaque objectif a exactement 3 indices non vides et un `guide`.
- [ ] **Step 2 : Lancer** → FAIL.
- [ ] **Step 3 : Implémenter** la mission et le registre.
- [ ] **Step 4 : Relancer** `npm test` → tout PASS.
- [ ] **Step 5 : Commit** `feat(missions): mission d'initiation Premier contact`.

---

### Task 10 : Composant Terminal (desktop et mobile)

**Files:**
- Create : `src/components/terminal/{Terminal.tsx,KeyBar.tsx,useTerminal.ts,Terminal.test.tsx}`

**Interfaces:**
- Consumes : `MissionRun` (via `execute`, `session.prompt()`, `session.history`), `complete`.
- Produces : `<Terminal run={MissionRun} className?: string />`. `useTerminal(run)` gère : lignes affichées `{ kind: 'prompt' | 'stdout' | 'stderr'; text: string }[]`, valeur du champ, navigation dans l'historique, complétion, `clear`.

Comportement :
- Champ natif `<input>` (pas d'émulateur de terminal) avec les attributs mobiles des Global Constraints, police monospace ≥ 16 px (évite le zoom iOS), défilement automatique vers le bas.
- `Entrée` exécute ; `↑`/`↓` historique ; `Tab` complète (si plusieurs suggestions, les affiche sous forme de puces cliquables au-dessus du champ) ; `Ctrl+C` abandonne la ligne (affiche `^C`) ; `Ctrl+L` efface.
- `KeyBar` (affichée sous 768 px de large) : boutons `Tab`, `↑`, `↓`, `Ctrl+C`, `|`, `-`, `/`, `>`, `~`. Un bouton insère au curseur ou déclenche l'action, puis rend le focus au champ (`onPointerDown` + `preventDefault` pour ne pas fermer le clavier).
- `stderr` affiché dans une couleur distincte ; l'invite reprend `session.prompt()`.

- [ ] **Step 1 : Tests (Testing Library)** avec une `MissionRun` de l'initiation :
  - taper `whoami` + Entrée → la ligne `recrue` apparaît, le champ est vidé
  - après deux commandes, `↑` remet la dernière, `↑↑` l'avant-dernière, `↓` revient
  - taper `nm` + Tab → champ = `nmap `
  - `clear` vide l'affichage
  - clic sur le bouton `|` de la KeyBar avec le curseur au milieu de `cat a  grep b` (position 6) → `cat a | grep b`, le champ garde le focus
  - le champ a `autocapitalize="off"` et `spellcheck="false"`
- [ ] **Step 2 : Lancer** `npx vitest run src/components` → FAIL.
- [ ] **Step 3 : Implémenter.**
- [ ] **Step 4 : Relancer** → PASS.
- [ ] **Step 5 : Commit** `feat(ui): terminal avec historique, complétion et barre de touches mobile`.

---

### Task 11 : Écran de mission, page d'accueil et tests de bout en bout

**Files:**
- Create : `src/components/mission/{MissionScreen.tsx,MissionPanel.tsx,ObjectivesPanel.tsx,MobileTabs.tsx}`, `src/app/missions/[id]/page.tsx`, `e2e/initiation.spec.ts`
- Modify : `src/app/page.tsx`, `src/app/layout.tsx` (`lang="fr"`, titre « CyberLab », viewport `width=device-width, initial-scale=1, viewport-fit=cover`)

**Interfaces:**
- Consumes : `getMission`, `missions`, `MissionRun`, `<Terminal>`.
- Produces : routes `/` et `/missions/[id]` (`notFound()` si l'id est inconnu).

Comportement :
- `/` : titre, une phrase d'accroche, liste des missions (titre, domaine, difficulté en étoiles, résumé) avec lien. Style sobre et fonctionnel (l'habillage viendra au plan 2).
- `MissionScreen` (client) crée une `MissionRun` au montage et se réabonne via `subscribe` pour rafraîchir objectifs et phase.
- **≥ 1024 px** : terminal à gauche (≈ 2/3), panneau à droite avec briefing repliable, objectifs (case cochée, objectif courant mis en avant avec son `guide`), bouton « Demander un indice » (affiche le texte de l'indice dans le panneau).
- **< 1024 px** : onglets fixés en bas (`MobileTabs`) : **Mission** (briefing + guide courant), **Terminal**, **Objectifs** (objectifs + indice) ; un seul panneau visible à la fois ; hauteur en `100dvh` pour que le clavier virtuel ne masque pas le champ ; respect de `env(safe-area-inset-bottom)`.
- Quand `phase()` devient `'captured'` : bandeau « Mission accomplie » + débrief (texte de `debrief`) + bouton « Rejouer » qui recrée une `MissionRun`.

- [ ] **Step 1 : Écrire `e2e/initiation.spec.ts`** (exécuté dans les projets `desktop` et `mobile`) :
  - ouvrir `/`, cliquer sur la mission d'initiation
  - (mobile) aller dans l'onglet Terminal
  - taper les 5 commandes de la solution (tâche 9) ; vérifier que la sortie de `curl http://10.10.0.10/` contient `Pixel2024!`
  - vérifier le bandeau « Mission accomplie » et que les 5 objectifs sont cochés (onglet Objectifs sur mobile)
  - cliquer « Rejouer » → terminal vide, aucun objectif coché
  - (mobile) utiliser la barre de touches : taper `cat mission.txt`, puis appuyer sur `↑` de la KeyBar → le champ contient `cat mission.txt`
  - `/missions/inexistante` → page 404
- [ ] **Step 2 : Lancer** `npm run e2e` → FAIL.
- [ ] **Step 3 : Implémenter** l'écran, les panneaux, les onglets et les pages.
- [ ] **Step 4 : Relancer** `npm run e2e` → PASS sur les deux projets. Lancer aussi `npm test`, `npm run typecheck`, `npm run lint`, `npm run build` → sans erreur.
- [ ] **Step 5 : Vérification visuelle** : lancer `npm run dev`, capturer l'écran de mission en 1440×900 et en 390×844, vérifier qu'aucun élément ne déborde et que le champ reste visible.
- [ ] **Step 6 : Commit** `feat(ui): écran de mission responsive, accueil et tests e2e`.
