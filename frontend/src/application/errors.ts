/** La session a expiré, ou personne n'est connecté. */
export class SignedOutError extends Error {
  constructor() {
    super("Connexion requise.");
    this.name = "SignedOutError";
  }
}

/** La session est celle d'un autre joueur que celui de la partie. */
export class OtherPlayerError extends Error {
  constructor() {
    super("Tu es connecté avec un autre compte.");
    this.name = "OtherPlayerError";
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
