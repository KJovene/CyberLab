# CyberLab — Plan 6 : finitions V1 et préparation de la mise en ligne

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Corriger les points reportés qui touchent l'utilisateur, durcir la configuration de production, et livrer un kit de déploiement (image Docker + documentation Coolify) prêt à l'emploi — **sans rien publier** : la mise en ligne elle-même reste une décision et une action de l'utilisateur.

**Architecture:** Aucun nouveau sous-système. Corrections ciblées (moteur, missions, UI), en-têtes et contrôles au démarrage pour la production, `Dockerfile` multi-étapes, route de santé, documentation en français.

**Tech Stack:** existant (Next.js 16, Better Auth, Drizzle/SQLite, Pyodide, Playwright) · Docker.

**Spec:** `docs/superpowers/specs/2026-12-08-cyberlab-design.md` (§5 contraintes de production, §8.1, §11) ; suivis `docs/superpowers/plans/2026-12-08-plan-{2,3,4,5}-suivi.md` (listes « à traiter avant la mise en ligne »).

## Global Constraints

- Ne rien déployer, ne rien pousser vers un serveur ou un registre, ne créer aucun compte externe. Construire et lancer l'image **localement** seulement.
- Aucun nouvel outil d'attaque simulé, aucune nouvelle mission (P5-R11/P5-R17 restent en vigueur).
- Aucun secret dans le dépôt ; `.env.example` documente toute nouvelle variable.
- Tous les tests existants restent verts (unitaires, e2e trois projets, build sans `BETTER_AUTH_SECRET`).
- Interface en français, tutoiement.

## Review Focus

1. Une configuration de production mal faite (secret manquant ou de test, `BETTER_AUTH_URL` absente, en-tête d'IP non configuré) doit être **signalée au démarrage**, jamais découverte par l'utilisateur au premier login raté.
2. Les en-têtes de sécurité ne doivent pas casser Pyodide (isolation cross-origin), les workers ni les polices.
3. L'image Docker doit démarrer sur une base vide (migrations), conserver les données dans un volume et répondre à la route de santé.

---

### Task 1 : Corrections d'exactitude et de fiabilité reportées

**Files:** `src/missions/shared/fixKit.ts` (+ tests), `src/components/atelier/useLibrary.ts`, `src/server/files.ts` + routes, e2e concernés.

- **Fuite de mots de passe courts (régression du plan 5)** : `secretsIn` vérifie aussi les mots de passe de moins de 8 caractères, mais ne compte que les occurrences **au-delà de celles déjà présentes dans le corps d'origine** du fichier (aucun faux positif sur un mot présent par hasard). Tests : `webadmin:Abc12!x` recopié dans le commentaire → refusé ; `Pain7!x` dans `LISEZMOI.txt`/`robots.txt` → refusé ; un mot court déjà présent dans la page d'origine ne déclenche rien.
- **Atelier, sauvegarde de sortie refusée** : une réponse 409/404 à une sauvegarde `keepalive` alors que la page reste ouverte passe par le même traitement qu'une sauvegarde normale (conflit affiché ou nouvel essai) — plus de perte silencieuse. Test.
- **Version renvoyée par PUT/POST** : renvoyer `r.updatedAt` de l'écriture au lieu de relire le fichier. Test.
- **Test e2e instable** (mobile, « le journal reste collé en bas… ») : trouver la cause et le rendre déterministe (exécuter la spec 5 fois de suite sans échec).
- **Campagne e2e** : assertion positive « verrouillée » pour la carte « Le serveur oublié » avant déblocage ; attendre la réponse PUT (`waitForResponse`) avant le rechargement ; localisateurs limités au contenu visible ; les specs existantes utilisent `e2e/helpers.ts` (suppression des copies).
- [ ] Tests, `npm test` ×2, typecheck, lint, build, `npm run e2e` → commit `fix: finitions V1 — exactitude et fiabilité`.

### Task 2 : Finitions de l'expérience

**Files:** `src/components/mission/{DebriefPanel.tsx,FixPanel.tsx}`, `src/components/home/{MissionCard.tsx,PlayerSummary.tsx}`, `src/server/progress.ts` (données du tableau de bord), `src/components/atelier/SymbolBar.tsx`, `src/components/mission/CodePanel.tsx`, tests.

- **Débrief** (§8.1) : « XP gagnée » de la mission (base + chemins + correction + renforcements, cohérente avec le serveur) et bouton « Mission suivante » quand une mission est débloquée ; si le flag est capturé sans correction validée, un encart invite à « Corriger la faille (+N XP possibles) ».
- **Tableau de bord** (§8.1) : sur chaque carte terminée, « Chemins trouvés : x/y » et « Correction ✓ » (ou « Correction à faire ») ; données issues de `getDashboard`.
- **Rang Expert inatteignable en V1** (XP max ≈ 950) : ajouter sous la barre de rang, au rang maximal atteignable, « D'autres missions arriveront » plutôt qu'un objectif impossible — ou abaisser les seuils ? **Choix : garder les seuils, afficher le message** quand toutes les missions sont terminées.
- **Barre de symboles** : jeu de touches selon le langage (`< > / = " !` pour HTML ; `= # [ ]` pour ini/texte ; l'existant pour Python/JS).
- **Éditeur mobile** de la correction et de l'onglet Code : hauteur adaptée à l'écran (`dvh`) plutôt qu'une hauteur fixe.
- **Formulations** : mentionner `a2enmod headers` dans l'explication de la boulangerie ; recommander dans le débrief du serveur oublié de changer aussi le mot de passe du NAS (lisible par l'intrus).
- [ ] Tests, vérifications, captures d'écran desktop/mobile relues → commit `feat(ui): finitions V1 — débrief, tableau de bord, édition mobile`.

### Task 3 : Durcissement de la configuration de production

**Files:** `next.config.ts`, `src/server/{startup.ts,auth.ts}`, `src/app/api/health/route.ts`, `src/app/dev/runtime/page.tsx`, `scripts/copy-pyodide.mjs`, `.env.example`, tests, e2e.

- **Démarrage en production** refuse de démarrer (message clair, code 1) si `BETTER_AUTH_URL` est absente ou n'est pas une URL `https://` (sauf `http://localhost`), ou si le secret est celui des tests e2e ; avertit si ni `AUTH_IP_HEADERS` ni `AUTH_TRUSTED_PROXIES` n'est défini (déjà fait — vérifier). Tests unitaires de `startServer`.
- **En-têtes** : `X-Content-Type-Options: nosniff` partout ; `Content-Security-Policy: frame-ancestors 'none'` (+ `X-Frame-Options: DENY`) pour les pages ; `Referrer-Policy: same-origin` ; CSP des scripts de worker resserrée : `connect-src` limité à `/pyodide/` (hôte + chemin, l'origine venant de `BETTER_AUTH_URL` au démarrage ou `'self'` à défaut en dev), `font-src 'none'`, `script-src` limité à `/_next/static/` et `/pyodide/`. Vérifier par la sonde existante (un `import()` de `/api/auth/get-session` depuis un worker échoue) et que Pyodide fonctionne toujours (e2e runtime).
- **Pyodide en cache** : servir sous `/pyodide/<version>/` avec `Cache-Control: public, max-age=31536000, immutable` (mettre à jour `indexURL` et la CSP).
- **Taille des corps** : `proxyClientMaxBodySize` cohérent avec `MAX_RUN_BODY_BYTES`.
- **Route de santé** `GET /api/health` → `{ ok: true }` sans session ni effet de bord (exclue de l'authentification par le proxy) ; utilisée par Docker.
- **`/dev/runtime`** : test qui prouve qu'elle renvoie 404 dans un build de production.
- [ ] Tests, build, `next start` local avec un secret jetable : vérifier les en-têtes avec `curl -I` (coller le résultat dans le rapport) → commit `feat: durcissement de la configuration de production`.

### Task 4 : Kit de déploiement (Docker + Coolify), sans déployer

**Files:** `Dockerfile`, `.dockerignore`, `docker-compose.example.yml`, `docs/DEPLOIEMENT.md`, `README.md`.

- **`Dockerfile`** multi-étapes : Node 24 (Debian slim), dépendances natives pour `better-sqlite3`, `npm ci`, copie de Pyodide, `next build` (sortie `standalone` si compatible avec Next 16 et `cacheComponents`), image finale non-root, `DATABASE_URL=file:/app/data/cyberlab.db`, volume `/app/data`, `HEALTHCHECK` sur `/api/health`, port 3000. Migrations au démarrage (déjà en place).
- **`docker-compose.example.yml`** : service unique, volume nommé, variables d'environnement documentées, aucun secret réel.
- **`docs/DEPLOIEMENT.md`** (français) : prérequis, variables (`BETTER_AUTH_SECRET` à générer, `BETTER_AUTH_URL=https://…`, `AUTH_IP_HEADERS=x-real-ip` derrière Traefik/Coolify, `DATABASE_URL`), étapes Coolify (application depuis le dépôt GitHub avec le Dockerfile, domaine, HTTPS Let's Encrypt, volume persistant pour `/app/data`, health check), vérifications après mise en ligne (en-têtes, `crossOriginIsolated`, inscription/connexion, une mission sur téléphone, clavier iOS, `autoComplete` du champ mot de passe), sauvegarde du fichier SQLite, mise à jour, retour arrière, et la liste des points connus (comptes sans e-mail de récupération, etc.).
- **Vérification locale** : `docker build` puis `docker run` avec un secret jetable et un volume temporaire ; la route de santé répond ; une inscription + une commande de mission fonctionnent via `curl`/Playwright sur le conteneur ; arrêter et supprimer le conteneur et l'image de test ensuite.
- [ ] Commit `chore: kit de déploiement Docker et guide Coolify`.
