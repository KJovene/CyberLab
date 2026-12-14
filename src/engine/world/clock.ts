/** Pas de l'horloge simulée : une seconde par action journalisée. */
export const CLOCK_STEP_MS = 1000;

/**
 * Horloge simulée d'une partie, commune au navigateur et au serveur : elle part de la date de début de la
 * partie (enregistrée avec elle) et avance d'un pas fixe à chaque action journalisée (`tick`, appelé par
 * `MissionRun` avant l'exécution de l'action). L'heure ne dépend donc que de la date de début et du nombre
 * d'actions déjà journalisées : un rejeu affiche les mêmes dates et crée les mêmes fichiers.
 */
export class SimClock {
  private readonly start: number;
  private steps = 0;

  constructor(start: Date) {
    this.start = start.getTime();
  }

  now(): Date {
    return new Date(this.start + this.steps * CLOCK_STEP_MS);
  }

  tick(): void {
    this.steps++;
  }

  /** Ramène l'horloge à `steps` pas depuis le début (nombre d'actions du journal). */
  rewind(steps: number): void {
    this.steps = steps;
  }
}
