import type { RunRecord } from "@/domain/run";

/** Partie à un instant donné ; `json` : son journal, pour savoir s'il a changé. */
export interface Version {
  readonly record: RunRecord;
  readonly json: string;
}

const versionOf = (record: RunRecord): Version => ({ record, json: JSON.stringify(record.actions) });

/** Partie suivie par `RunSynchronizer` : ce que le joueur a, ce que le serveur a, et les envois en cours entre les deux. */
export class TrackedRun {
  #latest: Version;
  /** Dernier journal connu du serveur. */
  #savedJson: string;
  /** Version refusée pour de bon : inutile de la renvoyer. */
  #refused: Version | null = null;
  #isClosed = false;
  /** Dernière version envoyée. */
  sent: Version | null = null;
  sending: Promise<void> | null = null;
  /** Envois partis à côté de `sending`, quand la page a été masquée. */
  beside: Promise<unknown> | null = null;
  /** Échecs passagers de suite. */
  failures = 0;

  /** `record` : partie connue du serveur, ou neuve. */
  constructor(record: RunRecord) {
    this.#latest = versionOf(record);
    this.#savedJson = this.#latest.json;
  }

  get latest(): Version {
    return this.#latest;
  }

  get isClosed(): boolean {
    return this.#isClosed;
  }

  /** Le serveur n'a pas encore la dernière version. */
  get isUnsaved(): boolean {
    return !this.#isClosed && this.#latest.json !== this.#savedJson;
  }

  get canBeSent(): boolean {
    return this.isUnsaved && this.#latest !== this.#refused;
  }

  /** Renvoie `false` si la partie est la même. */
  update(record: RunRecord): boolean {
    const version = versionOf(record);
    if (version.json === this.#latest.json && record.startedAt === this.#latest.record.startedAt) return false;
    this.#latest = version;
    return true;
  }

  /** Début retenu par le serveur. */
  adoptStart(startedAt: string): void {
    this.#latest = { ...this.#latest, record: { ...this.#latest.record, startedAt } };
  }

  markSaved(version: Version): void {
    this.#savedJson = version.json;
    this.failures = 0;
  }

  markRefused(version: Version): void {
    this.#refused = version;
  }

  /** Effacée, recommencée ailleurs ou d'un autre joueur : plus rien n'est envoyé ni gardé. */
  close(): void {
    this.#isClosed = true;
  }
}
