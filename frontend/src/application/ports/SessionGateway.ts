import type { UserDto } from "@/domain/generated";

export type LoginResult =
  | { kind: "signedIn"; user: UserDto }
  /** E-mail ou mot de passe incorrect. */
  | { kind: "refused" }
  /** Trop d'essais. */
  | { kind: "throttled" }
  | { kind: "failed" };

export interface SessionGateway {
  /** Joueur connecté, ou `null`. */
  current(): Promise<UserDto | null>;
  login(email: string, password: string): Promise<LoginResult>;
  logout(): Promise<void>;
}
