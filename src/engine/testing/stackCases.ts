/**
 * Cas exécutés dans un processus Node à part, avec une pile réduite (`node --stack-size=N --import tsx
 * src/engine/testing/stackCases.ts <cas>`) : `stack.test.ts` vérifie que chaque cas donne exactement la
 * même sortie avec une pile minuscule et avec celle du processus de rejeu (Ruling P7-R23 : aucune récursion
 * bornée seulement par la pile JavaScript). Affiche une ligne JSON par commande.
 */
import { MAX_EXPR_NESTING } from "../commands/awk/parser";
import { makeSession, makeTestWorld } from "./fixtures";

const rep = (s: string, n: number) => s.repeat(n);
const awk = (program: string) => [`echo a | awk '${program}'; echo code=$?`];
const N = MAX_EXPR_NESTING;

const CASES: Record<string, { deepTree?: number; lines: string[] }> = {
  // Parenthèses de `print (…)` : liste d'arguments, puis N niveaux.
  awk_paren_ok: { lines: awk(`{print ${rep("(", N)}1${rep(")", N)}}`) },
  awk_paren_refused: { lines: awk(`{print ${rep("(", N + 1)}1${rep(")", N + 1)}}`) },
  // `print` (1) puis un niveau par indice : N niveaux au plus.
  awk_index_ok: { lines: awk(`{print a[${rep("a[", N - 2)}1${rep("]", N - 1)}}`) },
  awk_index_refused: { lines: awk(`{print a[${rep("a[", N - 1)}1${rep("]", N)}}`) },
  awk_call_ok: { lines: awk(`{print ${rep("length(", N - 1)}1${rep(")", N - 1)}}`) },
  awk_call_refused: { lines: awk(`{print ${rep("length(", N)}1${rep(")", N)}}`) },
  // Arborescence de 2 000 niveaux (créée avant la session : la date des nœuds est posée sans récursion).
  tree_walks: {
    deepTree: 2000,
    lines: [
      "find /tmp | wc -l",
      "find /tmp -depth | head -1 | wc -c",
      "ls -R /tmp | wc -l",
      "du -s /tmp",
      "cp -r /tmp/d /tmp/e; echo code=$?",
      "find /tmp/e | wc -l",
      "rm -r /tmp/e; echo code=$?",
      "ls /tmp",
    ],
  },
};

const name = process.argv[2];
const c = CASES[name];
if (!c) throw new Error(`Cas inconnu : ${name}`);
const world = makeTestWorld();
if (c.deepTree) world.attacker.vfs.mkdirp("/tmp/d/" + rep("a/", c.deepTree - 1) + "a");
// Les erreurs internes rattrapées (« erreur interne du simulateur ») restent visibles dans la sortie.
console.error = () => {};
const s = makeSession(world);
for (const line of c.lines) {
  const r = s.execute(line);
  console.log(JSON.stringify([line.slice(0, 40), r.stdout, r.stderr, r.exitCode]));
}

export const STACK_CASES = Object.keys(CASES);
