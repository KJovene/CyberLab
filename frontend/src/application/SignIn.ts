import { credentialsIssue, type CredentialsIssue } from "@/domain/credentials";
import type { LoginResult, SessionGateway } from "./ports/SessionGateway";

export type SignInOutcome = LoginResult["kind"] | CredentialsIssue;

/** Connexion d'un joueur ; ce qui est visiblement incomplet n'est pas envoyé. */
export class SignIn {
  readonly #sessions: SessionGateway;

  constructor(sessions: SessionGateway) {
    this.#sessions = sessions;
  }

  async execute(email: string, password: string): Promise<SignInOutcome> {
    const address = email.trim();
    return credentialsIssue(address, password) ?? (await this.#sessions.login(address, password)).kind;
  }
}
