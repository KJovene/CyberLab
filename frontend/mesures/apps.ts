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

/** Partie de 200 actions : les quatre premières commandes, cinquante fois. */
export const LONG_RUN = Array.from({ length: 200 }, (_, i) => ({ type: "cmd", line: SOLUTION[i % 4].line }));
export const STARTED_AT = "2026-12-08T13:32:00.000Z";
