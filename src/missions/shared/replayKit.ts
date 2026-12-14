import { MissionRun } from "../../engine/game/missionRun";
import type { MissionDefinition } from "../../engine/game/missionTypes";
import type { RunAction } from "../../engine/game/runActions";
import type { Vfs } from "../../engine/world/vfs";

/**
 * Outils des tests de rejeu (missions du parcours Bases Linux) : une partie rejouée sous deux horloges
 * très différentes doit donner les mêmes événements, objectifs, chemins et fichiers, aux dates près.
 */
export const REPLAY_CLOCKS = [() => new Date("2026-01-01T00:00:00Z"), () => new Date("2031-07-15T13:47:12Z")];

export const cmd = (line: string): RunAction => ({ type: "cmd", line });
export const hint: RunAction = { type: "hint" };

/** Dates affichées : syslog (« Dec  9 03:12:45 »), ls -l (« Dec  9 03:12 », « Jan  2  2026 »), nginx. */
const DATES = [
  /[A-Z][a-z]{2} [ \d]\d \d{2}:\d{2}(:\d{2})?/g,
  /[A-Z][a-z]{2} [ \d]\d {2}\d{4}/g,
  /\d{2}\/[A-Z][a-z]{2}\/\d{4}:\d{2}:\d{2}:\d{2} \+0000/g,
];
const scrub = (s: string) => DATES.reduce((acc, re) => acc.replace(re, "<date>"), s);

/** Fichiers d'une machine (chemin → contenu sans ses dates), parcourus sans récursion. */
function files(vfs: Vfs): Record<string, string> {
  const out: Record<string, string> = {};
  for (const path of vfs.tree("/")) if (vfs.lstat(path)?.kind === "file") out[path] = scrub(vfs.read(path));
  return out;
}

function snapshot(run: MissionRun) {
  return {
    events: run.events.all(),
    objectives: run.objectives(),
    paths: run.pathsAchieved(),
    hintsUsed: run.hintsUsed(),
    progress: run.progress(),
    phase: run.phase(),
    prompt: run.session.prompt(),
    masked: run.session.inputMasked(),
    vfs: Object.fromEntries(run.session.world.hosts.map((h) => [h.ip, files(h.vfs)])),
  };
}

export type ReplaySnapshot = ReturnType<typeof snapshot>;

/** La partie rejouée sous chaque horloge (sans transcription). */
export function replayUnderClocks(def: MissionDefinition, actions: RunAction[]): ReplaySnapshot[] {
  return REPLAY_CLOCKS.map((clock) => snapshot(MissionRun.restore(def, actions, { clock, keepTranscript: false })));
}

/** Dates de début très différentes, pour l'horloge simulée de la partie (un pas par action, comme en jeu). */
export const REPLAY_STARTS = REPLAY_CLOCKS.map((clock) => clock());

/**
 * La partie rejouée avec l'horloge simulée, partie de chaque date (sans transcription) : ce qui dépend du
 * temps qui passe d'une action à l'autre (relances de cron) est rejoué comme en jeu.
 */
export function replayUnderStarts(def: MissionDefinition, actions: RunAction[]): ReplaySnapshot[] {
  return REPLAY_STARTS.map((startedAt) => snapshot(MissionRun.restore(def, actions, { startedAt, keepTranscript: false })));
}
