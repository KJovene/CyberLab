import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_FILE_BYTES, MAX_FILES_PER_USER } from "@/lib/limits";
import { createTestDb } from "./db/client";
import { user, userFiles } from "./db/schema";
import { deleteFile, listFiles, readFile, renameFile, validatePath, writeFile } from "./files";

let t: ReturnType<typeof createTestDb>;
const A = "user-a";
const B = "user-b";

beforeEach(() => {
  t = createTestDb();
  for (const id of [A, B]) t.db.insert(user).values({ id, name: id, email: `${id}@x.fr`, username: id }).run();
});
afterEach(() => t.close());

/** Bibliothèque sans exemples (marque la graine puis vide). */
async function emptied(uid: string) {
  for (const f of await listFiles(t.db, uid)) await deleteFile(t.db, uid, f.path);
}

describe("validatePath", () => {
  it("accepte les chemins valides et donne le langage", () => {
    expect(validatePath("a.py")).toEqual({ ok: true, language: "python" });
    expect(validatePath("dossier/sous-dossier/mon_script.js")).toEqual({ ok: true, language: "js" });
    expect(validatePath("a".repeat(117) + ".py").ok).toBe(true);
    // Scripts bash : copiés dans ~/scripts de la mission par l'onglet Code.
    expect(validatePath("outils/verif.sh")).toEqual({ ok: true, language: "bash" });
  });

  it("un script bash s'enregistre, se relit et se renomme comme les autres", async () => {
    expect(await writeFile(t.db, A, "verif.sh", "#!/bin/bash\necho ok\n")).toMatchObject({ ok: true });
    const r = await readFile(t.db, A, "verif.sh");
    expect(r.ok && [r.file.content, r.file.language]).toEqual(["#!/bin/bash\necho ok\n", "bash"]);
    expect(await renameFile(t.db, A, "verif.sh", "verif.py")).toMatchObject({ ok: true });
    const p = await readFile(t.db, A, "verif.py");
    expect(p.ok && p.file.language).toBe("python");
  });

  it.each([
    ["../x.py"],
    ["/x.py"],
    ["a.txt"],
    [""],
    ["a".repeat(118) + ".py"],
    ["a/../b.py"],
    ["./a.py"],
    ["a/./b.py"],
    ["a//b.py"],
    ["a/"],
    [".py"],
    ["a b.py"],
    ["é.py"],
    ["a\\b.py"],
    ["a.PY"],
    ["../x.sh"],
    ["a.SH"],
    [".sh"],
  ])("refuse %j", (p) => {
    expect(validatePath(p).ok).toBe(false);
  });

  it("refuse un non-texte", () => {
    expect(validatePath(undefined).ok).toBe(false);
    expect(validatePath(12).ok).toBe(false);
  });
});

describe("bibliothèque", () => {
  it("crée les trois exemples à la première lecture, une seule fois", async () => {
    const list = await listFiles(t.db, A);
    expect(list.map((f) => f.path)).toEqual(["exemples/bonjour.py", "exemples/bonjour.sh", "exemples/requete_http.js"]);
    expect(list.map((f) => f.language)).toEqual(["python", "bash", "js"]);
    expect((await listFiles(t.db, A)).length).toBe(3);
    // Exemple bash (missions Linux) : commenté en français, avec un argument et une boucle.
    const sh = await readFile(t.db, A, "exemples/bonjour.sh");
    expect(sh.ok && sh.file.content).toMatch(/^#!\/bin\/bash\n# Premier script bash/);
    expect(sh.ok && sh.file.content).toContain("${1:-toi}");
    const py = await readFile(t.db, A, "exemples/bonjour.py");
    expect(py.ok && py.file.content).toContain("dans le panneau Sortie");
    expect(py.ok && py.file.content).not.toContain("en dessous");
    expect(py.ok && py.file.content).toContain("input(");
    const js = await readFile(t.db, A, "exemples/requete_http.js");
    expect(js.ok && js.file.content).toContain("fetch(");
    expect(js.ok && js.file.content).toContain("http://10.10.0.10/");
  });

  it("ne recrée pas les exemples supprimés", async () => {
    await listFiles(t.db, A);
    await deleteFile(t.db, A, "exemples/bonjour.py");
    expect((await listFiles(t.db, A)).map((f) => f.path)).toEqual(["exemples/bonjour.sh", "exemples/requete_http.js"]);
    await emptied(A);
    expect(await listFiles(t.db, A)).toEqual([]);
  });

  it("n'ajoute pas d'exemples à une bibliothèque déjà utilisée", async () => {
    await writeFile(t.db, A, "mon.py", "print(1)");
    expect((await listFiles(t.db, A)).map((f) => f.path)).toEqual(["mon.py"]);
  });

  it("création, lecture, liste triée avec taille, remplacement", async () => {
    await emptied(A);
    expect(await writeFile(t.db, A, "b.py", "é")).toMatchObject({ ok: true, created: true });
    await writeFile(t.db, A, "a.js", "x");
    expect(await writeFile(t.db, A, "b.py", "print(2)")).toMatchObject({ ok: true, created: false });
    const list = await listFiles(t.db, A);
    expect(list.map((f) => [f.path, f.language, f.size])).toEqual([
      ["a.js", "js", 1],
      ["b.py", "python", 8],
    ]);
    const r = await readFile(t.db, A, "b.py");
    expect(r.ok && r.file.content).toBe("print(2)");
  });

  it("taille en octets UTF-8 : 100 000 octets acceptés, 100 001 octets refusés", async () => {
    expect(MAX_FILE_BYTES).toBe(100_000);
    expect((await writeFile(t.db, A, "ok.py", "a".repeat(100_000))).ok).toBe(true);
    expect(await writeFile(t.db, A, "gros.py", "a".repeat(100_001))).toMatchObject({ ok: false, code: "too_large" });
    // Multi-octets : 50 000 « é » (2 octets) = 100 000 octets ; un octet de plus est refusé.
    expect((await writeFile(t.db, A, "accents.py", "é".repeat(50_000))).ok).toBe(true);
    expect(await writeFile(t.db, A, "accents2.py", "é".repeat(50_000) + "a")).toMatchObject({ code: "too_large" });
    // 100 000 caractères mais 200 000 octets
    expect(await writeFile(t.db, A, "accents3.py", "é".repeat(100_000))).toMatchObject({ code: "too_large" });
    expect(Buffer.byteLength("é".repeat(50_000) + "a")).toBe(100_001);
    expect((await readFile(t.db, A, "gros.py")).ok).toBe(false);
    // Un remplacement trop gros ne touche pas l'existant
    expect(await writeFile(t.db, A, "ok.py", "a".repeat(100_001))).toMatchObject({ code: "too_large" });
    const r = await readFile(t.db, A, "ok.py");
    expect(r.ok && r.file.content.length).toBe(100_000);
  });

  it("201e fichier refusé (conflit), le remplacement d'un existant reste permis", async () => {
    await emptied(A);
    for (let i = 0; i < MAX_FILES_PER_USER; i++) expect((await writeFile(t.db, A, `f${i}.py`, "")).ok).toBe(true);
    expect(await writeFile(t.db, A, "de-trop.py", "")).toMatchObject({ ok: false, code: "conflict" });
    expect((await writeFile(t.db, A, "f0.py", "x")).ok).toBe(true);
    // Un autre compte n'est pas touché par la limite
    expect((await writeFile(t.db, B, "a.py", "")).ok).toBe(true);
  });

  it("mode create refuse un chemin existant", async () => {
    await writeFile(t.db, A, "a.py", "1");
    expect(await writeFile(t.db, A, "a.py", "2", { mode: "create" })).toMatchObject({ code: "conflict" });
    const r = await readFile(t.db, A, "a.py");
    expect(r.ok && r.file.content).toBe("1");
  });

  it("chemins invalides refusés partout", async () => {
    expect(await writeFile(t.db, A, "../x.py", "")).toMatchObject({ code: "invalid" });
    expect(await readFile(t.db, A, "/x.py")).toMatchObject({ code: "invalid" });
    expect(await deleteFile(t.db, A, "a.txt")).toMatchObject({ code: "invalid" });
    await writeFile(t.db, A, "a.py", "");
    expect(await renameFile(t.db, A, "a.py", "a/../b.py")).toMatchObject({ code: "invalid" });
    expect(await renameFile(t.db, A, "./a.py", "b.py")).toMatchObject({ code: "invalid" });
  });

  it("renommage : déplace, met à jour le langage, refuse un chemin pris ou un fichier absent", async () => {
    await writeFile(t.db, A, "a.py", "contenu");
    await writeFile(t.db, A, "b.py", "autre");
    expect(await renameFile(t.db, A, "a.py", "b.py")).toMatchObject({ ok: false, code: "conflict" });
    expect(await renameFile(t.db, A, "zzz.py", "c.py")).toMatchObject({ code: "not_found" });
    expect(await renameFile(t.db, A, "a.py", "dir/a.js")).toMatchObject({ ok: true, path: "dir/a.js" });
    expect(await readFile(t.db, A, "a.py")).toMatchObject({ code: "not_found" });
    const r = await readFile(t.db, A, "dir/a.js");
    expect(r.ok && [r.file.content, r.file.language]).toEqual(["contenu", "js"]);
    const b = await readFile(t.db, A, "b.py");
    expect(b.ok && b.file.content).toBe("autre");
  });

  it("suppression : 404 ensuite", async () => {
    await writeFile(t.db, A, "a.py", "");
    expect((await deleteFile(t.db, A, "a.py")).ok).toBe(true);
    expect(await deleteFile(t.db, A, "a.py")).toMatchObject({ code: "not_found" });
  });

  it("l'utilisateur B ne lit, ne liste, ne modifie ni ne supprime les fichiers de A", async () => {
    await emptied(A);
    await writeFile(t.db, A, "secret.py", "mot de passe");
    await emptied(B);
    expect(await listFiles(t.db, B)).toEqual([]);
    expect(await readFile(t.db, B, "secret.py")).toMatchObject({ code: "not_found" });
    expect(await deleteFile(t.db, B, "secret.py")).toMatchObject({ code: "not_found" });
    expect(await renameFile(t.db, B, "secret.py", "pris.py")).toMatchObject({ code: "not_found" });
    // B écrit le même chemin : sa propre copie, A intact
    await writeFile(t.db, B, "secret.py", "à moi");
    const a = await readFile(t.db, A, "secret.py");
    expect(a.ok && a.file.content).toBe("mot de passe");
  });

  it("version (updatedAt) : update refuse une base périmée (stale) ou un fichier absent (not_found, jamais recréé)", async () => {
    const created = await writeFile(t.db, A, "a.py", "1", { mode: "create" });
    if (!created.ok) throw new Error("création");
    const v1 = created.updatedAt;
    const w = await writeFile(t.db, A, "a.py", "2", { mode: "update", base: v1 });
    if (!w.ok) throw new Error("écriture");
    // Strictement croissante, même dans la même milliseconde.
    expect(Date.parse(w.updatedAt)).toBeGreaterThan(Date.parse(v1));
    const r = await readFile(t.db, A, "a.py");
    expect(r.ok && r.file.updatedAt).toBe(w.updatedAt);
    // Écriture fondée sur l'ancienne version : refusée, le contenu reste.
    expect(await writeFile(t.db, A, "a.py", "perdu ?", { mode: "update", base: v1 })).toEqual({
      ok: false,
      code: "stale",
      error: "Ce fichier a été modifié ailleurs.",
    });
    expect(await readFile(t.db, A, "a.py")).toMatchObject({ ok: true, file: { content: "2" } });
    // Sans base : pas de contrôle (« Écraser avec ma version »).
    expect((await writeFile(t.db, A, "a.py", "3", { mode: "update" })).ok).toBe(true);
    // Fichier absent : 404, rien n'est créé.
    expect(await writeFile(t.db, A, "absent.py", "x", { mode: "update" })).toMatchObject({ code: "not_found" });
    expect(await readFile(t.db, A, "absent.py")).toMatchObject({ code: "not_found" });
  });

  it("version : renommage et suppression refusent une base périmée ; le renommage conserve la version", async () => {
    const c = await writeFile(t.db, A, "a.py", "1", { mode: "create" });
    if (!c.ok) throw new Error("création");
    const w = await writeFile(t.db, A, "a.py", "2", { mode: "update", base: c.updatedAt });
    if (!w.ok) throw new Error("écriture");
    expect(await renameFile(t.db, A, "a.py", "b.py", c.updatedAt)).toMatchObject({ code: "stale" });
    expect(await deleteFile(t.db, A, "a.py", c.updatedAt)).toMatchObject({ code: "stale" });
    expect((await readFile(t.db, A, "a.py")).ok).toBe(true);
    expect(await renameFile(t.db, A, "a.py", "b.py", w.updatedAt)).toEqual({ ok: true, path: "b.py", updatedAt: w.updatedAt });
    const b = await readFile(t.db, A, "b.py");
    expect(b.ok && b.file.updatedAt).toBe(w.updatedAt);
    expect(await deleteFile(t.db, A, "b.py", w.updatedAt)).toEqual({ ok: true });
  });

  it("les fichiers disparaissent avec le compte", async () => {
    await writeFile(t.db, A, "a.py", "");
    t.client.prepare("delete from user where id = ?").run(A);
    expect(t.db.select().from(userFiles).all()).toEqual([]);
  });
});
