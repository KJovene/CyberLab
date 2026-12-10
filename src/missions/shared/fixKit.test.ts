import { describe, expect, it } from "vitest";
import type { HttpResponse } from "../../engine/world/types";
import {
  activeAccounts,
  containsWord,
  exposedPasswordAttack,
  homepageWorks,
  leakingPages,
  parseAccounts,
  passwordWeakness,
  secretsIn,
  strongPasswordsCheck,
  weaknessText,
} from "./fixKit";

const page = (status: number, body: string): HttpResponse => ({ status, headers: {}, body });

describe("parseAccounts / activeAccounts", () => {
  it("ignore lignes vides, commentaires et lignes sans utilisateur ; retire les blancs autour", () => {
    const text = "# en-tête\n\n  # webadmin:Pixel2024!\n webadmin : Lanterne-Corail-58! \nsans-deux-points\n:orphelin\nstagiaire:\n";
    expect(parseAccounts(text)).toEqual([
      { user: "webadmin", pass: "Lanterne-Corail-58!" },
      { user: "stagiaire", pass: "" },
    ]);
  });

  it("un mot de passe vide désactive le compte", () => {
    expect(activeAccounts(parseAccounts("a:\nb:   \nc:x\n"))).toEqual([{ user: "c", pass: "x" }]);
  });

  it("le mot de passe peut contenir « : »", () => {
    expect(parseAccounts("a:b:c\n")).toEqual([{ user: "a", pass: "b:c" }]);
  });
});

describe("passwordWeakness", () => {
  const kind = (p: string, forbidden: string[] = []) => passwordWeakness(p, forbidden)?.kind ?? null;

  it("robuste : 12 points de code ou plus, lettres, chiffres, symbole, sans mot interdit ni année", () => {
    for (const p of ["Lanterne-Corail-58!", "Velo-Lagune-Orage-29!", "Falaise-Tram-Orbite-73!", "Éléphant-Gris-42?"]) {
      expect(passwordWeakness(p, ["pixel", "martin"]), p).toBeNull();
    }
  });

  it("longueur en points de code, pas en unités UTF-16", () => {
    // 11 points de code dont un emoji (2 unités UTF-16) : trop court.
    expect(kind("Abcdefgh1-😀")).toBe("length");
    expect(kind("Abcdefgh1-😀x")).toBeNull();
  });

  it("lettre, chiffre, symbole (une espace n'est pas un symbole)", () => {
    expect(kind("123456789-!!")).toBe("letter");
    expect(kind("Soleil-Lune-Etoile")).toBe("digit");
    expect(kind("SansSymbole58")).toBe("symbol");
    expect(kind("Sans Symbole 58")).toBe("symbol");
  });

  it("mots interdits, même déguisés : casse, accents, leet (0 3 4 5 7 $ @ 1)", () => {
    const forbidden = ["martin", "studio", "deploy", "boulangerie"];
    for (const [p, word] of [
      ["MARTIN-long-mot-42!", "martin"],
      ["M4rt1n-long-mot-42!", "martin"],
      ["5tudi0-long-mot-42!", "studio"],
      ["$7udio-long-mot-42!", "studio"],
      ["Dep1oy-long-mot-42!", "deploy"],
      ["Déploy-long-mot-42!", "deploy"],
      ["B0ul@ngerie-long-42!", "boulangerie"],
    ]) {
      expect(passwordWeakness(p, forbidden), p).toEqual({ kind: "word", word });
    }
  });

  it("une année isolée 19xx ou 20xx ; d'autres nombres non", () => {
    expect(kind("Falaise-Tram-2024!")).toBe("year");
    expect(kind("Orbite#1987-Falaise")).toBe("year");
    expect(kind("Falaise-Tram-12034!")).toBeNull();
    expect(kind("Falaise-Tram-1850!")).toBeNull();
  });

  it("weaknessText : une phrase par faiblesse", () => {
    expect(weaknessText({ kind: "word", word: "studio" })).toContain("« studio »");
    expect(weaknessText({ kind: "year" })).toContain("année");
    expect(weaknessText({ kind: "length" })).toBe("moins de 12 caractères");
  });

  it("strongPasswordsCheck : chaque compte actif ; aucun compte actif → absent", () => {
    expect(strongPasswordsCheck(parseAccounts("a:Lanterne-Corail-58!\nb:\n"), [], "users.conf")).toEqual({ passed: true });
    expect(strongPasswordsCheck(parseAccounts("a:Lanterne-Corail-58!\nb:soleil\n"), [], "users.conf")).toEqual({
      passed: false,
      detail: "Mot de passe de b : moins de 12 caractères.",
    });
    expect(strongPasswordsCheck([], [], "users.conf")).toEqual({ passed: false, detail: "Aucun compte actif dans users.conf." });
  });
});

describe("exposedPasswordAttack", () => {
  it("essaie chaque compte une fois ; échoue au premier HTTP 200", () => {
    const tried: string[] = [];
    const login = (accepted: string) => (user: string, pass: string) => {
      tried.push(`${user}:${pass}`);
      return page(user === accepted ? 200 : 401, "");
    };
    expect(exposedPasswordAttack({ users: ["admin", "gerant", "admin"], password: "admin123", login: login("gerant") })).toEqual({
      passed: false,
      detail: "Connexion acceptée pour « gerant » (HTTP 200) : le mot de passe exposé fonctionne encore.",
    });
    tried.length = 0;
    expect(exposedPasswordAttack({ users: ["admin", "admin"], password: "admin123", login: login("personne") })).toEqual({
      passed: true,
      detail: "Connexion refusée (HTTP 401).",
    });
    expect(tried).toEqual(["admin:admin123"]);
  });
});

describe("secretsIn / leakingPages", () => {
  const accounts = parseAccounts("martin:Velo-Lagune-Orage-29!\ncourt:abc\nmoyen:Soleil12\n");

  it("mot entier, dans tout le corps ; mots de passe exposés n'importe où", () => {
    expect(containsWord("compte = martin:Velo-Lagune-Orage-29!", "Velo-Lagune-Orage-29!")).toBe(true);
    expect(containsWord("XVelo-Lagune-Orage-29!", "Velo-Lagune-Orage-29!")).toBe(false);
    expect(containsWord("Soleil12x", "Soleil12")).toBe(false);
    expect(containsWord("<p>Soleil12</p>", "Soleil12")).toBe(true);
    expect(secretsIn("<!-- admin / admin123 -->", ["admin123"], accounts)).toEqual(["admin123"]);
    expect(secretsIn("<p hidden>Velo-Lagune-Orage-29!</p>", [], accounts)).toEqual(["le mot de passe actuel de martin"]);
  });

  it("mot de passe court (moins de 8 caractères) : seulement hors des lignes inchangées de la page d'origine", () => {
    // Recopié dans la page : refusé, même court.
    expect(secretsIn("<!-- compte de test : webadmin:Abc12!x -->", [], parseAccounts("webadmin:Abc12!x"))).toEqual([
      "le mot de passe actuel de webadmin",
    ]);
    expect(secretsIn("Nouveau mot de passe : Pain7!x\n", [], parseAccounts("martin:Pain7!x"), "Notes d'installation\n")).toEqual([
      "le mot de passe actuel de martin",
    ]);
    // Lignes d'origine gardées telles quelles (blancs autour ignorés) : un mot présent par hasard, pas une fuite.
    const start = "<title>Studio Pixel</title>\n<h1>Studio Pixel</h1>\n<p>abc abc abc</p>\n";
    const pixel = parseAccounts("webadmin:Pixel");
    expect(secretsIn("  <h1>Studio Pixel</h1>\n<p>abc abc abc</p>", [], accounts, start)).toEqual([]);
    expect(secretsIn("<h1>Studio Pixel</h1>\n<p>autre</p>\n", [], pixel, start)).toEqual([]);
    // Ligne ajoutée ou modifiée : toujours une fuite, même si le mot figure ailleurs dans l'origine.
    expect(secretsIn("<h1>Studio Pixel</h1>\n<!-- webadmin / Pixel -->\n", [], pixel, start)).toEqual(["le mot de passe actuel de webadmin"]);
    expect(secretsIn("<title>Studio</title>\n<h1>Studio Pixel</h1>\n<!-- webadmin / Pixel -->", [], pixel, start)).toEqual([
      "le mot de passe actuel de webadmin",
    ]);
    expect(secretsIn("<h1>Studio Pixel</h1><!-- webadmin / Pixel -->", [], pixel, start)).toEqual(["le mot de passe actuel de webadmin"]);
    // Une ligne d'origine ne couvre qu'une copie d'elle-même.
    expect(secretsIn("<h1>Studio Pixel</h1>\n<h1>Studio Pixel</h1>\n", [], pixel, "<h1>Studio Pixel</h1>\n")).toEqual([
      "le mot de passe actuel de webadmin",
    ]);
    expect(secretsIn("<p>abc</p>", [], accounts, start)).toEqual(["le mot de passe actuel de court"]);
    expect(secretsIn("abcd xabc", [], accounts)).toEqual([]);
    // 8 caractères ou plus : toute occurrence compte, même sur une ligne d'origine.
    expect(secretsIn("mot : Soleil12", [], accounts, "mot : Soleil12")).toEqual(["le mot de passe actuel de moyen"]);
    // Mot de passe exposé : n'importe où, inchangé.
    expect(secretsIn("<p>abc abc abc</p>\nadmin123", ["admin123"], accounts, start)).toEqual(["admin123"]);
  });

  it("première page en HTTP 200 qui fuit ; sinon le statut de chaque page", () => {
    const pages: Record<string, HttpResponse> = {
      "/a": page(404, "Velo-Lagune-Orage-29!"),
      "/b": page(200, "rien"),
      "/c": page(200, "admin123"),
    };
    const get = (url: string) => pages[url] ?? null;
    expect(leakingPages({ urls: ["/a", "/b", "/c"], get, exposed: ["admin123"], accounts })).toEqual({
      passed: false,
      detail: "/c (HTTP 200) contient encore un mot de passe : admin123.",
    });
    expect(leakingPages({ urls: ["/a", "/b", "/d"], get, exposed: ["admin123"], accounts })).toEqual({
      passed: true,
      detail: "/a : HTTP 404 ; /b : HTTP 200 ; /d : pas de réponse.",
    });
  });

  it("mots de passe courts comparés à la page d'origine servie à la même adresse (HTTP 200 seulement)", () => {
    const short = parseAccounts("martin:Pain7!x\nbob:Pain\n");
    const pages: Record<string, HttpResponse> = { "/robots.txt": page(200, "Pain\nPain7!x"), "/notes.txt": page(200, "Pain") };
    const start: Record<string, HttpResponse> = { "/robots.txt": page(200, "Pain"), "/notes.txt": page(404, "Pain") };
    const get = (url: string) => pages[url] ?? null;
    const original = (url: string) => start[url] ?? null;
    expect(leakingPages({ urls: ["/robots.txt"], get, exposed: [], accounts: short, original })).toEqual({
      passed: false,
      detail: "/robots.txt (HTTP 200) contient encore un mot de passe : le mot de passe actuel de martin.",
    });
    // Une page d'origine en erreur ne sert aucun mot : « Pain » ajouté à /notes.txt est une fuite.
    expect(leakingPages({ urls: ["/notes.txt"], get, exposed: [], accounts: short, original }).passed).toBe(false);
    pages["/robots.txt"] = page(200, "Pain");
    expect(leakingPages({ urls: ["/robots.txt"], get, exposed: [], accounts: short, original }).passed).toBe(true);
    // Sans page d'origine : toute occurrence compte.
    expect(leakingPages({ urls: ["/robots.txt"], get, exposed: [], accounts: short }).passed).toBe(false);
  });
});

describe("homepageWorks", () => {
  it("HTTP 200 et le nom attendu", () => {
    expect(homepageWorks(page(200, "<h1>Studio Pixel</h1>"), "Studio Pixel", "Studio Pixel")).toEqual({ passed: true });
    expect(homepageWorks(null, "Studio Pixel", "Studio Pixel").detail).toBe("Le site ne répond plus.");
    expect(homepageWorks(page(404, ""), "Studio Pixel", "Studio Pixel").detail).toBe("La page d'accueil répond HTTP 404.");
    expect(homepageWorks(page(200, "vide"), "Boulangerie Martin", "la boulangerie").detail).toBe("La page d'accueil ne présente plus la boulangerie.");
  });
});
