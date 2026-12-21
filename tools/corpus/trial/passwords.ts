/** Mots de passe (fictifs) du monde d'essai, lus dans sa description. */
import { PLAYER, PLAYER_PASSWORD } from "@/engine/world/users";
import { TRIAL } from "./world";

/** Comptes de la machine du joueur, le sien compris : le moteur l'ajoute lui-même. */
export const ACCOUNTS: readonly { user: string; password: string }[] = [...TRIAL.hosts[0].accounts, { user: PLAYER, password: PLAYER_PASSWORD }];

export function passwordOf(user: string): string {
  const account = ACCOUNTS.find((a) => a.user === user);
  if (!account) throw new Error(`Compte absent du monde d'essai : ${user}`);
  return account.password;
}

/** Ouvrir le shell d'un autre compte : la commande, puis son mot de passe. */
export const TO_ROOT = ["su", passwordOf("root")];
export const TO_ADMIN = ["su admin", passwordOf("admin")];
