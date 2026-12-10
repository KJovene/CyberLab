/**
 * Pyodide auto-hébergé : `scripts/copy-pyodide.mjs` copie ses fichiers dans `public/pyodide/<version>/`.
 * Le chemin versionné permet de les servir avec un cache d'un an (`next.config.ts`) : une nouvelle
 * version change d'adresse. Doit suivre la version installée (vérifié par un test).
 */
export const PYODIDE_VERSION = "314.0.8";
export const PYODIDE_PATH = `/pyodide/${PYODIDE_VERSION}/`;
