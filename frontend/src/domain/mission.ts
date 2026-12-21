import type { MissionDto } from "./generated";

/** Ce que l'écran d'une mission montre du catalogue. */
export type Mission = Pick<MissionDto, "id" | "title" | "briefing" | "scope">;
