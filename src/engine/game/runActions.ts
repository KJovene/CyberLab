import { isNetCall, normalizeNetCall, type NetCall } from "../net/types";
import type { ExecOutput } from "../shell/session";

/** Langage d'un script du joueur exécuté par l'interface (action `script`). */
export type ScriptLang = "python" | "js";

/**
 * Langage d'un fichier de la bibliothèque du joueur : un script Python ou JavaScript (exécuté par
 * l'interface), ou un script bash (copié dans le monde de la mission par `file-write`, exécuté par le shell).
 */
export type FileLang = ScriptLang | "bash";

/**
 * Actions connues de cette version : seule entrée d'une partie, rejouée par le moteur.
 * Ajouter un type ici impose de compléter le schéma serveur (`src/server/progress.ts`)
 * et le `switch` de `MissionRun.restore` (vérifiés à la compilation).
 *
 * `script` : script lancé pendant la mission. Seuls ses appels réseau sont rejoués (jamais son code) ;
 * sa sortie, tronquée, ne sert qu'au transcript.
 *
 * `interrupt` : Ctrl+C pendant qu'un programme interactif attend une saisie (`password:` de ssh…).
 * Les lignes lues par ce programme sont des actions `cmd` ordinaires (mot de passe compris, fictif).
 *
 * `file-write` : fichier de l'onglet Code d'une mission écrit dans `~/scripts/<path>` de la machine du
 * joueur (script bash `.sh`, même règle de chemin que la bibliothèque, ≤ `MAX_FIX_CONTENT_BYTES`), rejoué
 * tel quel : le monde de la partie ne dépend jamais de la bibliothèque.
 *
 * Phase de correction (après la capture) : `fix-edit` (nouveau contenu d'un fichier corrigeable de la
 * cible, ≤ `MAX_FIX_CONTENT_BYTES`), `fix-check` (vérification de la correction, rejouée par le serveur :
 * tests TypeScript déterministes, aucun code du joueur), `fix-reveal` (affichage du correctif de référence).
 */
export type RunAction =
  | { type: "cmd"; line: string }
  | { type: "hint" }
  | { type: "interrupt" }
  | { type: "file-write"; path: string; content: string }
  | { type: "fix-edit"; host: string; path: string; content: string }
  | { type: "fix-check" }
  | { type: "fix-reveal" }
  | {
      type: "script";
      lang: ScriptLang;
      file: string;
      calls: NetCall[];
      stdout: string;
      stderr: string;
      exitCode: number;
    };

export type RunActionType = RunAction["type"];

/**
 * Élément d'une sauvegarde que cette version ne sait pas interpréter (type ajouté par une version
 * plus récente, champ inattendu) : conservé tel quel et réenregistré, sans effet au rejeu.
 */
export type ForeignAction = { readonly type: string; readonly [field: string]: unknown };

/** Élément du journal d'une partie, tel qu'il est sauvegardé. */
export type SavedAction = RunAction | ForeignAction;

/** Nombre maximal d'entrées gardées dans le transcript (au moins une ligne de terminal par entrée). */
export const MAX_TRANSCRIPT_ENTRIES = 2000;

/** Sortie d'un script conservée dans son action (par flux, mention de troncature comprise). */
export const MAX_SCRIPT_OUTPUT = 20_000;
export const SCRIPT_OUTPUT_TRUNCATED = "\n[sortie tronquée]\n";
/**
 * Taille cumulée des actions `script` d'une partie (longueur de leur JSON) : borne le corps d'une
 * sauvegarde (`MAX_RUN_BODY_BYTES`). Au-delà, les sorties sont réduites, puis les appels refusés.
 */
export const MAX_RUN_SCRIPT_CHARS = 2_000_000;

/** Contenu d'un fichier corrigé : 100 000 octets UTF-8 au plus. */
export const MAX_FIX_CONTENT_BYTES = 100_000;
/** Bornes de l'hôte et du chemin d'une action `fix-edit` (seuls les fichiers déclarés par la mission sont acceptés). */
export const MAX_FIX_HOST_LENGTH = 255;
export const MAX_FIX_PATH_LENGTH = 1024;
/**
 * Taille cumulée des actions `fix-edit` d'une partie (longueur de leur JSON) : borne le corps d'une
 * sauvegarde (`MAX_RUN_BODY_BYTES`). Au-delà, les modifications sont refusées.
 */
export const MAX_RUN_FIX_CHARS = 1_000_000;

/**
 * Poids cumulé des actions `file-write` d'une partie (`fileWriteBytes` : octets UTF-8 de leur JSON, virgule
 * comprise) : borne le corps d'une sauvegarde (`MAX_RUN_BODY_BYTES`). Au-delà, les écritures sont refusées.
 */
export const MAX_RUN_FILE_BYTES = 1_000_000;

/** Taille en octets UTF-8 d'une chaîne (un substitut isolé compte 3 octets, comme U+FFFD). */
export function utf8Bytes(s: string): number {
  return new TextEncoder().encode(s).length;
}

/** Poids d'une action dans le corps d'une sauvegarde : octets UTF-8 de son JSON, plus la virgule. */
export function fileWriteBytes(action: RunAction): number {
  return utf8Bytes(JSON.stringify(action)) + 1;
}

/** Chemin d'un fichier de script : ≤ 120 caractères `[A-Za-z0-9_./-]`, relatif, sans `..`, segment `.` ni segment vide. */
export const MAX_SCRIPT_PATH_LENGTH = 120;
const SCRIPT_PATH = /^[A-Za-z0-9_.\/-]+$/;
const EXTENSIONS: Record<string, FileLang> = { py: "python", js: "js", sh: "bash" };

/**
 * Langage d'un chemin valide de la bibliothèque (d'après son extension : `.py`, `.js`, `.sh`), sinon
 * `null`. Le chemin est relatif à `~/scripts` : il ne peut pas en sortir.
 */
export function filePathLang(path: string): FileLang | null {
  if (path.length === 0 || path.length > MAX_SCRIPT_PATH_LENGTH || !SCRIPT_PATH.test(path)) return null;
  if (path.startsWith("/") || path.includes("..") || path.split("/").some((s) => s === "" || s === ".")) return null;
  // Un nom avant l'extension : « a.py », pas « .py ».
  const dot = path.lastIndexOf(".");
  if (dot <= path.lastIndexOf("/") + 1) return null;
  const ext = path.slice(dot + 1);
  return Object.hasOwn(EXTENSIONS, ext) ? EXTENSIONS[ext] : null;
}

/** Langage d'un chemin de script valide exécuté par l'interface (`.py`, `.js`), sinon `null`. */
export function scriptPathLang(path: string): ScriptLang | null {
  const lang = filePathLang(path);
  return lang === "bash" ? null : lang;
}

/** Chemin valide d'un script bash de la bibliothèque (`file-write` : `~/scripts/<path>`). */
export function isBashScriptPath(path: string): boolean {
  return filePathLang(path) === "bash";
}

/** Commande affichée dans le transcript pour un script. */
export function scriptCommandLine(lang: ScriptLang, file: string): string {
  return `${lang === "python" ? "python" : "node"} ${file}`;
}

const isInt = (v: unknown): v is number => Number.isInteger(v);

/** Lecture de chaque type connu (un type ajouté à `RunAction` sans lecteur ne compile pas). */
const READERS: { [K in RunActionType]: (a: Record<string, unknown>) => Extract<RunAction, { type: K }> | null } = {
  cmd: (a) => (typeof a.line === "string" ? { type: "cmd", line: a.line } : null),
  hint: () => ({ type: "hint" }),
  interrupt: () => ({ type: "interrupt" }),
  // Chemin et taille vérifiés à l'exécution (`MissionRun.writeFile`) : une écriture refusée est écartée.
  "file-write": (a) => (typeof a.path === "string" && typeof a.content === "string" ? { type: "file-write", path: a.path, content: a.content } : null),
  "fix-edit": (a) =>
    typeof a.host === "string" && typeof a.path === "string" && typeof a.content === "string"
      ? { type: "fix-edit", host: a.host, path: a.path, content: a.content }
      : null,
  "fix-check": () => ({ type: "fix-check" }),
  "fix-reveal": () => ({ type: "fix-reveal" }),
  script: (a) =>
    (a.lang === "python" || a.lang === "js") &&
    typeof a.file === "string" &&
    Array.isArray(a.calls) &&
    a.calls.every(isNetCall) &&
    typeof a.stdout === "string" &&
    typeof a.stderr === "string" &&
    isInt(a.exitCode)
      ? {
          type: "script",
          lang: a.lang,
          file: a.file,
          calls: (a.calls as NetCall[]).map(normalizeNetCall),
          stdout: a.stdout,
          stderr: a.stderr,
          exitCode: a.exitCode,
        }
      : null,
};

/** L'action si elle est connue et bien formée (sans contrôle de taille), sinon `null`. */
export function asRunAction(a: unknown): RunAction | null {
  if (typeof a !== "object" || a === null) return null;
  const { type } = a as { type?: unknown };
  if (typeof type !== "string" || !Object.hasOwn(READERS, type)) return null;
  return READERS[type as RunActionType](a as Record<string, unknown>);
}

const isHighSurrogate = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLowSurrogate = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/** Longueur, une fois en JSON, d'un caractère qui n'est pas une paire de substitution complète. */
function jsonCharLength(c: number): number {
  if (c === 0x22 || c === 0x5c || c === 0x08 || c === 0x0c || c === 0x0a || c === 0x0d || c === 0x09) return 2;
  if (c < 0x20 || isHighSurrogate(c) || isLowSurrogate(c)) return 6; // `\u00XX`, substitut isolé `\udXXX`
  return 1;
}

/**
 * Sortie conservée : au plus `MAX_SCRIPT_OUTPUT` caractères et `maxJson` caractères une fois en JSON
 * (guillemets compris), avec la mention `[sortie tronquée]` si elle a été coupée (vide si même la
 * mention ne tient pas).
 */
export function truncateScriptOutput(text: string, maxJson: number = Infinity): string {
  if (text.length <= MAX_SCRIPT_OUTPUT && JSON.stringify(text).length <= maxJson) return text;
  const lengthRoom = MAX_SCRIPT_OUTPUT - SCRIPT_OUTPUT_TRUNCATED.length;
  const jsonRoom = maxJson - JSON.stringify(SCRIPT_OUTPUT_TRUNCATED).length;
  if (jsonRoom < 0) return "";
  let json = 0;
  let end = 0;
  while (end < text.length) {
    const c = text.charCodeAt(end);
    // Une paire de substitution n'est jamais coupée (2 unités, 2 caractères en JSON).
    const pair = isHighSurrogate(c) && isLowSurrogate(text.charCodeAt(end + 1));
    const step = pair ? 2 : 1;
    const cost = pair ? 2 : jsonCharLength(c);
    if (end + step > lengthRoom || json + cost > jsonRoom) break;
    json += cost;
    end += step;
  }
  return text.slice(0, end) + SCRIPT_OUTPUT_TRUNCATED;
}

export interface TranscriptEntry {
  prompt: string;
  line: string;
  output: ExecOutput;
}
