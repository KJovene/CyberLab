import { describe, expect, it } from "vitest";
import { Random } from "../fuzz/random";
import { randomFileSuite } from "./random";
import { DISK_STARTED_AT_MS, recordFileSuite, serializeFileSuite } from "./record";
import { FILE_SUITES } from "./suites";

const files = FILE_SUITES.map((suite) => recordFileSuite(suite));
const operations = files.flatMap((f) => f.operations);

describe("suites d'opérations de fichiers", () => {
  it("au moins 30, aux noms uniques et décrits", () => {
    expect(FILE_SUITES.length).toBeGreaterThanOrEqual(30);
    expect(new Set(FILE_SUITES.map((s) => s.name)).size).toBe(FILE_SUITES.length);
    for (const s of FILE_SUITES) expect(s.covers.trim(), s.name).not.toBe("");
  });

  it("chaque erreur du système de fichiers y est obtenue", () => {
    const errors = new Set(operations.flatMap((o) => ("error" in o ? [o.error] : [])));
    const all = ["ENOENT", "EISDIR", "ENOTDIR", "EEXIST", "ENOSPC", "EACCES", "EPERM", "ELOOP", "ENAMETOOLONG", "ENOTEMPTY", "EINVAL", "EBUSY"];
    expect([...errors].sort()).toEqual(all.sort());
  });

  it("chaque opération y réussit au moins une fois, avec ses arguments facultatifs", () => {
    const done = new Set(operations.flatMap((o) => ("result" in o ? [o.name] : [])));
    expect([...done].sort()).toEqual(
      "chmod chown list lstat mkdir mkdirp nodeCount pathOfIno read realpath remove rename rmdir stat symlink touch usage utime walkSteps write".split(" "),
    );
    for (const option of ["append", "mode", "parentMode", "follow"]) expect(operations.some((o) => option in o.arguments), option).toBe(true);
  });

  it("le JSON écrit à la main (une opération par ligne) se relit à l'identique", () => {
    for (const file of files) expect(JSON.parse(serializeFileSuite(file)), file.name).toEqual(JSON.parse(JSON.stringify(file)));
  });

  it("opérations tirées au sort : mêmes tirages avec la même graine, erreurs et réussites mêlées", () => {
    const draw = (seed: number) => {
      const random = new Random(seed);
      return Array.from({ length: 50 }, () => randomFileSuite(random, "x", DISK_STARTED_AT_MS));
    };
    expect(draw(3)).toEqual(draw(3));
    const drawn = draw(3).flatMap((file) => file.operations);
    const failed = drawn.filter((o) => "error" in o).length / drawn.length;
    expect(failed).toBeGreaterThan(0.3);
    expect(failed).toBeLessThan(0.8);
    // Composants parcourus : demandés souvent, jamais après une opération dont le compte peut différer.
    const counted = drawn.flatMap((o, k) => (o.name === "walkSteps" ? [drawn[k - 1]] : []));
    expect(counted.length).toBeGreaterThan(100);
    const errors = new Set(counted.map((o) => ("error" in o ? o.error : null)));
    expect(errors).not.toContain("ELOOP");
    expect(errors).toContain("ENAMETOOLONG");
  });
});
