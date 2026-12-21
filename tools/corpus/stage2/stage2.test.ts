import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createDefaultRegistry } from "@/engine/commands/registry";
import type { ExecOutput } from "@/engine/shell/session";
import { asRunAction, type SavedAction } from "@/engine/game/runActions";
import { MAX_COMMAND_LENGTH } from "@/lib/limits";
import { Random } from "../fuzz/random";
import { randomRun } from "../fuzz/runs";
import { STAGE2_COMMANDS } from "../ported";
import { fnv1a32 } from "../compact";
import { corpusFolder, playScenario, stateText, serializeCorpusFile, type CorpusFile, type CorpusStep } from "../record";
import { passwordOf } from "../trial/passwords";
import { diskHashes, diskText, worldState } from "../trial/state";
import { textOf, TRIAL } from "../trial/world";
import { STAGE2_SCENARIOS } from "./index";

const CORPUS_DIR = corpusFolder("etape-2");
const played = STAGE2_SCENARIOS.map(playScenario);
const fileOf = (name: string) => played.find((p) => p.file.name === name)!.file;

/** Texte qu'une action fait lire au shell : ligne tapée ou contenu d'un script. */
function shellText(action: SavedAction): string | null {
  const known = asRunAction(action);
  return known?.type === "cmd" ? known.line : known?.type === "file-write" ? known.content : null;
}
const actions = STAGE2_SCENARIOS.flatMap((s) => s.actions);
const texts = actions.flatMap((a) => shellText(a) ?? []);

/** Commandes du moteur TypeScript absentes de l'étape 2 : le moteur Rust arrêterait la ligne. */
const unported = new Set(createDefaultRegistry().names().filter((name) => !STAGE2_COMMANDS.includes(name)));

/**
 * Mots d'un texte qui sont le nom d'une commande pas encore portée, où qu'ils soient : script, substitution,
 * argument de sudo, règle de sudoers… Plus strict que nécessaire (un simple argument est refusé aussi), mais sûr.
 */
const unportedWords = (text: string) =>
  // Seul nom de fichier qui soit aussi celui d'une commande.
  (text.replaceAll("/etc/crontab", "").match(/[\p{L}\p{N}_.[-]+/gu) ?? []).filter((word) => unported.has(word));

describe("scénarios de l'étape 2", () => {
  it("au moins 200, aux noms uniques et décrits", () => {
    expect(STAGE2_SCENARIOS.length).toBeGreaterThanOrEqual(200);
    expect(new Set(STAGE2_SCENARIOS.map((s) => s.name)).size).toBe(STAGE2_SCENARIOS.length);
    for (const s of STAGE2_SCENARIOS) {
      expect(s.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(s.covers.trim(), s.name).not.toBe("");
      expect(s.mission, s.name).toBe("essai");
    }
  });

  it("aucune commande pas encore portée n'est écrite nulle part, scripts et règles du monde d'essai compris", () => {
    for (const refused of ["ls", "a; ls -l", "echo $(ls)", "sudo ls", "bash -c 'a\nls'", "echo a|tee f", "/usr/bin/ls", '"ls"', "`ls`"]) {
      expect(unportedWords(refused), refused).not.toEqual([]);
    }
    expect(unportedWords("cat été; echo [a] ./x.sh; . f; [ a ]")).toEqual([]);
    expect(texts.flatMap((t) => unportedWords(t).map((word) => [word, t.slice(0, 80)]))).toEqual([]);
    const worldFiles = TRIAL.hosts.flatMap((h) => [...Object.values(h.files), ...Object.values(h.cron)].map(textOf));
    expect(worldFiles.flatMap(unportedWords)).toEqual([]);
  });

  it("aucune n'est lancée, même par un nom composé à l'exécution", () => {
    const names = new Set(played.flatMap((p) => p.recorder.run.events.all().flatMap((e) => (e.type === "command_run" ? [e.name] : []))));
    expect([...names].filter((name) => unported.has(name.slice(name.lastIndexOf("/") + 1)))).toEqual([]);
    for (const name of STAGE2_COMMANDS) expect(names, name).toContain(name);
  });

  it("l'aide de chaque commande de l'étape est enregistrée", () => {
    const noHelp = ["echo", "test", "[", "true", "false", ":", "cat", "nmap", "curl", "submit", "hint"];
    const helped = texts.flatMap((t) => /^(\S+) --help$/.exec(t)?.[1] ?? []);
    expect(STAGE2_COMMANDS.filter((name) => !noHelp.includes(name) && !helped.includes(name))).toEqual([]);
  });

  it(`lignes de ${MAX_COMMAND_LENGTH} caractères au plus, comme le champ de saisie`, () => {
    const lines = actions.flatMap((a) => (a.type === "cmd" ? [String(a.line)] : []));
    expect(lines.filter((l) => l.length > MAX_COMMAND_LENGTH)).toEqual([]);
  });

  it("toutes les sortes d'actions et de sorties y figurent", () => {
    expect(new Set(actions.map((a) => a.type))).toEqual(new Set(["cmd", "hint", "interrupt", "file-write", "recharge"]));
    const outputs = played.flatMap((p) => p.file.steps.map((s) => s.output));
    const has = (test: (output: ExecOutput) => boolean) => outputs.some((o) => o !== null && "exitCode" in o && test(o));
    expect(has((o) => o.masked === true) && has((o) => o.clear) && has((o) => o.exitCode === 130)).toBe(true);
    expect(texts.some((t) => t.includes("\n"))).toBe(true);
  });
});

/** Ce que le terminal montre d'une partie, déduit de son enregistrement (règles : `backend/corpus/README.md`). */
function shownTranscript(firstPrompt: string, steps: CorpusStep[]) {
  let entries: { prompt: string; line: string; output: ExecOutput }[] = [];
  let prompt = firstPrompt;
  for (const step of steps) {
    const known = asRunAction(step.action);
    const output = step.output as ExecOutput;
    /** Un programme attend une saisie : à cette étape, toujours le mot de passe de `su` ou de `sudo`. */
    const masked = /^(Password: |\[sudo\] password for )/.test(prompt);
    const isTyped = known?.type === "cmd" && (masked || known.line.trim() !== "");
    const isInterrupt = known?.type === "interrupt" && masked;
    if (isTyped || isInterrupt) {
      const entry = { prompt, line: isInterrupt ? "^C" : masked ? "" : known!.type === "cmd" ? known.line : "", output };
      if (!output.clear) entries.push(entry);
      else entries = output.chunks!.length > 0 ? [entry] : [];
    }
    prompt = step.prompt;
  }
  return entries;
}

/**
 * Une ligne a rappelé l'historique (`!!`) : le journal garde la ligne développée, et c'est elle que montre une
 * partie rejouée.
 */
const hasRecall = ({ steps, final }: CorpusFile) => {
  const typed = new Set(final.actions.flatMap((a) => (a.type === "cmd" ? [a.line] : [])));
  return steps.some(({ action }) => action.type === "cmd" && String(action.line).trim() !== "" && !typed.has(action.line));
};

describe("parties rejouées", () => {
  it("rejouer le journal final redonne le même monde, la même invite et le même affichage", () => {
    for (const { file, recorder } of played) {
      const { run } = recorder;
      const again = recorder.replay(file.final.actions);
      expect(again.actions(), file.name).toEqual(file.final.actions);
      expect(worldState(again) === worldState(run), file.name).toBe(true);
      if (!hasRecall(file)) expect(again.transcript(), file.name).toEqual(run.transcript());
      expect(run.events.all().length, file.name).toBe(file.steps.reduce((n, s) => n + s.events.length, 0));
    }
  });

  it("l'affichage se déduit des étapes : saisie masquée vide, Ctrl+C, écran effacé", () => {
    for (const { file, recorder } of played) {
      if (hasRecall(file) && file.steps.some((s) => s.action.type === "recharge")) continue;
      const shown = shownTranscript("recrue@kali:~$ ", file.steps);
      expect(shown, file.name).toEqual(recorder.run.transcript());
    }
  });

  it("un mot de passe est dans le journal, jamais dans l'affichage ni dans l'historique", () => {
    const { recorder, file } = played.find((p) => p.file.name === "comptes-rechargement")!;
    const password = passwordOf("admin");
    expect(file.final.actions.filter((a) => a.type === "cmd" && a.line === password)).toHaveLength(2);
    expect(JSON.stringify([recorder.run.transcript(), recorder.run.session.history])).not.toContain(password);
  });

  it("l'empreinte des disques voit le contenu, les droits, le propriétaire, la date et le numéro d'un nœud", () => {
    const { recorder, file } = playScenario(STAGE2_SCENARIOS.find((s) => s.name === "redir-ecrire")!);
    const { hosts } = recorder.run.session.world;
    const kali = hosts[0];
    expect(file.final.disks).toEqual(Object.fromEntries(hosts.map((h) => [h.ip, fnv1a32(Buffer.from(diskText(h.vfs)))])));
    const target = "/home/recrue/f";
    const seen = new Set([file.final.disks![kali.ip]]);
    const changes = [
      () => kali.vfs.setAttrs(target, { mode: 0o600 }),
      () => kali.vfs.setAttrs(target, { owner: 1001 }),
      () => kali.vfs.setAttrs(target, { group: 1001 }),
      () => kali.vfs.setAttrs(target, { mtime: new Date(0) }),
      () => kali.vfs.write(target, "autre"),
      () => kali.vfs.rename(target, `${target}2`),
    ];
    for (const change of changes) {
      change();
      seen.add(diskHashes(recorder.run)[kali.ip]);
    }
    expect(seen.size).toBe(changes.length + 1);
  });

  /** Empreintes du texte affiché par `--state`, machine par machine. */
  const hashesOf = (text: string) =>
    Object.fromEntries(text.split(/^# /m).slice(1).map((part) => [part.slice(0, part.indexOf("\n")), fnv1a32(Buffer.from(part.slice(part.indexOf("\n") + 1)))]));

  it("--state affiche le texte haché d'un scénario, ou de ses premières étapes", () => {
    expect(hashesOf(stateText("redir-ecrire"))).toEqual(fileOf("redir-ecrire").final.disks);
    expect(stateText("redir-ecrire", { steps: "0" })).not.toContain("/home/recrue/f\"");
    expect(stateText("redir-ecrire", { steps: "1" })).toContain("/home/recrue/f\"");
    for (const steps of ["x", "", "-1", "1.5", "1e3"]) expect(() => stateText("redir-ecrire", { steps }), steps).toThrow("nombre entier");
    expect(() => stateText("absent")).toThrow("absent");
  });

  it("--state lit aussi une partie « essai » gardée par la comparaison aléatoire", () => {
    const random = new Random(3);
    const runs = Array.from({ length: 30 }, (_, k) => randomRun(random, `partie ${k + 1}`, ["essai"])).filter((run) => run !== null);
    const trialRun = runs.find((run) => "kind" in run && run.kind === "essai")!;
    const other = runs.find((run) => !("kind" in run))!;
    const directory = mkdtempSync(path.join(tmpdir(), "cyberlab-etat-"));
    try {
      const file = path.join(directory, "parties.jsonl");
      writeFileSync(file, ["{}", ...runs.map((run) => JSON.stringify(run))].join("\n"));
      const number = (run: { name: string }) => run.name.replace("partie ", "");
      expect(hashesOf(stateText(file, { run: number(trialRun) }))).toEqual("final" in trialRun && trialRun.final.disks);
      expect(() => stateText(file, { run: number(other) })).toThrow("essai");
      expect(() => stateText(file, { run: "999" })).toThrow("partie 999");
      expect(() => stateText(file)).toThrow("--run");
    } finally {
      rmSync(directory, { recursive: true });
    }
  });

  it("une page rechargée ne change ni sortie ni événement", () => {
    const reloads = played.flatMap((p) => p.file.steps.filter((s) => s.action.type === "recharge"));
    expect(reloads.length).toBeGreaterThan(10);
    for (const step of reloads) expect(step).toMatchObject({ output: null, events: [] });
  });

  it("journal d'événements plein : la ligne s'arrête, les suivantes sont refusées", () => {
    const { steps, final } = fileOf("revue5-journal-plein");
    expect(steps.reduce((n, s) => n + s.events.filter((e) => e.type !== "flag_submitted" && e.type !== "hint_used").length, 0)).toBe(200_000);
    expect(final.captured).toBe(true);
  });
});

describe("fichiers de backend/corpus/etape-2", () => {
  // Leur contenu est vérifié par `record.test.ts` (`checkCorpus`).
  it("un fichier par scénario, au format de l'étape 1, avec l'empreinte des disques en plus", () => {
    expect(readdirSync(CORPUS_DIR).sort()).toEqual(STAGE2_SCENARIOS.map((s) => `${s.name}.json`).sort());
    const json = JSON.parse(readFileSync(path.join(CORPUS_DIR, "su-reussi.json"), "utf8"));
    expect(Object.keys(json)).toEqual(["version", "name", "mission", "startedAt", "steps", "final"]);
    expect(json).toMatchObject({ version: 1, mission: "essai" });
    expect(Object.keys(json.final.disks)).toEqual(["10.10.0.2", "10.10.0.10"]);
  });

  it("monde préparé : ses lignes sont celles de l'empreinte d'une partie qui n'a rien changé", () => {
    const { nodes } = JSON.parse(readFileSync(path.join(corpusFolder("etape-2-monde"), "web01.json"), "utf8"));
    const lines = nodes.map((node: object) => `${JSON.stringify(node)}\n`).join("");
    expect(fileOf("var-affectation").final.disks!["10.10.0.10"]).toBe(fnv1a32(Buffer.from(lines)));
  });

  it("4 Mo au plus en tout", () => {
    const bytes = readdirSync(CORPUS_DIR).reduce((n, name) => n + statSync(path.join(CORPUS_DIR, name)).size, 0);
    expect(bytes).toBeLessThan(4_000_000);
  });

  it("ni substitut UTF-16 isolé (illisible en Rust), ni erreur interne du simulateur", () => {
    for (const { file } of played) {
      const json = serializeCorpusFile(file);
      expect(json, file.name).not.toMatch(/\\ud[89a-f]/i);
      expect(json, file.name).not.toContain("erreur interne");
    }
  });
});
