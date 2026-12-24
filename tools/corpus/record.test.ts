import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { asRunAction } from "@/engine/game/runActions";
import { MissionRun } from "@/engine/game/missionRun";
import type { Word } from "@/engine/shell/ast";
import { lex, type Token } from "@/engine/shell/lexer";
import { MAX_COMMAND_LENGTH } from "@/lib/limits";
import { getMission } from "@/missions";
import { RunActionsSchema } from "@/server/progress";
import { STAGE1_COMMANDS } from "./ported";
import { checkCorpus, corpusFolder, recordScenario, serializeCorpusFile } from "./record";
import { SCENARIOS, UNKNOWN_COMMANDS } from "./scenarios";

const CORPUS_DIR = corpusFolder("etape-1");
const files = SCENARIOS.map(recordScenario);
const fileOf = (name: string) => files.find((f) => f.name === name)!;

const linesOf = (s: (typeof SCENARIOS)[number]) =>
  s.actions.flatMap((a) => {
    const known = asRunAction(a);
    return known?.type === "cmd" ? [known.line] : [];
  });
const allLines = SCENARIOS.flatMap(linesOf);

describe("enregistrement", () => {
  it("le même scénario enregistré deux fois donne le même JSON", () => {
    for (const s of SCENARIOS) expect(serializeCorpusFile(recordScenario(s)), s.name).toBe(serializeCorpusFile(recordScenario(s)));
  });

  it("la solution de l'initiation finit capturée, 5/5, par le commentaire HTML", () => {
    const { final } = fileOf("solution");
    expect(final).toMatchObject({ captured: true, done: 5, total: 5, hintsUsed: 0, paths: ["commentaire-html"], xp: 100 });
    expect(final.objectives.every((o) => o.done && !o.current)).toBe(true);
  });

  it("XP de la partie seule : moins 10 % par indice, plancher à 50 %, 0 sans capture", () => {
    expect(fileOf("solution-avec-indices").final).toMatchObject({ captured: true, hintsUsed: 3, xp: 70 });
    expect(fileOf("indices-plancher-xp").final).toMatchObject({ captured: true, hintsUsed: 7, xp: 50 });
    expect(fileOf("indices-connexion").final).toMatchObject({ captured: false, xp: 0 });
  });

  it("les événements de chaque étape sont ceux que l'étape ajoute, dans l'ordre", () => {
    const { steps } = fileOf("solution");
    expect(steps[0].events).toEqual([
      { type: "command_run", name: "cat" },
      { type: "file_read", host: "10.10.0.2", path: "/home/recrue/mission.txt" },
    ]);
    expect(steps[3].events.map((e) => e.type)).toEqual(["command_run", "login_success", "http_request"]);
  });

  it("une action inconnue ou mal formée est gardée à sa place, sans sortie ni événement", () => {
    for (const name of ["action-inconnue", "action-mal-formee"]) {
      const { steps, final } = fileOf(name);
      const foreign = steps.filter((s) => asRunAction(s.action) === null);
      expect(foreign.length, name).toBeGreaterThan(0);
      for (const s of foreign) expect(s, name).toMatchObject({ output: null, events: [] });
      expect(final.actions, name).toEqual(steps.map((s) => s.action));
    }
  });

  it("une action inconnue garde toutes ses valeurs JSON : nombres, imbrications, échappements, clés particulières", () => {
    const { final } = JSON.parse(serializeCorpusFile(fileOf("action-inconnue-json")));
    const foreign = final.actions.filter((a: { type: string }) => a.type !== "cmd");
    const text = JSON.stringify(foreign);
    for (const value of ["9007199254740991", "-9007199254740991", "1e+21", "0.1", "null", "true", "false", "[]", "{}", "é", "🔑", "\\u0001", "\\u001f", '"":', '"__proto__":']) {
      expect(text, value).toContain(value);
    }
    expect(foreign.some((a: object) => Object.hasOwn(a, "__proto__"))).toBe(true);
  });

  it("actions inconnues du corpus acceptées par le serveur actuel ; celles qu'il refuse (400) n'y sont pas", () => {
    for (const s of SCENARIOS.filter((s) => s.name.startsWith("action-inconnue"))) {
      expect(RunActionsSchema.safeParse(s.actions).success, s.name).toBe(true);
    }
    for (const refused of [1, null, "x", [], {}, { type: 3 }, { type: "" }, { type: "x".repeat(65) }, { type: "x", v: "x".repeat(2048) }, { type: "cmd", line: 42 }]) {
      expect(RunActionsSchema.safeParse([refused]).success, JSON.stringify(refused)?.slice(0, 40)).toBe(false);
    }
  });

  it("ligne blanche au sens de JavaScript : ni journal ni horloge ; sinon commande inconnue, journalisée", () => {
    const { steps, final } = fileOf("ligne-blanche-unicode");
    const exitCodes = Object.fromEntries(steps.flatMap((s) => (s.output && "exitCode" in s.output && s.action.type === "cmd" ? [[s.action.line, s.output.exitCode]] : [])));
    expect(exitCodes).toMatchObject({ "\ufeff": 0, "\u2028": 0, "\u3000": 0, "\u2003": 0, "\u0085": 127, "\u180e": 127, "hint\u00a0": 127 });
    expect(final.hintsUsed).toBe(0);
    expect(final.actions.map((a) => ("line" in a ? String(a.line) : a.type)).filter((l) => !l.startsWith("curl"))).toEqual(["\u0085", "\u180e", "hint\u00a0"]);
  });

  it("une commande hint et une commande inconnue avancent l'horloge d'une seconde", () => {
    const dates = fileOf("horloge-actions").steps.flatMap((s) => (s.output && "stdout" in s.output ? (/Date: .* (\S+) GMT/.exec(s.output.stdout)?.[1] ?? []) : []));
    expect(dates).toEqual(["13:32:01", "13:32:03", "13:32:05"]);
  });

  it("refuse d'enregistrer une action qui n'est pas portée à cette étape", () => {
    expect(() =>
      recordScenario({ name: "x", covers: "x", mission: "initiation", actions: [{ type: "fix-check" }] }),
    ).toThrow("fix-check");
    expect(() => recordScenario({ name: "x", covers: "x", mission: "absente", actions: [] })).toThrow("absente");
  });

  it("rejouer le journal final redonne les mêmes événements et le même état", () => {
    for (const f of files) {
      const run = MissionRun.restore(getMission(f.mission)!, f.final.actions, { startedAt: new Date(f.startedAt) });
      expect(run.events.all(), f.name).toEqual(f.steps.flatMap((s) => s.events));
      expect(run.progress(), f.name).toEqual({ done: f.final.done, total: f.final.total, captured: f.final.captured });
      expect(run.actions(), f.name).toEqual(f.final.actions);
      expect(run.session.prompt(), f.name).toBe(f.steps.at(-1)!.prompt);
    }
  });
});

describe("fichiers de backend/corpus/etape-1", () => {
  it("sont à jour, comme ceux de l'étape 2 (sinon : npm run corpus)", () => {
    expect(checkCorpus()).toEqual([]);
  }, 120_000);

  it("un fichier par scénario, au format prévu", () => {
    expect(readdirSync(CORPUS_DIR).sort()).toEqual(SCENARIOS.map((s) => `${s.name}.json`).sort());
    for (const s of SCENARIOS) {
      const json = JSON.parse(readFileSync(path.join(CORPUS_DIR, `${s.name}.json`), "utf8"));
      expect(Object.keys(json), s.name).toEqual(["version", "name", "mission", "startedAt", "steps", "final"]);
      expect(json, s.name).toMatchObject({ version: 1, name: s.name, mission: "initiation" });
      expect(json.steps, s.name).toHaveLength(s.actions.length);
    }
  });

  it("ne contiennent ni substitut UTF-16 isolé (illisible en Rust), ni erreur interne du simulateur", () => {
    for (const f of files) {
      const json = serializeCorpusFile(f);
      expect(json, f.name).not.toMatch(/\\ud[89a-f]/i);
      expect(json, f.name).not.toContain("erreur interne");
    }
  });
});

/** Texte d'un mot sans ses guillemets ni ses échappements (`\cat`, `"cat"` et `cat` : le même nom). */
const wordText = (word: Word) =>
  word.segments
    .map((s) => (s.kind === "double" ? s.parts.map((p) => (p.kind === "literal" ? p.text : "")).join("") : "text" in s ? s.text : ""))
    .join("");

/** Raison pour laquelle une ligne sort de la syntaxe portée à l'étape 1, sinon `null`. */
function outOfScope(line: string): string | null {
  if (line.includes("\n")) return "retour à la ligne";
  if (line.startsWith("^")) return "historique";
  const result = lex(line);
  // Guillemet jamais fermé : seule erreur d'analyse de la syntaxe portée.
  if (!result.ok) return /matching `['"]'$/.test(result.error) ? null : result.error;
  const words = result.tokens.filter((t): t is Extract<Token, { kind: "word" }> => t.kind === "word");
  if (words.length !== result.tokens.length) return "opérateur ou redirection";
  const lineWithoutSingle = line.replace(/\\.|'[^']*'/g, "");
  if (/![^\s=(]/.test(lineWithoutSingle.replace(/!"/g, ""))) return "historique";
  if (/(^|\s)#/.test(lineWithoutSingle.replace(/"(\\.|[^"\\])*"/g, ""))) return "commentaire";
  for (const { word } of words) {
    // Même protégé : le système de fichiers actuel développe lui aussi un « ~ » en tête de chemin.
    if (wordText(word).startsWith("~")) return "tilde";
    // Lecture de gauche à droite : chaque partie protégée est réduite à son guillemet ouvrant.
    if (/\$['"]/.test(word.raw.replace(/\\.|'[^']*'|"(?:\\.|[^"\\])*"/g, (m) => (m[0] === "\\" ? "" : m[0])))) return "$'…' ou $\"…\"";
    for (const s of word.segments) {
      if (s.kind === "param" || s.kind === "subst") return "développement";
      if (s.kind === "double" && s.parts.some((p) => p.kind !== "literal")) return "développement entre guillemets";
      if (s.kind !== "literal") continue;
      if (/[*?[\]]/.test(s.text)) return "motif";
      if (/\{[^}]*(,|\.\.)/.test(s.text)) return "accolades";
    }
  }
  const first = words[0]?.word.raw;
  if (/^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(first ?? "")) return "affectation";
  return null;
}

/** Nom de commande après retrait des guillemets (premier mot), ou `null` (ligne vide, guillemet ouvert). */
function commandName(line: string): string | null {
  // Blanche, même d'espaces insécables : jamais analysée par le shell.
  if (line.trim() === "") return null;
  const result = lex(line);
  const first = result.ok ? result.tokens[0] : undefined;
  return first?.kind === "word" ? wordText(first.word) : null;
}

describe("portée des scénarios (étape 1)", () => {
  it("au moins 60 scénarios, aux noms uniques et décrits", () => {
    expect(SCENARIOS.length).toBeGreaterThanOrEqual(60);
    expect(new Set(SCENARIOS.map((s) => s.name)).size).toBe(SCENARIOS.length);
    for (const s of SCENARIOS) {
      expect(s.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(s.covers.trim(), s.name).not.toBe("");
    }
  });

  it("syntaxe portée seulement : mots, guillemets simples et doubles, échappements", () => {
    expect(allLines.flatMap((l) => (outOfScope(l) === null ? [] : [[l, outOfScope(l)]]))).toEqual([]);
    // Le contrôle lui-même refuse bien le reste.
    for (const l of ["cat a | cat", "cat > f", "cat $X", "cat *.txt", "cat a; cat b", "cat a & ", "cat # x", "cat ~/a", "cat '~'", "cat {a,b}", "cat !!", "A=1 cat", 'cat "$X"', "cat `x`", "cat $'a'", 'cat $"a"', "cat x$'\\n'", "cat a\\\nb", "cat a\nb", 'cat "a\nb"', "^a^b"]) {
      expect(outOfScope(l), l).not.toBeNull();
    }
    // … et laisse passer un « $ » ou un « ! » qui n'est qu'un caractère.
    for (const l of [`cat 'a$'"b"`, `cat "a$"'b'`, `cat \\$'a'`, "cat a!", "cat a! b", "cat a!=b"]) expect(outOfScope(l), l).toBeNull();
  });

  it("commandes portées seulement, plus des noms inconnus déclarés", () => {
    const names = new Set(allLines.map(commandName).filter((n) => n !== null));
    expect([...names].filter((n) => !STAGE1_COMMANDS.includes(n) && !UNKNOWN_COMMANDS.includes(n))).toEqual([]);
    for (const n of STAGE1_COMMANDS) expect(names, n).toContain(n);
    for (const n of UNKNOWN_COMMANDS) expect(names, n).toContain(n);
  });

  it("lignes de 500 caractères au plus, dont au moins une de 500", () => {
    expect(allLines.filter((l) => l.length > MAX_COMMAND_LENGTH)).toEqual([]);
    expect(allLines.some((l) => l.length === MAX_COMMAND_LENGTH)).toBe(true);
  });

  it("couvre les cas demandés : aide, inconnue, ligne vide, accents, emoji, indices, flags", () => {
    for (const c of STAGE1_COMMANDS) expect(allLines).toContain(`${c} --help`);
    expect(allLines).toContain("");
    expect(allLines.some((l) => /[éèàç]/.test(l))).toBe(true);
    expect(allLines.some((l) => /\p{Extended_Pictographic}/u.test(l))).toBe(true);
    const hints = files.flatMap((f) => f.steps.flatMap((s) => (s.action.type === "hint" && s.output && "level" in s.output ? [`${s.output.objectiveLabel}/${s.output.level}`] : [])));
    for (const o of getMission("initiation")!.objectives) for (const level of [1, 2, 3]) expect(hints).toContain(`${o.label}/${level}`);
    const submitted = fileOf("flag-deux-fois").steps.filter((s) => s.events.some((e) => e.type === "flag_submitted" && e.correct));
    expect(submitted).toHaveLength(2);
    for (const l of ["cat a!", "cat a! b", "cat a!=b", ...["٣", "0-5", "080", "1-65535"].map((p) => `nmap -p ${p} 10.10.0.10`)]) expect(allLines).toContain(l);
    expect(fileOf("flag-mauvais").final.captured).toBe(false);
  });
});
