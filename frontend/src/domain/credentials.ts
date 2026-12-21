const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type CredentialsIssue = "invalidEmail" | "missingPassword";

/** Ce qui manque pour tenter une connexion ; `null` si rien. */
export function credentialsIssue(email: string, password: string): CredentialsIssue | null {
  if (!EMAIL.test(email)) return "invalidEmail";
  return password === "" ? "missingPassword" : null;
}
