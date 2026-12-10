# CyberLab — Plan 3 : exécution de Python et JavaScript, scripts et Atelier

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Exécuter du vrai Python (Pyodide) et du JavaScript dans le navigateur, sans figer l'interface ; une bibliothèque de scripts sauvegardée sur le compte ; un Atelier pour coder librement ; et dans les missions, des scripts qui attaquent les machines simulées (`requests`, `socket`, `fetch`).

**Architecture (choix du concepteur, affinant la conception §7.6) :**
- Le **moteur reste sur le thread principal** (pas de refonte de `MissionRun`).
- Le **code du joueur** s'exécute dans un **Web Worker** (Pyodide pour Python, `Function` isolée pour JS). Pour Python, les appels réseau sont **synchrones** côté script : le worker envoie la requête au thread principal puis attend avec `Atomics.wait` sur un `SharedArrayBuffer` ; le thread principal (jamais bloqué) traite la requête avec le moteur et réveille le worker. Même mécanisme pour `input()`. JS utilise un `fetch` asynchrone par messages.
- `SharedArrayBuffer` exige l'**isolation cross-origin** : en-têtes `Cross-Origin-Opener-Policy: same-origin` et `Cross-Origin-Embedder-Policy: require-corp` sur toutes les pages ; Pyodide est **auto-hébergé** (copié depuis le paquet npm vers `public/pyodide/`).
- **Arrêter** : interruption Pyodide (`setInterruptBuffer`) puis, si le script ne rend pas la main en 1 s, terminaison du worker (recréé à la demande). JS : terminaison directe du worker.
- **Rejouer une partie sans exécuter le code** : un script lancé en mission est enregistré comme une action `script` contenant ses **appels réseau** (requêtes HTTP, connexions TCP) et sa sortie texte (tronquée). La restauration et le serveur rejouent ces appels sur le moteur (événements, objectifs) ; **aucun code du joueur n'est jamais exécuté sur le serveur**.
- Les cibles web des missions restent en TypeScript dans ce plan (la mission 2 du plan 5 introduira les cibles Python exécutées par le moteur).
- Bibliothèque standard Python seulement en V1 (pas de paquets tiers chargés depuis un CDN) ; le module `requests` fourni est une **version CyberLab** compatible avec l'usage courant (`get`, `post`, `Session`, `.status_code`, `.text`, `.headers`, `.json()`, `.cookies`).

**Tech Stack:** Pyodide (npm `pyodide`) · Web Workers · SharedArrayBuffer/Atomics · CodeMirror 6 (`@codemirror/*`, `@uiw/react-codemirror` ou intégration directe) · Drizzle · Vitest (Pyodide sous Node pour tester les modules Python) · Playwright.

**Spec:** `docs/superpowers/specs/2026-12-08-cyberlab-design.md` §2 (objectifs 7–9), §7.6, §10 (risques 1–4)

## Global Constraints

- Aucun code utilisateur exécuté côté serveur, jamais.
- En-têtes COOP/COEP sur toutes les réponses HTML et JS de l'application, en dev comme en production ; aucune ressource tierce chargée par les pages (polices `next/font` déjà auto-hébergées).
- Pyodide chargé **à la demande** (première exécution Python), mis en cache par le navigateur, avec indicateur « Chargement de Python… ».
- Limites : fichier ≤ 100 Ko, ≤ 200 fichiers par utilisateur, chemin ≤ 120 caractères (`[A-Za-z0-9_./-]`, pas de `..`, pas de `/` initial), extensions `.py` ou `.js` ; sortie d'un script conservée dans une action ≤ 20 000 caractères (tronquée avec la mention `[sortie tronquée]`) ; ≤ 500 appels réseau par script (au-delà : erreur Python `ConnectionError('CyberLab : limite de 500 requêtes par script')`).
- Dans l'Atelier, le réseau n'existe pas : `requests.get(...)` lève `ConnectionError` avec un message français expliquant que le réseau simulé n'existe que pendant une mission.
- L'éditeur : police mono, 16 px, barre de symboles sur écran tactile (`( ) [ ] { } : = ' " # _` et Tab pour indenter de 4 espaces).
- Interface en français ; messages d'erreur Python laissés en anglais (traceback réel).

## Review Focus

1. **Boucle infinie** (`while True: pass`) en Python et en JS : l'interface reste réactive ; « Arrêter » rend la main en ≤ 2 s ; l'exécution suivante fonctionne → e2e tâches 1 et 4.
2. **`input()`** dans l'Atelier : la saisie apparaît dans la sortie, plusieurs `input()` successifs, et « Arrêter » pendant une attente de saisie → e2e tâche 4.
3. **Navigateur sans isolation cross-origin** (`crossOriginIsolated === false`, ex. en-tête manquant derrière un proxy) : message clair « Python indisponible sur cette page » plutôt qu'un plantage → test tâche 1.
4. **Script qui spamme le réseau** (10 000 requêtes) ou imprime 10 Mo : limites appliquées, pas de gel → tests tâches 2 et 5.
5. **Chemins de fichiers hostiles** (`../../etc/passwd`, `/abs`, nom vide, 300 caractères, autre utilisateur) → 400/404, rien d'écrit → tests tâche 3.

---

### Task 1 : Isolation cross-origin, Pyodide auto-hébergé et exécuteur de code

**Files:**
- Modify : `next.config.ts` (en-têtes), `package.json` (dépendance `pyodide`, script `postinstall`/`predev`/`prebuild` qui copie les fichiers nécessaires vers `public/pyodide/`), `.gitignore` (`public/pyodide/`)
- Create : `scripts/copy-pyodide.mjs`, `src/runtime/protocol.ts`, `src/runtime/sync-channel.ts`, `src/runtime/python.worker.ts`, `src/runtime/js.worker.ts`, `src/runtime/CodeRunner.ts`, `src/runtime/sync-channel.test.ts`, `src/runtime/CodeRunner.test.ts`, `e2e/runtime.spec.ts`

**Interfaces:**
- Produces :
  - `protocol.ts` : messages worker ⇄ principal : `{ type: "run"; lang: "python" | "js"; code: string; file: string; network: boolean }`, `{ type: "stdout" | "stderr"; text }`, `{ type: "input-request"; prompt }`, `{ type: "net"; call: NetCall }`, `{ type: "done"; exitCode: number; error?: string }`, `{ type: "ready" }`. `NetCall = { kind: "http"; host: string; port: number; method: string; path: string; headers: Record<string,string>; body: string } | { kind: "tcp"; host: string; port: number; send?: string }` ; `NetResult = { ok: true; status?: number; headers?: Record<string,string>; body?: string; banner?: string } | { ok: false; error: "refused" | "unreachable" | "unresolved" | "limit"; message: string }`.
  - `sync-channel.ts` : `SyncChannel` (côté worker : `request(payload): unknown` bloquant via `Atomics.wait`, réponse JSON écrite dans un `SharedArrayBuffer` de 1 Mo avec longueur + drapeau) et `serveSyncChannel(sab, handler)` côté principal ; réponses > capacité → erreur explicite.
  - `CodeRunner` (client) : `run(opts: { lang; code; file; network: ((call: NetCall) => NetResult) | null; onStdout(t); onStderr(t); onInputRequest(prompt): Promise<string> }): Promise<{ exitCode: number }>` ; `stop(): void` ; `status: "idle" | "loading" | "running"` + `onStatus` ; `isSupported(): boolean` (`crossOriginIsolated`).
  - Python : `sys.stdout`/`sys.stderr` redirigés (envoi par morceaux, ≤ 60 messages/s regroupés) ; `input()` → `input-request` bloquant ; `KeyboardInterrupt` sur Arrêter.

- [ ] **Step 1 : Tests** :
  - `sync-channel` (Node, vrais `Worker` de `node:worker_threads` ou deux contextes simulés) : aller-retour d'un objet JSON ; réponse trop grande → erreur
  - `CodeRunner.isSupported()` faux si `crossOriginIsolated` est faux ; `run` renvoie alors `exitCode` 1 et `onStderr("Python n'est pas disponible sur cette page (isolation cross-origin absente).")`
  - `e2e/runtime.spec.ts` (page de test interne `/_dev/runtime` **non liée** et rendue seulement si `NODE_ENV !== "production"`) : `print(sum(range(10)))` → `45` ; `while True: pass` puis Arrêter → l'UI répond et `print(1)` suivant affiche `1` ; `name = input("Nom ? "); print("Salut", name)` avec saisie « Kevin » → `Salut Kevin` ; JS `console.log(2+2)` → `4` ; `crossOriginIsolated` vaut `true` sur les pages de l'appli
- [ ] **Step 2 : Lancer** → FAIL. **Step 3 : Implémenter** (lire la doc Pyodide de la version installée : `loadPyodide({ indexURL: "/pyodide/" })`, `setStdin`, `setInterruptBuffer`). **Step 4 : Relancer** → PASS ; suite, typecheck, lint, build, e2e.
- [ ] **Step 5 : Commit** `feat(runtime): exécution Python et JS dans un worker isolé`.

---

### Task 2 : Modules réseau simulés pour les scripts et journal des scripts dans le moteur

**Files:**
- Create : `src/runtime/python/cyberlab_net.py` (source des modules `requests` et `socket` CyberLab, chargée comme chaîne), `src/runtime/python/net.test.ts` (Pyodide sous Node), `src/engine/net/netCalls.ts`, `src/engine/net/netCalls.test.ts`
- Modify : `src/runtime/python.worker.ts`, `src/runtime/js.worker.ts`, `src/engine/game/runActions.ts`, `src/engine/game/missionRun.ts`, `src/engine/game/missionRun.test.ts`

**Interfaces:**
- Consumes : `NetCall`/`NetResult` (tâche 1) ; services du moteur (`resolveHost`, `Service.handleHttp`).
- Produces :
  - `performNetCall(world: World, events: EventLog, call: NetCall): NetResult` (moteur, pur) — HTTP : même chemin que `curl` (événement `http_request`, cookies non gérés côté serveur simulé) ; TCP : hôte inconnu → `unresolved`, hôte down → `unreachable`, port sans service → `refused`, sinon `ok` avec `banner` (SSH : `SSH-2.0-<version OpenSSH>` ; HTTP : pas de bannière) et événement `port_discovered`.
  - `RunAction` gagne `{ type: "script"; lang: "python" | "js"; file: string; calls: NetCall[]; stdout: string; stderr: string; exitCode: number }`.
  - `MissionRun.beginScript(lang, file): void`, `MissionRun.netCall(call): NetResult` (exécute + mémorise l'appel ; > 500 → `{ ok:false, error:"limit" }`), `MissionRun.endScript(result: { stdout; stderr; exitCode }): void` (ajoute l'action + une entrée de transcription `prompt` + `python <file>` + sortie tronquée) ; `restore` rejoue une action `script` via `performNetCall` pour chaque appel, sans exécuter de code.
  - Python `requests` (module CyberLab) : `get/post/put/delete/head(url, params=, data=, headers=, json=, allow_redirects=True, timeout=)`, `Session()` avec cookies (en-tête `Set-Cookie` → `Cookie`), `Response(status_code, text, content, headers (insensible à la casse), json(), ok, url, cookies)` ; exceptions `requests.exceptions.ConnectionError` (+ alias `requests.ConnectionError`). `socket` CyberLab : `socket.socket(AF_INET, SOCK_STREAM)`, `settimeout`, `connect`, `connect_ex` (0 / 111 / 113), `recv` (bannière puis `b""`), `send`/`sendall` (ignoré sauf HTTP brut : requête HTTP complète transmise au service), `close`, gestionnaire de contexte ; `gethostbyname`. Les autres attributs du vrai `socket` restent disponibles quand c'est sans danger, sinon `NotImplementedError("non simulé dans CyberLab")`.
  - JS : `fetch(url, init)` (promesse) → `Response` minimal (`status`, `ok`, `headers.get`, `text()`, `json()`).

- [ ] **Step 1 : Tests** :
  - `performNetCall` sur le monde de l'initiation : GET `/` → 200 + événement ; TCP 22 → bannière `SSH-2.0-OpenSSH_8.9p1 Ubuntu-3ubuntu0.10` + `port_discovered` ; TCP 8080 → `refused` ; hôte `10.10.0.99` → `unreachable`
  - Python sous Node (bridge factice relié à `performNetCall`) : `requests.get("http://10.10.0.10/").status_code == 200` ; `"webadmin" in r.text` ; `requests.post(url, data={"user":"webadmin","pass":"Pixel2024!"})` → texte contenant le flag ; scanner de ports `connect_ex` sur 1–100 → ports `[22, 80]` ; `requests.get` dans l'Atelier (bridge absent) → `ConnectionError` avec le message français
  - `MissionRun` : `beginScript` + deux `netCall` + `endScript` → objectifs « scanner » et « visiter » faits ; `actions()` contient l'action `script` avec 2 appels ; `restore` reproduit les mêmes objectifs sans exécuter de code ; 501ᵉ appel → `limit` ; sortie de 30 000 caractères tronquée avec `[sortie tronquée]`
- [ ] **Step 2 : Lancer** → FAIL. **Step 3 : Implémenter.** **Step 4 : Relancer** → PASS ; suite, typecheck, lint.
- [ ] **Step 5 : Commit** `feat(runtime): requests, socket et fetch reliés au réseau simulé`.

---

### Task 3 : Bibliothèque de fichiers (serveur)

**Files:**
- Modify : `src/server/db/schema.ts` (+ migration), `src/server/progress.ts` si la validation des actions doit accepter `script` (schéma zod : `calls` ≤ 500, `stdout`/`stderr` ≤ 20 000)
- Create : `src/server/files.ts`, `src/server/files.test.ts`, `src/app/api/files/route.ts` (GET liste, POST création), `src/app/api/files/[...path]/route.ts` (GET, PUT contenu, PATCH renommer, DELETE), tests des routes

**Interfaces:**
- Produces :
  - Table `userFiles` (`userId`, `path`, `content`, `language` `"python" | "js"`, `createdAt`, `updatedAt` ; clé `(userId, path)`).
  - `listFiles(db, userId): Promise<{ path; language; updatedAt; size }[]>` (triés par chemin) ; `readFile(db, userId, path)` ; `writeFile(db, userId, path, content)` (crée ou remplace) ; `renameFile(db, userId, from, to)` ; `deleteFile(db, userId, path)` ; `validatePath(path): { ok: true; language } | { ok: false; error: string }`.
  - À l'inscription (ou à la première lecture d'une bibliothèque vide), deux exemples : `exemples/bonjour.py` (`print`, `input`) et `exemples/scan_ports.py` (scanner `socket.connect_ex` commenté en français, utilisable en mission).
  - Les actions `script` sont acceptées par l'API de progression et rejouées par le serveur (sans exécuter de code).

- [ ] **Step 1 : Tests** : création/lecture/liste/renommage/suppression ; chemins refusés (`../x.py`, `/x.py`, `a.txt`, vide, 121 caractères, `a/../b.py`) ; fichier de 100 001 octets → 413 ; 201ᵉ fichier → 409 ; l'utilisateur B ne lit ni ne liste les fichiers de A ; renommer vers un chemin existant → 409 ; routes 401 sans session ; une partie avec action `script` sauvegardée puis relue par le serveur donne les mêmes objectifs.
- [ ] **Step 2 : Lancer** → FAIL. **Step 3 : Implémenter.** **Step 4 : Relancer** → PASS ; suite, typecheck, lint.
- [ ] **Step 5 : Commit** `feat: bibliothèque de scripts sur le compte`.

---

### Task 4 : L'Atelier

**Files:**
- Create : `src/app/atelier/page.tsx`, `src/components/atelier/{Atelier.tsx,FileTree.tsx,CodeEditor.tsx,SymbolBar.tsx,OutputPanel.tsx,useLibrary.ts}`, tests à côté, `e2e/atelier.spec.ts`
- Modify : accueil (lien « Atelier » dans l'en-tête, à côté du pseudo)

**Interfaces:**
- Consumes : `CodeRunner` (tâche 1), API fichiers (tâche 3), composants UI (plan 2).
- Produces : `<CodeEditor value onChange language />` (CodeMirror 6, thème aux couleurs CyberLab, police mono 16 px, numéros de ligne, indentation 4 espaces, coloration Python/JS) ; `<SymbolBar onInsert />` (visible en `pointer: coarse`) ; `<OutputPanel lines onSubmitInput pendingPrompt />` ; `useLibrary()` (liste, ouvrir, créer, renommer, supprimer, enregistrer — enregistrement automatique 1 s après la dernière frappe, et à l'exécution).

Comportement :
- Ordinateur : arborescence à gauche, éditeur au centre, sortie en bas (ou à droite si large) ; barre d'actions : « Exécuter » (Ctrl+Entrée), « Arrêter », « Nouveau fichier », état d'enregistrement.
- Mobile : onglets Fichiers / Code / Sortie ; « Exécuter » toujours visible ; après une exécution, bascule automatique sur Sortie.
- Création : nom demandé dans un champ en ligne (pas de `prompt()` natif), extension obligatoire `.py`/`.js`, erreurs de validation affichées.
- Suppression : confirmation en deux temps.
- Bannière d'information quand `CodeRunner.isSupported()` est faux.

- [ ] **Step 1 : Tests** (jsdom pour l'arborescence, la barre de symboles et la sortie ; e2e pour le reste) :
  - `e2e/atelier.spec.ts` (desktop + mobile, compte de test) : la bibliothèque contient `exemples/bonjour.py` ; créer `algos/tri.py` avec un tri à bulles qui affiche `[1, 2, 3]` → Exécuter → sortie `[1, 2, 3]` ; recharger → le fichier est toujours là avec son contenu ; `input()` avec saisie ; boucle infinie + Arrêter ; renommer puis supprimer un fichier ; un nom invalide `../x.py` affiche une erreur ; `requests.get` dans l'Atelier affiche le message « réseau simulé seulement pendant une mission »
- [ ] **Step 2 : Lancer** → FAIL. **Step 3 : Implémenter.** **Step 4 : Relancer** → PASS ; suite, typecheck, lint, build, e2e.
- [ ] **Step 5 : Commit** `feat(ui): l'Atelier — éditeur, bibliothèque et exécution`.

---

### Task 5 : Scripts dans les missions (onglet Code et commandes `python` / `js`)

**Files:**
- Modify : `src/components/mission/{MissionScreen.tsx,MobileTabs.tsx}`, `src/components/terminal/{useTerminal.ts,Terminal.tsx}`, `src/engine/commands/registry.ts` (aide `python`/`js` dans `help`/`man`), `src/missions/00-initiation/content.ts` (une phrase du débrief signalant qu'on peut aussi automatiser l'attaque avec un script)
- Create : `src/components/mission/CodePanel.tsx`, `src/components/mission/useScriptRunner.ts`, `e2e/scripts-mission.spec.ts`

**Interfaces:**
- Consumes : `CodeRunner`, `MissionRun.beginScript/netCall/endScript`, `useLibrary`, `CodeEditor`.
- Produces :
  - Onglet **Code** (mobile : Mission · Terminal · Code · Objectifs ; ordinateur : bascule Terminal/Code au-dessus de la zone principale) avec la bibliothèque et l'éditeur ; « Exécuter » lance le fichier contre le réseau simulé de la mission et affiche la sortie **dans le terminal** (invite + `python <fichier>` puis sortie), en basculant sur le terminal.
  - Dans le terminal, `python <chemin>` et `js <chemin>` (chemins de la bibliothèque, relatifs ou sous `~/scripts/`) sont interceptés par l'interface avant le moteur : exécution asynchrone, saisie bloquée pendant l'exécution, Ctrl+C = Arrêter. `ls ~/scripts` liste la bibliothèque (copie en lecture seule injectée dans le système de fichiers virtuel au démarrage de la partie). Fichier introuvable → `python: can't open file '/home/recrue/scripts/x.py': [Errno 2] No such file or directory`, code 2.
  - `help`/`man python` expliquent en français comment écrire et lancer un script dans CyberLab.
  - L'action `script` est sauvegardée comme les autres et rejouée à la reprise (sortie réaffichée depuis l'action, réseau rejoué sans exécuter de code).

- [ ] **Step 1 : Tests** :
  - `e2e/scripts-mission.spec.ts` (desktop + mobile) : ouvrir l'initiation, onglet Code, ouvrir `exemples/scan_ports.py`, régler la cible sur `10.10.0.10`, Exécuter → le terminal affiche `22` et `80` ouverts et l'objectif « Scanner la machine cible » est coché ; dans le terminal `python exemples/scan_ports.py` fonctionne aussi ; recharger → la sortie du script et l'objectif sont toujours là ; `python inexistant.py` → message d'erreur réaliste ; un script `while True: pass` + Ctrl+C → terminal de nouveau utilisable
  - unitaires (jsdom, `CodeRunner` simulé) : `useScriptRunner` appelle `beginScript`, relaie les appels réseau à `netCall`, puis `endScript` avec la sortie ; la saisie du terminal est désactivée pendant l'exécution
- [ ] **Step 2 : Lancer** → FAIL. **Step 3 : Implémenter.** **Step 4 : Relancer** → PASS ; suite, typecheck, lint, build, e2e (tous projets).
- [ ] **Step 5 : Commit** `feat(ui): scripts Python et JS dans les missions`.
