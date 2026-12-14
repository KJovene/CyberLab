# syntax=docker/dockerfile:1
#
# Image de production de CyberLab (guide : docs/DEPLOIEMENT.md).
#
#   docker build -t cyberlab .
#   docker run -p 3000:3000 -v cyberlab-data:/app/data \
#     -e BETTER_AUTH_SECRET=… -e BETTER_AUTH_URL=https://cyberlab.example -e AUTH_IP_HEADERS=x-real-ip cyberlab
#
# Aucune variable n'est lue au build : l'image est construite une fois et configurée au démarrage
# (BETTER_AUTH_SECRET, BETTER_AUTH_URL, AUTH_IP_HEADERS…). Le serveur refuse de démarrer si la
# configuration de production est incomplète, puis applique les migrations de `drizzle/`.

ARG NODE_IMAGE=node:24-trixie-slim

# --- Construction -------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# Dépendances d'abord (couche en cache tant que le lockfile ne change pas), sans scripts d'installation :
# - better-sqlite3 13 fournit ses binaires précompilés (N-API, Linux glibc x64/arm64, choisis à
#   l'exécution) : son `binding.gyp` ne ferait que les détecter, mais exigerait Python, make et g++ ;
# - le `postinstall` du projet (copie de Pyodide) est fait une seule fois, par `prebuild`, ci-dessous ;
# - esbuild sert au build (`postbuild` compile le processus de rejeu `replay-child.cjs`) : son binaire vient
#   du paquet de plateforme `@esbuild/linux-*` (dépendance optionnelle installée par `npm ci`), son
#   `postinstall` n'est qu'une vérification facultative ;
# - les autres scripts concernent des outils de développement (Vitest, drizzle-kit).
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

# Sources, puis build : `prebuild` copie Pyodide dans public/pyodide/<version>/ et échoue si sa version
# diffère de PYODIDE_VERSION. Sortie `standalone` : serveur minimal et node_modules utilisés seulement.
COPY . .
RUN npm run build

# --- Exécution ----------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DATABASE_URL=file:/app/data/cyberlab.db

# Code en lecture seule (propriété de root) ; seuls la base (/app/data) et le cache de Next
# (/app/.next/cache) appartiennent à l'utilisateur non privilégié `node` de l'image officielle.
# `standalone` contient aussi `replay-child.cjs`, le processus de rejeu des sauvegardes (compilé par
# `postbuild`, à côté de `server.js`).
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/drizzle ./drizzle
RUN mkdir -p /app/data /app/.next/cache && chown node:node /app/data /app/.next/cache

USER node
VOLUME ["/app/data"]
EXPOSE 3000

# Route de santé publique, sans base ni session. `node` sert de client HTTP (pas de curl dans l'image).
# Pendant les 30 s de démarrage, un essai toutes les 2 s (`--start-interval`, Docker Engine 25 ou plus) :
# le conteneur passe `healthy`, donc reçoit le trafic de Traefik, quelques secondes après son lancement.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

CMD ["node", "server.js"]
