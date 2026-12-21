// Généré par backend/scripts/generate-types.sh : ne pas modifier.
import type { Format } from "./Format";
import type { Level } from "./Level";
import type { Tag } from "./Tag";
import type { Topic } from "./Topic";

/**
 * Fiche d'une mission.
 */
export type MissionCard = { title: string, topic: Topic, level: Level, format: Format, tags: Array<Tag>, summary: string, briefing: string, 
/**
 * Adresses que le joueur a le droit d'attaquer.
 */
scope: Array<string>, };
