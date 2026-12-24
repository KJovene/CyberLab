import { readFileSync } from "node:fs";

/** Les deux applications mesurées. `database` : chemin depuis `backend/`. */
export interface App {
  name: string;
  url: string;
  database: string;
  signInPath: string;
}

export const APPS = {
  current: { name: "actuelle", url: "http://localhost:3210", database: "data/mesures-actuelle.db", signInPath: "/api/auth/sign-in/email" },
  next: { name: "nouvelle", url: "http://localhost:5283", database: "data/mesures-nouvelle.db", signInPath: "/api/auth/connexion" },
} satisfies Record<string, App>;

/** Commandes de la solution, et un texte que seule leur sortie contient. */
export const SOLUTION = [
  { line: "cat mission.txt", output: "La direction technique de Studio Pixel" },
  { line: "nmap 10.10.0.10", output: "Nmap done: 1 IP address" },
  { line: "curl http://10.10.0.10/", output: "TODO: retirer avant la mise en prod" },
  { line: 'curl -d "user=webadmin&pass=Pixel2024!" http://10.10.0.10/login', output: "Flag : CYBERLAB{" },
  { line: "submit CYBERLAB{premier_contact_reussi}", output: "[+] Flag valide" },
];

const SCRIPT_PATH = "rapport.sh";
/** Script de 50 lignes écrit dans `~/scripts` avant les lignes du shell, comme par l'onglet Code. */
export const SCRIPT = { type: "file-write", path: SCRIPT_PATH, content: readFileSync(new URL(SCRIPT_PATH, import.meta.url), "utf8") };

/** Ce que l'étape 2 ajoute : tubes, boucles et scripts. */
export const SHELL = [
  { name: "tube de 3 commandes", line: "cat /etc/passwd | cat -n | cat -A", output: "recrue,,,:/home/recrue:/bin/bash$" },
  { name: "boucle de 100 tours", line: 'for i in {1..100}; do echo "tour $i"; done', output: "tour 100" },
  { name: "script de 50 lignes", line: `bash scripts/${SCRIPT_PATH}`, output: "Bilan : 3 présents, 1 absents" },
];

/** Partie de 200 actions : les quatre premières commandes, cinquante fois. */
export const LONG_RUN = Array.from({ length: 200 }, (_, i) => ({ type: "cmd", line: SOLUTION[i % 4].line }));
/** Partie de 200 actions de l'étape 2 : le script écrit, puis les trois lignes du shell à tour de rôle. */
export const SHELL_RUN = [SCRIPT, ...Array.from({ length: 199 }, (_, i) => ({ type: "cmd", line: SHELL[i % 3].line }))];
export const STARTED_AT = "2026-12-08T13:32:00.000Z";
