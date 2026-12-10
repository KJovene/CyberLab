// Supprime la base SQLite des tests de bout en bout avant le démarrage du serveur (runs reproductibles).
// Lancé par la commande `webServer` de Playwright : le serveur démarre avant `globalSetup`.
import { rmSync } from "node:fs";
import path from "node:path";

const file = process.argv[2];
const dataDir = path.resolve("data");
const target = file ? path.resolve(file) : "";
if (!target.startsWith(`${dataDir}${path.sep}`) || !target.endsWith("e2e.db")) {
  console.error(`reset-db : chemin refusé (${file ?? "aucun"}) ; attendu : data/…e2e.db`);
  process.exit(1);
}
for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${target}${suffix}`, { force: true });
