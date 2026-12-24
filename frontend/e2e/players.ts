/**
 * Joueurs des tests. L'inscription n'existe pas encore dans la nouvelle application : chaque test reçoit une copie
 * d'un compte de la base d'essai, créé par l'application actuelle, avec sa partie et sa progression.
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { SavedAction } from "../src/domain/generated/index.ts";

export const E2E_DB = fileURLToPath(new URL("../../backend/data/e2e.db", import.meta.url));

/** Comptes fictifs de `tools/corpus/fixtureDb.ts`. Alice : mission à moitié refaite. Zoé : partie avec une action inconnue. */
const MODELS = {
  alice: { email: "alice@example.test", password: "Corpus-Etape1!" },
  zoe: { email: "zoe@example.test", password: "Pâte-à-crêpes-①" },
} as const;

export interface Player {
  id: string;
  email: string;
  password: string;
}

type Row = Record<string, SQLInputValue>;

export class PlayerDatabase {
  readonly #db: DatabaseSync;

  constructor(file: string) {
    // Juste après les compilations, une écriture sur le disque peut bloquer la base plusieurs secondes.
    this.#db = new DatabaseSync(file, { timeout: 15_000 });
  }

  /** Copie du compte `model`, au mot de passe identique. */
  create(model: keyof typeof MODELS): Player {
    const { email: modelEmail, password } = MODELS[model];
    const id = randomUUID();
    const email = `e2e-${id}@example.test`;
    const [user] = this.#rows("user", "email", modelEmail);
    this.#insert("user", { ...user, id, email, username: `e2e_${id}` });
    for (const table of ["account", "mission_runs", "mission_progress"]) {
      for (const row of this.#rows(table, "user_id", user.id)) {
        this.#insert(table, { ...row, user_id: id, ...(table === "account" && { id: randomUUID(), account_id: id }) });
      }
    }
    return { id, email, password };
  }

  /** Journal enregistré de « Premier contact », `null` sans partie. */
  actions({ id }: Player): SavedAction[] | null {
    const row = this.#rows("mission_runs", "user_id", id).at(0);
    return row ? (JSON.parse(String(row.actions)) as SavedAction[]) : null;
  }

  /** Lignes tapées de la partie enregistrée. */
  lines(player: Player): unknown[] {
    return (this.actions(player) ?? []).filter(({ type }) => type === "cmd").map((action) => ("line" in action ? action.line : null));
  }

  /** Réussite enregistrée de « Premier contact », `null` si elle n'a jamais été finie. */
  completion({ id }: Player): { xp: unknown; paths: unknown } | null {
    const row = this.#rows("mission_progress", "user_id", id).at(0);
    return row ? { xp: row.best_base_xp, paths: JSON.parse(String(row.paths_found)) } : null;
  }

  /** Alice avait déjà réussi la mission avant de la recommencer. */
  deleteCompletion({ id }: Player): void {
    this.#db.prepare("delete from mission_progress where user_id = ?").run(id);
  }

  deleteRun({ id }: Player): void {
    this.#db.prepare("delete from mission_runs where user_id = ?").run(id);
  }

  /** Comme une session arrivée à expiration : le navigateur garde son cookie, le serveur ne le connaît plus. */
  deleteSessions({ id }: Player): void {
    this.#db.prepare("delete from session where user_id = ?").run(id);
  }

  close(): void {
    this.#db.close();
  }

  #rows(table: string, column: string, value: SQLInputValue): Row[] {
    return this.#db.prepare(`select * from ${table} where ${column} = ?`).all(value) as Row[];
  }

  #insert(table: string, row: Row): void {
    const columns = Object.keys(row);
    this.#db.prepare(`insert into ${table} (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")})`).run(...Object.values(row));
  }
}
