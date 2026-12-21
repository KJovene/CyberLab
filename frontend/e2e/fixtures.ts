import { test as base, expect } from "@playwright/test";
import { E2E_DB, PlayerDatabase, type Player } from "./players.ts";

export { expect };

/** `alice` : joueuse propre au test, mission commencée (3 commandes sur 5). `database` : ce que le serveur a enregistré. */
export const test = base.extend<{ database: PlayerDatabase; alice: Player }>({
  database: async ({}, provide) => {
    const database = new PlayerDatabase(E2E_DB);
    await provide(database);
    database.close();
  },
  alice: async ({ database }, provide) => {
    await provide(database.create("alice"));
  },
});
