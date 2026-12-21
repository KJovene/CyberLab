/** Forme d'un scénario du corpus, et de quoi en écrire pour la mission « Premier contact ». */
import type { SavedAction } from "@/engine/game/runActions";

export type Scenario = {
  /** Nom du fichier JSON, sans extension. */
  name: string;
  /** Ce que le scénario couvre (non enregistré dans le corpus). */
  covers: string;
  mission: string;
  /** Début de la partie (ISO 8601) ; défaut : `DEFAULT_STARTED_AT` de `record.ts`. */
  startedAt?: string;
  actions: SavedAction[];
};

const cmd = (line: string): SavedAction => ({ type: "cmd", line });
export const hint: SavedAction = { type: "hint" };
export const repeat = (n: number, a: SavedAction): SavedAction[] => Array.from({ length: n }, () => a);

/** Scénario de l'initiation : une chaîne est une ligne tapée. */
export function play(name: string, covers: string, actions: (string | SavedAction)[], startedAt?: string): Scenario {
  return {
    name,
    covers,
    mission: "initiation",
    ...(startedAt === undefined ? {} : { startedAt }),
    actions: actions.map((a) => (typeof a === "string" ? cmd(a) : a)),
  };
}

/** Machine cible et chemin de solution de la mission. */
export const IP = "10.10.0.10";
export const URL = `http://${IP}`;
export const FLAG = "CYBERLAB{premier_contact_reussi}";
export const LOGIN = `curl -d "user=webadmin&pass=Pixel2024!" ${URL}/login`;
export const SUBMIT = `submit ${FLAG}`;
export const SOLUTION = ["cat mission.txt", `nmap ${IP}`, `curl ${URL}/`, LOGIN, SUBMIT];
