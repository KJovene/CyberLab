/** Réglages gardés par ce navigateur. Un stockage indisponible se comporte comme un stockage vide. */
export interface PreferenceStore {
  read(key: string): string | null;
  write(key: string, value: string): void;
  remove(key: string): void;
}
