import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDb } from "./db/client";
import { user, userSettings } from "./db/schema";
import { getSettings, setTheme } from "./settings";

let t: ReturnType<typeof createTestDb>;
const A = "user-a";
const B = "user-b";

beforeEach(() => {
  t = createTestDb();
  for (const id of [A, B]) t.db.insert(user).values({ id, name: id, email: `${id}@x.fr`, username: id }).run();
});
afterEach(() => t.close());

describe("paramètres du compte", () => {
  it("thème CyberLab tant que rien n'est enregistré", async () => {
    expect(await getSettings(t.db, A)).toEqual({ theme: "cyberlab" });
  });

  it("enregistre puis remplace le thème, compte par compte", async () => {
    await setTheme(t.db, A, "clair");
    expect(await getSettings(t.db, A)).toEqual({ theme: "clair" });
    expect(await getSettings(t.db, B)).toEqual({ theme: "cyberlab" });
    await setTheme(t.db, A, "noir");
    expect(await getSettings(t.db, A)).toEqual({ theme: "noir" });
    expect(t.db.select().from(userSettings).all()).toHaveLength(1);
  });

  it("une valeur inconnue en base (thème retiré) revient au thème par défaut", async () => {
    t.client.prepare("INSERT INTO user_settings (user_id, theme) VALUES (?, ?)").run(A, "ancien");
    expect(await getSettings(t.db, A)).toEqual({ theme: "cyberlab" });
  });

  it("supprimés avec le compte", async () => {
    await setTheme(t.db, A, "minuit");
    t.client.prepare("DELETE FROM user WHERE id = ?").run(A);
    expect(t.db.select().from(userSettings).all()).toHaveLength(0);
  });
});
