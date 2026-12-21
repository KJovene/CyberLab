/** Forme d'un scénario du corpus, et de quoi en écrire pour « Premier contact » et pour la mission d'essai. */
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

type Play = (name: string, covers: string, actions: (string | SavedAction)[], startedAt?: string) => Scenario;

/** Scénarios d'une mission : une chaîne est une ligne tapée. */
const scenarioOf =
  (mission: string): Play =>
  (name, covers, actions, startedAt) => ({
    name,
    covers,
    mission,
    ...(startedAt === undefined ? {} : { startedAt }),
    actions: actions.map((a) => (typeof a === "string" ? cmd(a) : a)),
  });

/** Scénario de l'initiation (étape 1). */
export const play = scenarioOf("initiation");
/** Scénario dans le monde d'essai (étape 2). */
export const trial = scenarioOf("essai");

/** Ctrl+C. */
export const interrupt: SavedAction = { type: "interrupt" };
/** Fichier enregistré depuis l'onglet Code, dans `~/scripts/` : ses lignes, ou son texte tel quel. */
export const saveFile = (path: string, content: string | string[]): SavedAction => ({
  type: "file-write",
  path,
  content: typeof content === "string" ? content : content.map((line) => `${line}\n`).join(""),
});
/**
 * Page rechargée : une action inconnue ne peut venir que d'une sauvegarde relue, la partie est donc restaurée depuis
 * son journal avant de continuer (`Recorder.insertForeign`). Elle reste dans le journal et avance l'horloge d'un pas.
 */
export const reload: SavedAction = { type: "recharge" };

/** Machine cible et chemin de solution de la mission. */
export const IP = "10.10.0.10";
export const URL = `http://${IP}`;
export const FLAG = "CYBERLAB{premier_contact_reussi}";
export const LOGIN = `curl -d "user=webadmin&pass=Pixel2024!" ${URL}/login`;
export const SUBMIT = `submit ${FLAG}`;
export const SOLUTION = ["cat mission.txt", `nmap ${IP}`, `curl ${URL}/`, LOGIN, SUBMIT];
