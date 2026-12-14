import type { EtiquetteId } from "../../catalogue/etiquettes";
import type { Format, Niveau, ThematiqueId } from "../../catalogue/thematiques";
import type { EventLog, GameEvent } from "../events/eventLog";
import type { World } from "../world/types";

/**
 * Objectif d'une mission. `isDone` ne lit que les événements, et aucun objectif, chemin ou événement ne
 * lit l'horloge directement. Cela ne rend pas la partie indépendante de l'heure : le shell peut décider
 * d'après une heure affichée (`curl -sI … | grep "…:01 GMT" && submit …`), et ce qui en découle (fichiers,
 * variables, capture) en dépend. C'est pourquoi navigateur et serveur jouent avec la même horloge simulée
 * (`SimClock`, départ `startedAt` enregistré avec la partie, renvoyé au navigateur qui rejoue sa partie
 * s'il diffère). Seules les parties enregistrées avant cette horloge se rejouent avec un autre départ.
 */
export interface Objective {
  id: string;
  label: string;
  /** Texte pédagogique affiché quand l'objectif devient l'objectif courant (initiation). */
  guide?: string;
  isDone: (events: readonly GameEvent[]) => boolean;
  hints: [string, string, string];
}

/** Chemin vers le flag. `achieved` ne lit que les événements, jamais l'horloge (voir `Objective`). */
export interface FlagPath {
  id: string;
  label: string;
  category: string;
  achieved: (events: readonly GameEvent[]) => boolean;
}

/**
 * Définition d'une mission. Invariant du rejeu serveur : objectifs, chemins et événements ne lisent
 * jamais l'horloge (voir `Objective`). L'horloge (`createWorld`) ne sert qu'aux sorties affichées (dates nmap,
 * en-tête HTTP Date, `ls -l`) et à ce qui en découle dans le monde (noms ou contenus de fichiers) ;
 * vérifié par `src/missions/00-initiation/replay.test.ts`. En partie, c'est l'horloge simulée de
 * `MissionRun` (départ `startedAt`, un pas par action journalisée) ; en vérification, `FIX_CLOCK`.
 */
export interface MissionDefinition {
  id: string;
  order: number;
  title: string;
  /** Thématique du catalogue (une seule). `"linux"` : pas de phase de correction, onglet Code sur bash. */
  thematique: ThematiqueId;
  niveau: Niveau;
  format: Format;
  /** Outils et notions pratiqués (1 à 8, sans doublon), tirés de `src/catalogue/etiquettes.ts`. */
  etiquettes: EtiquetteId[];
  xp: number;
  summary: string;
  briefing: string;
  /** Adresses autorisées pour l'engagement, affichées dans le bandeau de périmètre. */
  scope: string[];
  objectives: Objective[];
  flag: string;
  paths: FlagPath[];
  debrief: string;
  /** L'horloge n'alimente que l'affichage : aucun événement ne doit en dépendre. */
  createWorld: (clock: () => Date) => World;
  /**
   * Phase de correction (après la capture). Toute mission livrée hors de la thématique `"linux"` en a une
   * (vérifié par `src/missions/missions.test.ts`) ; le type la garde facultative pour les missions Linux
   * (sans faille à corriger) et les missions factices des tests : sans `correction`, les actions `fix-*`
   * sont refusées, sans bonus possible.
   */
  correction?: MissionCorrection;
  /**
   * Réponse devinable (une adresse, un nom de fichier ou de machine parmi quelques-uns) : tant que le travail
   * qui la prouve n'est pas fait (d'après les événements), `submit` répond ce message, le même pour une bonne
   * et une mauvaise réponse, sans rien enregistrer (Ruling P7-R31) ; `null` : réponse acceptée. Absent :
   * toujours acceptée (flag secret, révélé par le monde).
   */
  submitGate?: (events: readonly GameEvent[]) => string | null;
}

/** Langage d'un fichier corrigeable (coloration de l'éditeur). */
export type FixLanguage = "text" | "ini" | "html" | "python";

/** Fichier de la cible que le joueur peut modifier pendant la correction. */
export interface FixFile {
  /** Adresse IP de l'hôte (`Host.ip`). */
  host: string;
  path: string;
  label: string;
  language: FixLanguage;
}

/** Contenu d'un fichier de la cible : modification du joueur ou correctif de référence. */
export interface FixEdit {
  host: string;
  path: string;
  content: string;
}

/**
 * Test d'une correction, exécuté sur un monde neuf (horloge fixe) où les fichiers modifiés ont été écrits.
 * `passed` = le comportement attendu est observé : attaque bloquée, service fonctionnel, renforcement présent.
 * Il passe par les services simulés (`fixHttp`, `connect`, `sendHttp`…), comme le joueur ; il ne doit
 * dépendre ni de l'horloge ni d'autre chose que du monde (déterministe : rejoué par le serveur).
 */
export interface FixTest {
  id: string;
  label: string;
  /** Catégorie affichée au joueur (pour une attaque : celle du chemin qu'elle rejoue). */
  category: string;
  /**
   * `shouldStop` : budget du rejeu serveur, à consulter dans les boucles longues (s'il renvoie `true`,
   * lever `ReplayBudgetError`, que `checkFix` propage).
   */
  check: (world: World, events: EventLog, shouldStop?: () => boolean) => { passed: boolean; detail?: string };
}

export interface MissionCorrection {
  /**
   * Seuls ces fichiers peuvent être modifiés ; toute autre modification est ignorée. Un fichier vidé
   * (ou ne contenant que des blancs) est supprimé du monde de vérification (`isDeletion`).
   */
  files: FixFile[];
  /** Une attaque par chemin vers le flag (y compris ceux que le joueur n'a pas trouvés). */
  attacks: FixTest[];
  /** Le service doit rester utilisable par ses utilisateurs légitimes. */
  functional: FixTest[];
  /** Renforcements facultatifs (bonus d'XP, comptés seulement avec une correction validée). */
  hardening: FixTest[];
  explanation: string;
  reference: FixEdit[];
}

/** `fixed` : la correction a été validée (après la capture). */
export type MissionPhase = "attack" | "captured" | "fixed";
