import { readText } from "../../engine/world/readText";
import type { HttpResponse, World } from "../../engine/world/types";

/**
 * Boîte à outils des phases de correction : lecture des fichiers de comptes, robustesse des mots de
 * passe, attaques rejouées communes (mot de passe exposé, page qui laisse fuir un secret) et test de la
 * page d'accueil. Les missions s'en servent pour que les mêmes règles valent partout.
 */

/** Résultat d'un test de correction (`FixTest.check`). */
export type FixOutcome = { passed: boolean; detail?: string };

/** Compte d'un fichier `utilisateur:mot de passe`. Un mot de passe vide désactive le compte. */
export interface ParsedAccount {
  user: string;
  pass: string;
}

/**
 * Comptes d'un fichier `utilisateur:mot de passe`, une ligne par compte, espaces autour du nom et du mot
 * de passe retirés. Ignorés : lignes vides, commentaires (`#`), lignes sans « : » ou sans utilisateur.
 * Un mot de passe vide désactive le compte (il reste dans la liste : voir `activeAccounts`).
 */
export function parseAccounts(text: string): ParsedAccount[] {
  return text.split("\n").flatMap((raw) => {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) return [];
    const i = line.indexOf(":");
    const user = i > 0 ? line.slice(0, i).trim() : "";
    return user === "" ? [] : [{ user, pass: line.slice(i + 1).trim() }];
  });
}

/** Comptes du fichier `path` de l'hôte `ip` (hôte ou fichier absent : aucun compte). */
export function readAccounts(world: World, ip: string, path: string): ParsedAccount[] {
  const host = world.hosts.find((h) => h.ip === ip);
  return parseAccounts((host && readText(host, path)) ?? "");
}

/** Comptes actifs : un mot de passe vide désactive le compte (aucune connexion possible). */
export const activeAccounts = (accounts: readonly ParsedAccount[]): ParsedAccount[] => accounts.filter((a) => a.pass !== "");

// --- Robustesse des mots de passe ---

/** Raison pour laquelle un mot de passe se devine (voir `passwordWeakness`). */
export type PasswordWeakness =
  | { kind: "word"; word: string }
  | { kind: "year" }
  | { kind: "length" }
  | { kind: "letter" }
  | { kind: "digit" }
  | { kind: "symbol" };

/** Longueur minimale d'un mot de passe robuste, en caractères (points de code). */
export const MIN_PASSWORD_LENGTH = 12;

const LEET: Record<string, string> = { "0": "o", "3": "e", "4": "a", "5": "s", "7": "t", $: "s", "@": "a" };
const YEAR = /(?<!\d)(?:19|20)\d\d(?!\d)/;

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Formes « déguisées » d'un mot de passe : sans majuscules ni accents, chiffres et symboles remis en
 * lettres (0 → o, 3 → e, 4 → a, 5 → s, 7 → t, $ → s, @ → a ; 1 → i ou l, d'où deux formes).
 */
export function plainForms(p: string): string[] {
  const base = plain(p).replace(/[03457$@]/g, (c) => LEET[c]);
  return [base.replace(/1/g, "i"), base.replace(/1/g, "l")];
}

/**
 * Pourquoi un mot de passe n'est pas robuste, sinon `null`. Dans l'ordre : il contient un mot interdit
 * (`forbidden` : nom de l'entreprise, du compte…, même déguisé, voir `plainForms`), une année (19xx ou
 * 20xx), moins de 12 caractères (points de code), aucune lettre, aucun chiffre, aucun symbole.
 */
export function passwordWeakness(p: string, forbidden: readonly string[]): PasswordWeakness | null {
  const forms = plainForms(p);
  const word = forbidden.find((w) => forms.some((f) => f.includes(plain(w))));
  if (word !== undefined) return { kind: "word", word };
  if (YEAR.test(p)) return { kind: "year" };
  if ([...p].length < MIN_PASSWORD_LENGTH) return { kind: "length" };
  if (!/\p{L}/u.test(p)) return { kind: "letter" };
  if (!/\p{N}/u.test(p)) return { kind: "digit" };
  if (!/[^\p{L}\p{N}\s]/u.test(p)) return { kind: "symbol" };
  return null;
}

/** Explication en français d'une faiblesse (« contient une année »…). */
export function weaknessText(w: PasswordWeakness): string {
  switch (w.kind) {
    case "word":
      return `contient « ${w.word} » (même déguisé : majuscules, accents, 0 pour o, 3 pour e…)`;
    case "year":
      return "contient une année (19xx ou 20xx), facile à deviner";
    case "length":
      return `moins de ${MIN_PASSWORD_LENGTH} caractères`;
    case "letter":
      return "aucune lettre";
    case "digit":
      return "aucun chiffre";
    case "symbol":
      return "aucun symbole";
  }
}

/** Renforcement « mots de passe robustes » : chaque compte actif doit avoir un mot de passe robuste. */
export function strongPasswordsCheck(accounts: readonly ParsedAccount[], forbidden: readonly string[], fileName: string): FixOutcome {
  const list = activeAccounts(accounts);
  if (list.length === 0) return { passed: false, detail: `Aucun compte actif dans ${fileName}.` };
  for (const a of list) {
    const why = passwordWeakness(a.pass, forbidden);
    if (why !== null) return { passed: false, detail: `Mot de passe de ${a.user} : ${weaknessText(why)}.` };
  }
  return { passed: true };
}

// --- Attaques rejouées ---

/**
 * Le mot de passe exposé essayé sur chaque compte de `users` (le compte d'origine d'abord, puis les
 * comptes existants : un compte renommé qui le garde reste ouvert). Échoue (attaque réussie) dès qu'une
 * connexion répond HTTP 200.
 */
export function exposedPasswordAttack(opts: {
  users: readonly string[];
  password: string;
  login: (user: string, pass: string) => HttpResponse | null;
}): FixOutcome {
  let status: number | undefined;
  for (const user of new Set(opts.users)) {
    const res = opts.login(user, opts.password);
    if (res?.status === 200) {
      return { passed: false, detail: `Connexion acceptée pour « ${user} » (HTTP 200) : le mot de passe exposé fonctionne encore.` };
    }
    status ??= res?.status;
  }
  return { passed: true, ...(status !== undefined ? { detail: `Connexion refusée (HTTP ${status}).` } : {}) };
}

/**
 * En dessous, le mot de passe d'un compte peut être un mot présent par hasard dans une page : seules
 * comptent ses occurrences hors des lignes inchangées de la page d'origine (voir `secretsIn`).
 */
export const MIN_LEAK_LENGTH = 8;

const isWordChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/**
 * `secret` apparaît dans `text` comme un mot entier : une extrémité faite d'une lettre ou d'un chiffre ne
 * touche pas une autre lettre ou un autre chiffre (comme `\b`).
 */
export function containsWord(text: string, secret: string): boolean {
  if (secret === "") return false;
  const startsWord = isWordChar(secret[0]);
  const endsWord = isWordChar(secret[secret.length - 1]);
  for (let i = text.indexOf(secret); i !== -1; i = text.indexOf(secret, i + 1)) {
    const before = startsWord && isWordChar(text[i - 1]);
    const after = endsWord && isWordChar(text[i + secret.length]);
    if (!before && !after) return true;
  }
  return false;
}

/**
 * Lignes de `text` (blancs autour retirés) ajoutées ou modifiées par rapport à `original` : chaque ligne
 * d'origine ne couvre qu'une seule copie d'elle-même, à l'identique.
 */
function changedLines(text: string, original: string): string[] {
  const left = new Map<string, number>();
  for (const line of original.split("\n")) left.set(line.trim(), (left.get(line.trim()) ?? 0) + 1);
  return text.split("\n").flatMap((raw) => {
    const line = raw.trim();
    const n = left.get(line) ?? 0;
    if (n === 0) return [line];
    left.set(line, n - 1);
    return [];
  });
}

/**
 * Secrets lisibles dans un texte (tout le corps d'une page) : chaque mot de passe exposé (n'importe où),
 * et le mot de passe actuel de chaque compte actif, cherché comme un mot entier. Un mot de passe de moins
 * de `MIN_LEAK_LENGTH` caractères n'est cherché que dans les lignes ajoutées ou modifiées par rapport à
 * `original`, le corps d'origine de la même page (règle P6-R3) : aucun faux positif sur un mot d'une ligne
 * restée telle quelle, mais un mot de passe court recopié n'importe où ailleurs est une fuite, même si la
 * page a été réécrite pour en retirer d'autres occurrences.
 */
export function secretsIn(text: string, exposed: readonly string[], accounts: readonly ParsedAccount[], original = ""): string[] {
  const found = exposed.filter((p) => p !== "" && text.includes(p));
  let changed: string[] | undefined;
  for (const a of activeAccounts(accounts)) {
    if (exposed.includes(a.pass)) continue;
    const leaked =
      [...a.pass].length < MIN_LEAK_LENGTH
        ? (changed ??= changedLines(text, original)).some((line) => containsWord(line, a.pass))
        : containsWord(text, a.pass);
    if (leaked) found.push(`le mot de passe actuel de ${a.user}`);
  }
  return found;
}

/**
 * Pages publiques demandées une à une : échoue (fuite) sur la première servie en HTTP 200 qui contient un
 * secret (`secretsIn`), sinon réussit avec le statut de chaque page. `original` : la page servie à la
 * même adresse dans le monde de départ (son corps, si HTTP 200, est la référence des mots de passe courts).
 */
export function leakingPages(opts: {
  urls: readonly string[];
  get: (url: string) => HttpResponse | null;
  exposed: readonly string[];
  accounts: readonly ParsedAccount[];
  original?: (url: string) => HttpResponse | null;
}): FixOutcome {
  const statuses: string[] = [];
  for (const url of opts.urls) {
    const res = opts.get(url);
    statuses.push(`${url} : ${res ? `HTTP ${res.status}` : "pas de réponse"}`);
    if (res?.status !== 200) continue;
    const start = opts.original?.(url);
    const found = secretsIn(res.body, opts.exposed, opts.accounts, start?.status === 200 ? start.body : "");
    if (found.length > 0) return { passed: false, detail: `${url} (HTTP 200) contient encore un mot de passe : ${found.join(", ")}.` };
  }
  return { passed: true, detail: `${statuses.join(" ; ")}.` };
}

/**
 * Pages du monde de départ d'une mission (`createWorld` : un monde neuf, sans correction), demandées par
 * `get` une fois par adresse puis gardées : la référence `original` de `leakingPages`.
 */
export function startingPages(
  createWorld: () => World,
  get: (world: World, url: string) => HttpResponse | null,
): (url: string) => HttpResponse | null {
  const cache = new Map<string, HttpResponse | null>();
  return (url) => {
    if (!cache.has(url)) cache.set(url, get(createWorld(), url));
    return cache.get(url)!;
  };
}

/** Test fonctionnel de la page d'accueil : elle répond HTTP 200 et présente toujours `mustContain`. */
export function homepageWorks(res: HttpResponse | null, mustContain: string, name: string): FixOutcome {
  if (!res) return { passed: false, detail: "Le site ne répond plus." };
  if (res.status !== 200) return { passed: false, detail: `La page d'accueil répond HTTP ${res.status}.` };
  if (!res.body.includes(mustContain)) return { passed: false, detail: `La page d'accueil ne présente plus ${name}.` };
  return { passed: true };
}
