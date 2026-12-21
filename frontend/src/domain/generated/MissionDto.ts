// Généré par backend/scripts/generate-types.sh : ne pas modifier.
import type { FixStateDto } from "./FixStateDto";
import type { Format } from "./Format";
import type { Level } from "./Level";
import type { MissionStateDto } from "./MissionStateDto";
import type { PathCountDto } from "./PathCountDto";
import type { RunSummaryDto } from "./RunSummaryDto";
import type { Tag } from "./Tag";
import type { Topic } from "./Topic";

export type MissionDto = { id: string, order: number, title: string, thematique: Topic, niveau: Level, format: Format, etiquettes: Array<Tag>, summary: string, 
/**
 * Ordre de mission.
 */
briefing: string, 
/**
 * Adresses que le joueur a le droit d'attaquer.
 */
scope: Array<string>, state: MissionStateDto, 
/**
 * Partie enregistrée.
 */
run: RunSummaryDto | null, 
/**
 * Dernière sauvegarde de cette partie, en millisecondes depuis 1970.
 */
updatedAt: number | null, 
/**
 * Première réussite (ISO 8601).
 */
completedAt: string | null, xp: number, maxXp: number, paths: PathCountDto, 
/**
 * `null` : la phase de correction n'est pas encore portée, et le joueur ne l'avait pas validée.
 */
fix: FixStateDto | null, };
