# CyberLab

Laboratoire d'entraînement à la cybersécurité en français : un terminal simulé et des missions pour apprendre en pratiquant, sans risque.

## Démarrage

```bash
npm install
npm run dev     # http://localhost:3000
npm test        # tests unitaires (Vitest)
npm run e2e     # tests de bout en bout (Playwright)
```

Variables d'environnement : voir `.env.example`.

## Mise en ligne

Image Docker (`Dockerfile`) et guide pas à pas pour Coolify : [docs/DEPLOIEMENT.md](docs/DEPLOIEMENT.md).

```bash
docker build -t cyberlab .
# Essai local (Chrome ou Firefox : Safari refuse les cookies Secure en http) :
docker run -p 3000:3000 -v cyberlab-data:/app/data \
  -e BETTER_AUTH_SECRET="$(openssl rand -base64 32)" \
  -e BETTER_AUTH_URL=http://localhost:3000 \
  cyberlab
```

En production, `BETTER_AUTH_URL` est l'adresse publique du site, en `https://`.

> Pour garder la surprise, évite d'ouvrir `src/missions/`.
