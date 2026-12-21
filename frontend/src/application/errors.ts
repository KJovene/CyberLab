/** La session a expiré, ou personne n'est connecté. */
export class SignedOutError extends Error {
  constructor() {
    super("Connexion requise.");
    this.name = "SignedOutError";
  }
}

export class UnknownMissionError extends Error {
  constructor(missionId: string) {
    super(`Mission inconnue : ${missionId}`);
    this.name = "UnknownMissionError";
  }
}

/** Réseau coupé, serveur en panne ou réponse illisible. */
export class ServiceUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("Service indisponible.", { cause });
    this.name = "ServiceUnavailableError";
  }
}
